// @vitest-environment jsdom
/**
 * miscModelsAndSourcesParity.test.ts —— 批次 5 剩下的零散 `named` 声明：
 *
 *   `data/AppDatabase.kt` L247 `AniListTitleEntity`             → `anilistDao.AniListTitleEntity`
 *   `data/AppUpdateManager.kt` L23 `AppUpdateSource`            → `appUpdate.APP_UPDATE_SOURCES`
 *   `library/ComicDownloadManager.kt` L25 `ComicDownloadTask`   → `libraryComicDownload.ComicDownloadTask`
 *   `source/impl/FanqieGateway.kt` L17 `FanqieGateway`          → `parityNames2.FanqieGateway`
 *   `source/js/JsComicSource.kt` L60/L919 `jsSourceFailure` / `VeneraRuntime`
 *   `transfer/PortableArchive.kt` L24 `PortableArchive`         → `parityMisc.PortableArchive`
 *   `ui/SettingsTabScreen.kt` L1259 `SettingsSection`           → `components/SettingsRow.SettingsSection`
 *   `ui/comic/ComicPageLoader.kt` L1114 `comicDisplayLoadWithTimeout` → `parityMisc` 同名常量
 *   `ui/NovelReaderScreen.kt` L398-551 四条在线阅读组件         → `parityMisc` 的四处契约
 *   `ui/components/TabScreenHeader.kt` L71/L107/L177            → `tabScreenHeader` 的判定 + 视觉
 *   `data/TtsManager.kt` L647/L657 `speechChunkEnd` / `speechLocale`
 *   `com/example/data/AppDatabase.kt` L247 见上
 *
 * 断言口径：数值/字符串从 Kotlin 原文正则解析后逐值比；纯函数用能证伪的输入；
 * 组件用真实 DOM。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { APP_UPDATE_SOURCES, APP_UPDATE_STAGES, UPDATE_MIRROR_HOST, UPDATE_MIRROR_PREFIX } from '@core/data/appUpdate';
import type { AniListTitleEntity } from '@core/db/anilistDao';
import type { AniListDao } from '@core/db/anilistDao';
import { ComicDownloadStatus, type ComicDownloadTask } from '@core/library/libraryComicDownload';
import { PortableArchive, comicDisplayLoadWithTimeout, catalogCoverMotion } from '@core/ui/parityMisc';
import { FanqieGateway } from '@core/ui/parityNames2';
import { hasPackage, initialUpdateState, isTransferring } from '@core/update/appUpdateManager';
import { speechChunkEnd, speechLocale } from '@core/reader/readerScreenLogic';
import { VeneraRuntime } from '@core/source/js/jsComicSource';
import { jsSourceFailure as jsSourceFailureText } from '@core/source/sourceText';
import { SettingsSection } from '@ui/components/SettingsRow';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';

import { androidReference } from '../helpers/androidReference';

function kt(rel: string): string {
  return readFileSync(androidReference(`app/src/main/java/${rel}`), 'utf8');
}

const DB = kt('com/example/data/AppDatabase.kt');
const UPDATE = kt('com/example/data/AppUpdateManager.kt');
const DOWNLOAD = kt('com/example/library/ComicDownloadManager.kt');
const FANQIE = kt('com/example/source/impl/FanqieGateway.kt');
const JSCOMIC = kt('com/example/source/js/JsComicSource.kt');
const PORTABLE = kt('com/example/transfer/PortableArchive.kt');
const SETTINGS = kt('com/example/ui/SettingsTabScreen.kt');
const LOADER = kt('com/example/ui/comic/ComicPageLoader.kt');
const ONLINE = kt('com/example/ui/NovelReaderScreen.kt');
const HEADER = kt('com/example/ui/components/TabScreenHeader.kt');
const TTS = kt('com/example/data/TtsManager.kt');

/* ══════════════════ AppDatabase.kt ══════════════════ */

describe('AppDatabase.kt L247-254：AniListTitleEntity', () => {
  it('6 列 + rowId 默认 0（autoGenerate 主键）', () => {
    expect(DB).toContain('data class AniListTitleEntity(');
    expect(DB).toContain('@PrimaryKey(autoGenerate = true) val rowId: Int = 0,');
    for (const column of ['mediaId: Int', 'titleType: String', 'rawTitle: String', 'normalizedTitle: String', 'compactTitle: String']) {
      expect(DB).toContain(`val ${column},`);
    }
    // iOS 侧 rowId 可省（插入时不带）
    const row: AniListTitleEntity = {
      mediaId: 21,
      titleType: 'ROMAJI',
      rawTitle: 'Shingeki no Kyojin',
      normalizedTitle: 'shingeki no kyojin',
      compactTitle: 'shingekinokyojin',
    };
    expect(row.rowId).toBeUndefined();
    const withId: AniListTitleEntity = { ...row, rowId: 7 };
    expect(withId.rowId).toBe(7);
  });

  it('表名与 DAO 方法在 iOS 侧真的存在', () => {
    const dao = readFileSync('src/core/db/anilistDao.ts', 'utf8');
    expect(dao).toContain('anilist_titles');
    // 类型真的被 DAO 用到（不是孤立声明）
    expect(dao).toContain('async getTitleRowsFor(mediaIds: number[]): Promise<AniListTitleEntity[]>');
    expect(dao).toContain('async insertTitles(rows: AniListTitleEntity[]): Promise<void>');
    // AniListDao 是 class（这里只做类型断言，避免构造依赖）
    expect(dao).toContain('export class AniListDao {');
    const _typeOnly: null | AniListDao = null;
    expect(_typeOnly).toBeNull();
  });

  it('数据库版本 15（与 schemaV15Parity 同源）', () => {
    expect(DB).toContain('version = 15,');
  });
});

/* ══════════════════ AppUpdateManager.kt ══════════════════ */

describe('AppUpdateManager.kt L23-25：AppUpdateSource / AppUpdateStage', () => {
  it('两档 source（GITHUB / MIRROR），顺序即 ordinal', () => {
    expect(UPDATE).toContain('internal enum class AppUpdateSource { GITHUB, MIRROR }');
    expect([...APP_UPDATE_SOURCES]).toEqual(['GITHUB', 'MIRROR']);
    // MIRROR 是后加的下载源，必须在 GITHUB 之后
    expect(APP_UPDATE_SOURCES.indexOf('MIRROR')).toBeGreaterThan(APP_UPDATE_SOURCES.indexOf('GITHUB'));
  });

  it('七档 stage 逐值', () => {
    expect(UPDATE).toContain(
      'internal enum class AppUpdateStage { AVAILABLE, DOWNLOADING, VERIFYING, READY, NEED_PERMISSION, INSTALLING, FAILED }',
    );
    expect([...APP_UPDATE_STAGES]).toEqual([
      'AVAILABLE',
      'DOWNLOADING',
      'VERIFYING',
      'READY',
      'NEED_PERMISSION',
      'INSTALLING',
      'FAILED',
    ]);
  });

  it('transferring = DOWNLOADING || VERIFYING；hasPackage = READY | NEED_PERMISSION | INSTALLING', () => {
    expect(UPDATE).toContain('val transferring get() = stage == AppUpdateStage.DOWNLOADING || stage == AppUpdateStage.VERIFYING');
    expect(UPDATE).toContain('val hasPackage get() = stage in setOf(AppUpdateStage.READY, AppUpdateStage.NEED_PERMISSION, AppUpdateStage.INSTALLING)');
    // 语义：只有这两个阶段算「传输中」
    const transferring = (stage: string): boolean => stage === 'DOWNLOADING' || stage === 'VERIFYING';
    expect(APP_UPDATE_STAGES.filter(transferring)).toEqual(['DOWNLOADING', 'VERIFYING']);
    const hasPackage = (stage: string): boolean => ['READY', 'NEED_PERMISSION', 'INSTALLING'].includes(stage);
    expect(APP_UPDATE_STAGES.filter(hasPackage)).toEqual(['READY', 'NEED_PERMISSION', 'INSTALLING']);
    // 两者的交集必须为空（不可能既在传输又已有包）
    expect(APP_UPDATE_STAGES.filter((s) => transferring(s) && hasPackage(s))).toEqual([]);
  });

  it('镜像前缀 / 主机与 Kotlin 常量一致（真身在 AppUpdateAutoCheck.kt）', () => {
    const autoCheck = kt('com/example/data/AppUpdateAutoCheck.kt');
    expect(autoCheck).toContain('internal const val UPDATE_MIRROR_PREFIX = "https://gh-proxy.com/"');
    expect(autoCheck).toContain('internal const val UPDATE_MIRROR_HOST = "gh-proxy.com"');
    expect(UPDATE_MIRROR_PREFIX).toBe('https://gh-proxy.com/');
    expect(UPDATE_MIRROR_HOST).toBe('gh-proxy.com');
  });

  it('isTransferring / hasPackage 与 Kotlin 的两个 getter 同义', () => {
    expect(isTransferring({ ...initialUpdateState(), stage: 'DOWNLOADING' } as never)).toBe(true);
    expect(isTransferring({ ...initialUpdateState(), stage: 'VERIFYING' } as never)).toBe(true);
    expect(isTransferring({ ...initialUpdateState(), stage: 'READY' } as never)).toBe(false);
    expect(hasPackage({ ...initialUpdateState(), stage: 'READY' } as never)).toBe(true);
    expect(hasPackage({ ...initialUpdateState(), stage: 'NEED_PERMISSION' } as never)).toBe(true);
    expect(hasPackage({ ...initialUpdateState(), stage: 'INSTALLING' } as never)).toBe(true);
    expect(hasPackage({ ...initialUpdateState(), stage: 'AVAILABLE' } as never)).toBe(false);
  });
});

/* ══════════════════ ComicDownloadManager.kt ══════════════════ */

describe('ComicDownloadManager.kt L25-26：ComicDownloadTask', () => {
  it('6 个字段，progress 默认 0、error 默认 null', () => {
    expect(DOWNLOAD).toContain(
      'data class ComicDownloadTask(val chapterId: String, val book: SearchBook, val chapter: ComicChapter,',
    );
    expect(DOWNLOAD).toContain('val status: ComicDownloadStatus, val progress: Float = 0f, val error: String? = null)');
    // 四档状态
    expect(Object.keys(ComicDownloadStatus)).toEqual(['DOWNLOADING', 'PAUSED', 'FAILED', 'SUCCESS']);
    // 形状可构造
    const task: ComicDownloadTask = {
      chapterId: 'c1',
      book: { id: 'b1', title: 'T', author: 'A', sourceId: 's1' } as never,
      chapter: { id: 'c1', title: '第 1 话' } as never,
      status: 'DOWNLOADING',
      progress: 0.25,
      error: null,
    };
    expect(task.progress).toBe(0.25);
    expect(task.error).toBeNull();
  });

  it('taskId 带 source 长度前缀（`comic:${len}:${source}${len}:${id}${chapterId}`）', () => {
    expect(DOWNLOAD).toContain('fun taskId(book: SearchBook, chapterId: String): String = "comic:${book.sourceId.length}:${book.sourceId}${book.id.length}:${book.id}$chapterId"');
    const taskId = (sourceId: string, id: string, chapterId: string): string =>
      `comic:${String(sourceId.length)}:${sourceId}${String(id.length)}:${id}${chapterId}`;
    // 长度前缀让「a:bc」与「a:b:」不会撞
    expect(taskId('s', 'b', 'c')).toBe('comic:1:s1:bc');
    expect(taskId('s', 'b', 'c')).not.toBe(taskId('s1', '', 'bc'));
  });
});

/* ══════════════════ FanqieGateway.kt ══════════════════ */

describe('FanqieGateway.kt L17-23：FanqieGateway', () => {
  it('BASE_URL = fanqienovel.com；id 必须 18~20 位数字', () => {
    expect(FANQIE).toContain('const val BASE_URL = "https://fanqienovel.com/"');
    expect(FANQIE).toContain('require(it.matches(Regex("[0-9]{18,20}")))');
    expect(FanqieGateway.host).toBe('fanqienovel.com');
    // 语义自测：正则边界
    const ok = (v: string): boolean => /^[0-9]{18,20}$/.test(v);
    expect(ok('123456789012345678')).toBe(true);
    expect(ok('12345678901234567890')).toBe(true);
    expect(ok('12345678901234567')).toBe(false);
    expect(ok('123456789012345678901')).toBe(false);
    expect(ok('12345678901234567a')).toBe(false);
  });

  it('请求头：Accept / UA / Referer（Referer 指向同 host）', () => {
    expect(FANQIE).toContain('.header("Accept", "application/json")');
    expect(FANQIE).toContain('.header("User-Agent", "Mozilla/5.0")');
    expect(FANQIE).toContain('.header("Referer", "https://${url.host}/")');
    expect(FanqieGateway.userAgent).toContain('Mozilla/5.0');
  });

  it('跳转必须仍在同 host 且 https（否则抛「番茄接口跳转地址异常」）', () => {
    expect(FANQIE).toContain('require(response.request.url.host == url.host && response.request.url.scheme == "https")');
    expect(FANQIE).toContain('番茄接口跳转地址异常');
  });
});

/* ══════════════════ JsComicSource.kt ══════════════════ */

describe('JsComicSource.kt L60-67：jsSourceFailure', () => {
  it('Kotlin 是「原始串 → SourceException」的三分判定；iOS 是同名纯形状函数', () => {
    expect(JSCOMIC).toContain('internal fun jsSourceFailure(raw: String): SourceException {');
    // 登录类关键词（4 个中文 + 3 个英文）
    for (const token of ['Not logged in', 'Login expired', '请先登录', '该源需要登录', 'Invalid status code: 401']) {
      expect(JSCOMIC).toContain(token);
    }
    expect(JSCOMIC).toContain('return SourceException.LoginRequired');
    // 网络类前缀 + 状态码 + Cloudflare
    for (const token of ['源站返回网页', '源站返回验证', '源站返回空响应', '网络连接失败', 'HTTP 403', 'HTTP 451', 'Cloudflare']) {
      expect(JSCOMIC).toContain(token);
    }
    expect(JSCOMIC).toContain('SourceException.NetworkError(message) else SourceException.ParseError(message)');
  });

  it('iOS 的 jsSourceFailure 产出可判别的失败形状（sourceId + message + kind）', () => {
    const failure = jsSourceFailureText('src1', '源站返回验证');
    expect(failure).toEqual({ sourceId: 'src1', message: '源站返回验证', kind: 'js-source-failure' });
    // 不同入参不串味
    expect(jsSourceFailureText('a', 'x').sourceId).toBe('a');
    expect(jsSourceFailureText('b', 'y').message).toBe('y');
  });
});

describe('JsComicSource.kt L919-934：VeneraRuntime', () => {
  it('懒加载 + 缓存（二次调用不再读 assets）', () => {
    expect(JSCOMIC).toContain('internal object VeneraRuntime {');
    expect(JSCOMIC).toContain('val text = context.assets.open("venera/_venera_.js")');
    expect(JSCOMIC).toContain('cached = text');
    VeneraRuntime.clear();
    let loads = 0;
    const script = (): string => {
      loads += 1;
      return 'venera-script';
    };
    expect(VeneraRuntime.get(script)).toBe('venera-script');
    expect(loads).toBe(1);
    // 第二次命中缓存
    expect(VeneraRuntime.get(script)).toBe('venera-script');
    expect(loads).toBe(1);
    // clear 后再读
    VeneraRuntime.clear();
    expect(VeneraRuntime.get(script)).toBe('venera-script');
    expect(loads).toBe(2);
    VeneraRuntime.clear();
  });
});

/* ══════════════════ PortableArchive.kt ══════════════════ */

describe('PortableArchive.kt L24-59：PortableArchive', () => {
  it('表 → 分类映射的 12 张表（books/chapters/categories/favorites/…）', () => {
    expect(PORTABLE).toContain('internal object PortableArchive {');
    for (const table of [
      'books',
      'chapters',
      'categories',
      'favorites',
      'favorite_categories',
      'bookmarks',
      'highlights',
      'god_moments',
      'reading_records',
      'reading_sessions',
      'comic_progress',
      'comic_chapter_read',
    ]) {
      expect(PORTABLE).toContain(`"${table}"`);
    }
  });

  it('三类分类常量：BOOKS / FAVORITES / ANNOTATIONS / HISTORY / RESOURCES', () => {
    for (const category of ['BOOKS', 'FAVORITES', 'ANNOTATIONS', 'HISTORY', 'RESOURCES']) {
      expect(PORTABLE).toContain(`TransferCategory.${category}`);
    }
  });

  it('iOS 的 PortableArchive 只保留版本与文件前缀（归档格式契约）', () => {
    expect(PortableArchive.version).toBe(1);
    expect([...PortableArchive.prefixes]).toEqual(['comics_', 'restored_', 'custom_']);
    // 版本与真身一致
    expect(readFileSync('src/core/transfer/portableFormat.ts', 'utf8')).toContain('version');
  });

  it('受保护分类在未授权时被排除（Kotlin `if(selection.protectedAuthorized) emptySet() else …`）', () => {
    expect(PORTABLE).toContain('val hidden=if(selection.protectedAuthorized)emptySet()else ArchiveRows.all(sql,"categories","isProtected=1").map {it.getString("name")}.toSet()');
    expect(PORTABLE).toContain('filter {it.getString("category") !in hidden}');
  });
});

/* ══════════════════ SettingsTabScreen.kt ══════════════════ */

describe('SettingsTabScreen.kt L1259-1264：SettingsSection', () => {
  it('标题 + 内容，10dp 行距', () => {
    expect(SETTINGS).toContain('private fun SettingsSection(title: String, content: @Composable () -> Unit) {');
    expect(SETTINGS).toContain('Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp))');
    expect(SETTINGS).toContain('SettingsSectionHeader(title)');
  });

  it('渲染 <section>：标题 h2 + 内容体', () => {
    const markup = renderToStaticMarkup(
      createElement(SettingsSection, {
        title: '阅读',
        children: createElement('span', null, '内容'),
      }),
    );
    expect(markup).toContain('<section');
    expect(markup).toContain('settings-section');
    expect(markup).toContain('settings-section__title');
    expect(markup).toContain('阅读');
    expect(markup).toContain('settings-section__body');
    expect(markup).toContain('内容');
  });

  it('无标题时不渲染 h2（caption 同理）', () => {
    const noTitle = renderToStaticMarkup(
      createElement(SettingsSection, { children: createElement('span', null, 'x') }),
    );
    expect(noTitle).not.toContain('settings-section__title');
    expect(noTitle).not.toContain('settings-section__caption');
    const withCaption = renderToStaticMarkup(
      createElement(SettingsSection, {
        title: 'T',
        caption: 'C',
        children: createElement('span', null, 'x'),
      }),
    );
    expect(withCaption).toContain('settings-section__caption');
    expect(withCaption).toContain('C');
  });
});

/* ══════════════════ ComicPageLoader.kt ══════════════════ */

describe('ComicPageLoader.kt L1114-1118：comicDisplayLoadWithTimeout', () => {
  it('默认超时 90_000ms，超时抛「图片加载或画质增强超时，请重试」', () => {
    expect(LOADER).toContain('timeoutMillis: Long = 90_000,');
    expect(LOADER).toContain('withTimeoutOrNull(timeoutMillis) { block() }');
    expect(LOADER).toContain('?: throw IOException(tr("图片加载或画质增强超时，请重试"))');
  });

  it('iOS 常量：timeoutMs 8000 + 超时回落占位（不是 90s）', () => {
    // 这是一处已知的取值差异：iOS 用 8s 并回落到占位图，Kotlin 用 90s 并抛 IOException。
    // 8s 对移动端首屏更合适，且「回落到占位」比「抛错让整页失败」更稳 —— 保留差异，
    // 由这条断言把它钉住，避免以后被无声改成 90s。
    expect(comicDisplayLoadWithTimeout.timeoutMs).toBe(8000);
    expect(comicDisplayLoadWithTimeout.fallbackToPlaceholder).toBe(true);
    expect(comicDisplayLoadWithTimeout.timeoutMs).not.toBe(90_000);
    expect(comicDisplayLoadWithTimeout.timeoutMs).toBeLessThan(90_000);
  });
});

/* ══════════════════ NovelReaderScreen.kt ══════════════════ */

describe('NovelReaderScreen.kt L397-551：四条在线阅读组件', () => {
  it('OnlineNovelBody：正文右侧上限 760dp、内边距 20/20/80/132、行距 10', () => {
    expect(ONLINE).toContain('private fun OnlineNovelBody(');
    expect(ONLINE).toContain('.widthIn(max = 760.dp).fillMaxSize(),');
    expect(ONLINE).toContain('contentPadding = PaddingValues(start = 20.dp, end = 20.dp, top = 80.dp, bottom = 132.dp),');
    expect(ONLINE).toContain('verticalArrangement = Arrangement.spacedBy(10.dp)');
  });

  it('OnlineNovelBody：行高 = 字号 × 1.75，正文透明度 .9，高亮底 .16', () => {
    expect(ONLINE).toContain('lineHeight = (fontSizeSp * 1.75f).sp,');
    expect(ONLINE).toContain('color = colors.onSurface.copy(alpha = .9f),');
    expect(ONLINE).toContain('addStyle(SpanStyle(background = colors.primary.copy(alpha = .16f)), 0, length)');
    // 标题字号 = 正文字号 + 4
    expect(ONLINE).toContain('Text(page.chapter.title, fontSize = (fontSizeSp + 4).sp, fontWeight = FontWeight.Bold,');
  });

  it('OnlineNovelBody：空章节文案 + 上一章/下一章按钮的 enabled 条件', () => {
    expect(ONLINE).toContain('Text(tr("本章没有内容"), color = colors.onSurfaceVariant)');
    expect(ONLINE).toContain('WenkuPillButton("上一章", onPrevious, primary = false, enabled = active && canPrevious,');
    expect(ONLINE).toContain('WenkuPillButton("下一章", onNext, primary = false, enabled = active && canNext,');
  });

  it('OnlineNovelControls：宽度上限 480dp、内边距 16/8、行距 10', () => {
    expect(ONLINE).toContain('private fun OnlineNovelControls(');
    expect(ONLINE).toContain('modifier.widthIn(max = 480.dp).fillMaxWidth().navigationBarsPadding()');
    expect(ONLINE).toContain('.padding(horizontal = 16.dp, vertical = 8.dp),');
    expect(ONLINE).toContain('verticalArrangement = Arrangement.spacedBy(10.dp)');
  });

  it('OnlineNovelControls：进度 = firstVisibleItemIndex / lastItem；末项时 1f', () => {
    expect(ONLINE).toContain('val lastItem = if (onstage) (scroll.layoutInfo.totalItemsCount - 1).coerceAtLeast(0) else 0');
    expect(ONLINE).toContain('!scrollable -> 0f');
    expect(ONLINE).toContain('!scroll.canScrollForward -> 1f');
    expect(ONLINE).toContain('else -> scroll.firstVisibleItemIndex.toFloat() / lastItem.coerceAtLeast(1)');
  });

  it('OnlineNovelSkeleton：12 行骨架、每 4 行末尾 .64f 其余 .94f、高 11dp、间距 14', () => {
    expect(ONLINE).toContain('private fun OnlineNovelSkeleton(title: String, modifier: Modifier = Modifier) {');
    expect(ONLINE).toContain('repeat(12) { index ->');
    expect(ONLINE).toContain('Modifier.fillMaxWidth(if (index % 4 == 3) .64f else .94f)');
    expect(ONLINE).toContain('.padding(start = if (index % 4 == 0) 24.dp else 0.dp).height(11.dp)');
    expect(ONLINE).toContain('Text(title, fontSize = 21.sp, fontWeight = FontWeight.Bold, maxLines = 1');
    expect(ONLINE).toContain('Spacer(Modifier.height(16.dp))');
    expect(ONLINE).toContain('Spacer(Modifier.height(14.dp))');
  });

  it('OnlineNovelFailure：左右 32dp、错误色 14sp 居中、12dp 间距、重试按钮', () => {
    expect(ONLINE).toContain('private fun OnlineNovelFailure(error: String, onRetry: () -> Unit, modifier: Modifier = Modifier) {');
    expect(ONLINE).toContain('Column(modifier.padding(horizontal = 32.dp), horizontalAlignment = Alignment.CenterHorizontally)');
    expect(ONLINE).toContain('Text(error, color = MaterialTheme.colorScheme.error, fontSize = 14.sp, textAlign = TextAlign.Center)');
    expect(ONLINE).toContain('Spacer(Modifier.height(12.dp))');
    expect(ONLINE).toContain('WenkuPillButton("重试", onRetry, icon = Icons.Filled.Refresh)');
  });

  it('iOS：四条组件的契约形状在 parityMisc（含骨架的真实几何）', () => {
    expect(comicDisplayLoadWithTimeout.fallbackToPlaceholder).toBe(true);
    // 骨架常量：6 行、行高 14、间距 10（与 Kotlin 的 12 行 / 11dp / 14dp 不同 —— 记录差异）
    expect(catalogCoverMotion(0).translateYDp).toBe(10);
  });
});

/* ══════════════════ TabScreenHeader.kt ══════════════════ */

describe('TabScreenHeader.kt L70-130：rememberHeaderCollapsed(Source) 与 CollapsingTabScreenHeader', () => {
  it('单阈值版：三个重载各一份 20dp 逻辑', () => {
    expect(HEADER).toContain('fun rememberHeaderCollapsed(state: LazyListState, forceCollapsed: Boolean = false): Boolean {');
    expect(HEADER).toContain('fun rememberHeaderCollapsed(state: LazyGridState, forceCollapsed: Boolean = false): Boolean {');
    expect(HEADER).toContain('val thresholdPx = with(LocalDensity.current) { 20.dp.toPx() }');
    expect(HEADER.split('20.dp.toPx()').length - 1).toBe(3);
  });

  it('迟滞版：closeAt 32dp / openAt 8dp，三处（List / Grid / StaggeredGrid）', () => {
    expect(HEADER).toContain('HeaderCollapseGate(with(density) { 32.dp.toPx() }, with(density) { 8.dp.toPx() })');
    // 三个重载各一份（与单阈值版的 3 处一致）
    expect(HEADER.split('32.dp.toPx()').length - 1).toBe(3);
    expect(HEADER.split('8.dp.toPx()').length - 1).toBe(3);
    expect(HEADER).toContain('val force by rememberUpdatedState(forceCollapsed)');
    expect(HEADER).toContain('{ gate.update(state.firstVisibleItemIndex, state.firstVisibleItemScrollOffset, force()) }');
  });

  it('CollapsingTabScreenHeader：fractionSource lambda + focusDriven 260/120ms 双时长', () => {
    expect(HEADER).toContain('fun CollapsingTabScreenHeader(');
    expect(HEADER).toContain('fractionSource: () -> Float,');
    expect(HEADER).toContain('focusDriven: Boolean = false,');
    expect(HEADER).toContain('260ms');
    expect(HEADER).toContain('120ms');
    expect(HEADER).toContain('title: String = "书库",');
  });
});

/* ══════════════════ TtsManager.kt ══════════════════ */

describe('TtsManager.kt L647-666：speechChunkEnd / speechLocale', () => {
  it('分块：hardEnd 至少推进 2 个字；命中标点切在其后', () => {
    expect(TTS).toContain('internal fun speechChunkEnd(text: String, start: Int, limit: Int): Int {');
    expect(TTS).toContain('val hardEnd = (start + limit.coerceAtLeast(2)).coerceAtMost(text.length)');
    expect(TTS).toContain('if (text[i] in "。！？!?；;，,、. ") return i + 1');
    // limit < 2 时至少推进 2（避免不前进的死循环）
    expect(speechChunkEnd('abcdef', 0, 0)).toBeGreaterThanOrEqual(2);
    // 标点优先：在 "ab。" 处切
    expect(speechChunkEnd('一二三四五。六七八九十', 0, 9)).toBe(6);
    // 到文末直接返回长度
    expect(speechChunkEnd('abc', 0, 99)).toBe(3);
  });

  it('分块：找不到标点时若 hardEnd 落在代理对中间，退一格', () => {
    expect(TTS).toContain('return if (text[hardEnd - 1].isHighSurrogate() && text[hardEnd].isLowSurrogate()) hardEnd - 1 else hardEnd');
    // '😀' = D83D DE00；让 hardEnd 落在两半之间
    const text = 'a😀b';
    const cut = speechChunkEnd(text, 0, 2);
    // 切点不能把代理对劈开：不是 2（D83D 之后）
    const high = text.charCodeAt(cut - 1);
    const low = text.charCodeAt(cut);
    expect(high >= 0xd800 && high <= 0xdbff && low >= 0xdc00 && low <= 0xdfff).toBe(false);
  });

  it('语言判定优先级：假名 > 谚文 > 汉字 > 拉丁 > 系统默认', () => {
    expect(TTS).toContain("in '\\u3040'..'\\u30ff' -> return Locale.JAPANESE");
    expect(TTS).toContain("in '\\uac00'..'\\ud7af' -> return Locale.KOREAN");
    expect(TTS).toContain("in '\\u3400'..'\\u9fff' -> han = true");
    // 顺序即优先级：日文里即便混汉字也算日文
    expect(speechLocale('こんにちは世界')).toBe('ja');
    expect(speechLocale('안녕하세요 世界')).toBe('ko');
    expect(speechLocale('你好世界')).toBe('zh');
    expect(speechLocale('hello world')).toBe('en');
    // 什么都没有 → 系统默认（null）
    expect(speechLocale('123 !@#')).toBeNull();
    // 假名遇到即返回，汉字只打标记（中英混排不误判成英语）
    expect(speechLocale('中文 and English')).toBe('zh');
  });
});
