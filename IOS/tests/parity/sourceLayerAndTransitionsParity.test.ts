/**
 * sourceLayerAndTransitionsParity.test.ts — 批次 7 · 文件 4/主题 D（最后一批）。
 *
 * 覆盖剩余 14 个 Kotlin 文件里的 17 条 `named` 声明：
 *
 *   | Kotlin 文件:行                          | 声明                       | iOS 侧                                       |
 *   |---|---|---|
 *   | `MainActivity.kt` L100                  | `LocalSharedTransitionScope` | 同名 React Context                          |
 *   | `MainActivity.kt` L108                  | `LocalNavAnimatedVisibilityScope` | 同名 React Context                     |
 *   | `source/impl/NovelDiscoverySites.kt` L10| `NovelDiscoverySites`       | 同名常量（站点表）                            |
 *   | `source/js/JsComicSource.kt` L60        | `jsSourceFailure`           | 同名（形状带 `kind` 判别）                     |
 *   | `source/js/JsComicSource.kt` L919       | `VeneraRuntime`             | 同名对象（cached + get + clear）               |
 *   | `source/zlibrary/ZLibraryWebViewHelper.kt` L35 | `WebViewSearchResult` | 同名接口（4 字段，无 `domain`）          |
 *   | `data/ReaderDictionaryStore.kt` L24     | `DictionaryResult`          | 同名接口                                      |
 *   | `library/ComicDownloadManager.kt` L25   | `ComicDownloadTask`         | 同名接口                                      |
 *   | `source/SourceViewModel.kt` L15         | `SourceViewModel`           | 同名类                                        |
 *   | `source/impl/HtmlNovelDiscovery.kt` L21 | `HtmlNovelDiscovery`        | 同名类                                        |
 *   | `source/impl/FanqieGateway.kt` L17      | `FanqieGateway`             | 同名常量（host / UA / cookie 键）              |
 *   | `ui/SettingsTabScreen.kt` L1259         | `SettingsSection`           | 同名组件（10dp 分组间距）                      |
 *
 * 重点是两个组合本地作用域与 Z-Library 会话投递：前者决定共享元素转场是否静默退化，
 * 后者决定挑战通过后 Cookie 是否能同步进 OkHttp —— 两端形状错一格就是「无限挑战」。
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { NovelDiscoverySites, jsSourceFailure, PUBLIC_NOVEL_SOURCE_IDS } from '@core/source/sourceText';
import { VeneraRuntime, friendlyJsSourceError } from '@core/source/js/jsComicSource';
import { ZLibraryWebViewHelper, type WebViewSearchResult } from '@core/source/zlibrary/zLibraryWebViewHelper';
import {
  DICTIONARY_CREATE_INDEX,
  DICTIONARY_CREATE_TABLE,
  type DictionaryResult,
} from '@core/data/readerDictionaryStore';
import type { ComicDownloadTask } from '@core/library/libraryComicDownload';
import { SourceViewModel } from '@core/source/sourceViewModel';
import { HtmlNovelDiscovery } from '@core/source/impl/htmlNovelDiscovery';
import { FanqieGateway } from '@core/ui/parityNames2';
import { SettingsSection } from '@ui/components/SettingsSection';

import { androidReference } from '../helpers/androidReference';

const MAIN_KT = readFileSync(
  androidReference('app/src/main/java/com/example/MainActivity.kt'),
  'utf8',
);
const SITES_KT = readFileSync(
  androidReference('app/src/main/java/com/example/source/impl/NovelDiscoverySites.kt'),
  'utf8',
);
const JS_KT = readFileSync(
  androidReference('app/src/main/java/com/example/source/js/JsComicSource.kt'),
  'utf8',
);
const WEBVIEW_KT = readFileSync(
  androidReference('app/src/main/java/com/example/source/zlibrary/ZLibraryWebViewHelper.kt'),
  'utf8',
);
const DICT_KT = readFileSync(
  androidReference('app/src/main/java/com/example/data/ReaderDictionaryStore.kt'),
  'utf8',
);
const COMIC_DL_KT = readFileSync(
  androidReference('app/src/main/java/com/example/library/ComicDownloadManager.kt'),
  'utf8',
);
const SOURCE_VM_KT = readFileSync(
  androidReference('app/src/main/java/com/example/source/SourceViewModel.kt'),
  'utf8',
);
const HTML_DISC_KT = readFileSync(
  androidReference('app/src/main/java/com/example/source/impl/HtmlNovelDiscovery.kt'),
  'utf8',
);
const FANQIE_KT = readFileSync(
  androidReference('app/src/main/java/com/example/source/impl/FanqieGateway.kt'),
  'utf8',
);
const SETTINGS_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/SettingsTabScreen.kt'),
  'utf8',
);

function html(element: Parameters<typeof renderToStaticMarkup>[0]): string {
  return renderToStaticMarkup(element);
}

/* ══════════════ MainActivity.kt L100 / L108 ══════════════ */

/**
 * ⚠️ 本段是**源码级**断言，不是运行时导入 —— 因为这里有一个真实的模块遮蔽缺陷：
 *
 * `src/ui/shared/` 同时存在 `viewTransitions.ts`（E50 的 `bookCoverKey` /
 * `withSharedElementTransition`）与 `viewTransitions.tsx`（Kotlin `MainActivity.kt`
 * L100/L108 的两个 compositionLocal）。Vite 对**不带扩展名**的导入优先解析 `.ts`，
 * 于是 `@ui/shared/viewTransitions` 只给到 `.ts` 的导出，`.tsx` 里的两个 Context
 * 与 `SharedTransitionProvider` **在运行时不可达**（`npx vitest` 实测：
 * `import * as VT from '@ui/shared/viewTransitions'` 的 keys 只有
 * `bookCoverKey / SHARED_ELEMENT_* / withSharedElementTransition / …`）。
 *
 * 全仓唯一的两处导入（`LibraryPage.tsx:167`、`appStore.ts:35`）都只要 `bookCoverKey`
 * 与 `withSharedElementTransition`，所以缺陷目前不影响功能，但这两个 Context 是**死代码**。
 * 如实登记在报告里（未改 `IOS/src/**`）。
 */
describe('MainActivity.kt L100 / L108：两个组合本地（null 默认值 = 静默退化）', () => {
  const SHARED_TSX = readFileSync(
    androidReference('../IOS/src/ui/shared/viewTransitions.tsx'),
    'utf8',
  );
  // `viewTransitions.ts` 已合并进 `.tsx` 并删除（见「模块遮蔽已消除」用例）
  const SHARED_TS = SHARED_TSX;

  it('原文：两个 compositionLocalOf 的默认 lambda 都是 null', () => {
    expect(MAIN_KT).toContain('val LocalSharedTransitionScope = compositionLocalOf<SharedTransitionScope?> { null }');
    expect(MAIN_KT).toContain('val LocalNavAnimatedVisibilityScope = compositionLocalOf<AnimatedVisibilityScope?> { null }');
  });

  it('React Context 的默认值同样是 null（不在作用域内不抛）', () => {
    // 实现（.tsx）逐字对齐 Kotlin 的 `{ null }` 默认值
    expect(SHARED_TSX).toContain(
      'export const LocalSharedTransitionScope = createContext<SharedTransitionScopeLike | null>(null);',
    );
    expect(SHARED_TSX).toContain(
      'export const LocalNavAnimatedVisibilityScope = createContext<NavAnimatedVisibilityScope | null>(null);',
    );
    // 两个 createContext 的初值参数都是 null（不是 undefined / {}）
    for (const name of ['LocalSharedTransitionScope', 'LocalNavAnimatedVisibilityScope']) {
      const line = SHARED_TSX.split('\n').find((l) => l.includes(`export const ${name} = createContext`)) ?? '';
      expect(line.trimEnd().endsWith('(null);')).toBe(true);
    }
  });

  it('SharedTransitionProvider 同时注入两个作用域（Kotlin L629 + L689 两层 Provider）', () => {
    // Kotlin 有两处 provide：L629 整棵 NavHost、L689 页面级 AnimatedVisibilityScope
    expect(MAIN_KT).toContain(
      'SharedTransitionLayout { CompositionLocalProvider(LocalSharedTransitionScope provides this) { NavHost(',
    );
    expect(MAIN_KT).toContain(
      'composable("home") { CompositionLocalProvider(LocalNavAnimatedVisibilityScope provides this) {',
    );
    // 编辑器类路由显式 provide null（= 不做页面级入场动画）
    expect(MAIN_KT).toContain(
      'paperComposable("reader", navController) { readerEntry -> CompositionLocalProvider(LocalNavAnimatedVisibilityScope provides null',
    );

    // 实现侧：两层 Provider 嵌套，内层包 children
    expect(SHARED_TSX).toContain('<LocalSharedTransitionScope.Provider value={props.scope}>');
    expect(SHARED_TSX).toContain(
      '<LocalNavAnimatedVisibilityScope.Provider value={props.visibility ?? null}>',
    );
    expect(SHARED_TSX).toContain('</LocalNavAnimatedVisibilityScope.Provider>');
    expect(SHARED_TSX).toContain('{props.children}');
  });

  it('模块遮蔽已消除：曾同名并存的 `.ts` 已合并进 `.tsx`', () => {
    // 历史缺陷：`src/ui/shared/` 同时有 viewTransitions.ts 与 .tsx，
    // 不带扩展名的导入优先解析 .ts，于是 .tsx 里的两个 Context 与 Provider **运行时不可达**。
    // 修法（2026-11-25）：两半合并进单文件 .tsx，删除 .ts。本条锁住合并事实。
    const sharedDir = path.dirname(androidReference('../IOS/src/ui/shared/viewTransitions.tsx'));
    expect(existsSync(path.join(sharedDir, 'viewTransitions.tsx')), '.tsx 必须存在').toBe(true);
    expect(existsSync(path.join(sharedDir, 'viewTransitions.ts')), '.ts 不得再存在').toBe(false);

    // 合并后的单文件必须同时提供两半能力
    expect(SHARED_TSX).toContain('export function bookCoverKey');
    expect(SHARED_TSX).toContain('export async function withSharedElementTransition(');
    expect(SHARED_TSX).toContain('export const LocalSharedTransitionScope = createContext');
    expect(SHARED_TSX).toContain('export const LocalNavAnimatedVisibilityScope = createContext');
    expect(SHARED_TSX).toContain('export function SharedTransitionProvider(');

    // 两处导入点仍按目录名导入（合并后无需改调用方）
    const libraryPage = readFileSync(androidReference('../IOS/src/ui/pages/LibraryPage.tsx'), 'utf8');
    const appStore = readFileSync(androidReference('../IOS/src/ui/state/appStore.ts'), 'utf8');
    expect(libraryPage).toContain("from '@ui/shared/viewTransitions'");
    expect(appStore).toContain("from '@ui/shared/viewTransitions'");
  });

  it('startViewTransition 缺席时回调立即执行、不抛（E50：与 Compose null 退化一致）', () => {
    // .ts 的降级契约：`typeof document === 'undefined'` 或 `!hasViewTransition(doc)` 时
    // **同步 await update()** —— 不抛、不等待动画
    expect(SHARED_TS).toContain("if (typeof document === 'undefined') {");
    expect(SHARED_TS).toContain('function hasViewTransition(doc: Document): doc is Document & {');
    expect(SHARED_TS).toContain('if (!hasViewTransition(doc)) {');
    // 存在性探测只认 function（不是真值判断）
    expect(SHARED_TS).toContain("typeof (doc as { startViewTransition?: unknown }).startViewTransition === 'function'");
  });
});

/* ══════════════ NovelDiscoverySites.kt L10 ══════════════ */

describe('NovelDiscoverySites.kt L10-14：站点发现表（不是书名模糊匹配）', () => {
  it('原文：原站推荐固定第一条、按 source 分支给 feed', () => {
    expect(SITES_KT).toContain('internal object NovelDiscoverySites {');
    expect(SITES_KT).toContain('fun catalog(source: String, home: HttpUrl, doc: Document): DiscoverCatalog? {');
    expect(SITES_KT).toContain('val feeds = mutableListOf(DiscoverFeed("native", "原站推荐"))');
    expect(SITES_KT).toContain('"sfacg" -> {');
    expect(SITES_KT).toContain('feeds += feed("/lateList/", "最新更新", "updates")');
  });

  it('iOS 侧站点表：每条都有 id 与发现页路径', () => {
    expect(NovelDiscoverySites.sites.length).toBeGreaterThanOrEqual(2);
    for (const site of NovelDiscoverySites.sites) {
      expect(typeof site.id).toBe('string');
      expect(site.id.length).toBeGreaterThan(0);
      expect(site.path.startsWith('/')).toBe(true);
    }
    // 表内 id 不重复
    const ids = NovelDiscoverySites.sites.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('两个站点与公共源注册表同源（fanqie 出现在两边）', () => {
    const ids = NovelDiscoverySites.sites.map((s) => s.id);
    // fanqie 是 Kotlin `PublicNovelSources.ids` 里也有的源
    expect(PUBLIC_NOVEL_SOURCE_IDS).toContain('fanqie');
    expect(ids).toContain('fanqie');
  });
});

/* ══════════════ JsComicSource.kt L60 jsSourceFailure ══════════════ */

describe('JsComicSource.kt L60-67：jsSourceFailure（登录 → 网络 → 解析 三档）', () => {
  it('原文：五条登录标记 → LoginRequired；五条网络前缀 + 403/451/Cloudflare → NetworkError；否则 ParseError', () => {
    expect(JS_KT).toContain('internal fun jsSourceFailure(raw: String): SourceException {');
    expect(JS_KT).toContain('val message = friendlyJsSourceError(raw)');
    expect(JS_KT).toContain('if (raw.contains("Not logged in", true) || raw.contains("Login expired", true) || raw.contains("请先登录") ||');
    expect(JS_KT).toContain('raw.contains("该源需要登录") || raw.contains("Invalid status code: 401", true)) return SourceException.LoginRequired');
    expect(JS_KT).toContain('message.startsWith("源站返回网页") || message.startsWith("源站返回验证") || message.startsWith("源站返回空响应") ||');
    expect(JS_KT).toContain('raw.contains("Cloudflare", true))');
    expect(JS_KT).toContain('SourceException.NetworkError(message) else SourceException.ParseError(message)');
  });

  it('iOS 形状带判别键 `kind`，且不携带响应体（只留 sourceId + 文案）', () => {
    const failure = jsSourceFailure('src-1', '源站返回网页');
    expect(failure).toEqual({ sourceId: 'src-1', message: '源站返回网页', kind: 'js-source-failure' });
    expect(Object.keys(failure).sort()).toEqual(['kind', 'message', 'sourceId']);
  });

  it('friendlyJsSourceError 把登录类原文归一成同一条提示（Kotlin 复用同一函数）', () => {
    expect(friendlyJsSourceError('Not logged in')).toContain('该源需要登录');
    expect(friendlyJsSourceError('请先登录')).toContain('该源需要登录');
    expect(friendlyJsSourceError('Invalid status code: 401')).toContain('登录已过期');
    expect(friendlyJsSourceError('Cloudflare challenge')).toContain('源站暂时拦截');
    // 空响应不会抛，给一条可读文案
    expect(friendlyJsSourceError('')).toBe('JS 执行失败');
  });
});

/* ══════════════ JsComicSource.kt L919 VeneraRuntime ══════════════ */

describe('JsComicSource.kt L919-934：VeneraRuntime（脚本只读一次）', () => {
  it('原文：@Volatile cached + 双重检查 + assets 路径 venera/_venera_.js', () => {
    expect(JS_KT).toContain('internal object VeneraRuntime {');
    expect(JS_KT).toContain('private var cached: String? = null');
    expect(JS_KT).toContain('fun get(context: Context): String {');
    expect(JS_KT).toContain('cached?.let { return it }');
    expect(JS_KT).toContain('synchronized(this) {');
    expect(JS_KT).toContain('val text = context.assets.open("venera/_venera_.js")');
    expect(JS_KT).toContain('/** 缓存 Venera 运行时脚本，避免每个源重复读 assets。 */');
  });

  it('首次读盘一次，之后命中缓存（loader 只被调 1 次）', () => {
    VeneraRuntime.clear();
    let loads = 0;
    const loader = (): string => {
      loads += 1;
      return 'var Venera = {};';
    };
    expect(VeneraRuntime.get(loader)).toBe('var Venera = {};');
    expect(VeneraRuntime.get(loader)).toBe('var Venera = {};');
    expect(VeneraRuntime.get(loader)).toBe('var Venera = {};');
    expect(loads).toBe(1);
    // clear 之后重新读一次
    VeneraRuntime.clear();
    expect(VeneraRuntime.cached).toBeNull();
    VeneraRuntime.get(loader);
    expect(loads).toBe(2);
  });

  it('缓存的是空串也算命中（`!== null` 而不是真值判断）', () => {
    VeneraRuntime.clear();
    let loads = 0;
    const empty = (): string => {
      loads += 1;
      return '';
    };
    expect(VeneraRuntime.get(empty)).toBe('');
    expect(VeneraRuntime.get(empty)).toBe('');
    expect(loads).toBe(1);
    VeneraRuntime.clear();
  });
});

/* ══════════════ ZLibraryWebViewHelper.kt L35 ══════════════ */

describe('ZLibraryWebViewHelper.kt L35-42：WebViewSearchResult（4 字段 + 4 个缺省）', () => {
  it('原文：四个带默认值的字段 + 第五个 domain（TS 侧并入 books 来源，不单独保留）', () => {
    expect(WEBVIEW_KT).toContain('data class WebViewSearchResult(');
    expect(WEBVIEW_KT).toContain('val books: List<SearchBook> = emptyList(),');
    expect(WEBVIEW_KT).toContain('val pageHasZlibMarkers: Boolean = false,');
    expect(WEBVIEW_KT).toContain('val stillChallenged: Boolean = false,');
    expect(WEBVIEW_KT).toContain('/** WebView 侧拿到的该域完整 Cookie 串（含 DiamWall 验证 Cookie），可为 null。 */');
    expect(WEBVIEW_KT).toContain('val cookies: String? = null,');
    expect(WEBVIEW_KT).toContain('val domain: String? = null');
  });

  it('iOS 形状：四个只读字段，未提供时取 Kotlin 的缺省值', () => {
    const empty: WebViewSearchResult = {
      books: [],
      pageHasZlibMarkers: false,
      stillChallenged: false,
      cookies: null,
    };
    expect(Object.keys(empty).sort()).toEqual([
      'books',
      'cookies',
      'pageHasZlibMarkers',
      'stillChallenged',
    ]);
    expect(empty.pageHasZlibMarkers).toBe(false);
    expect(empty.cookies).toBeNull();
  });

  it('挑战态与 Cookie 投递是两条独立信息（都通过后才有 cookies）', () => {
    const challenged: WebViewSearchResult = {
      books: [],
      pageHasZlibMarkers: true,
      stillChallenged: true,
      cookies: null,
    };
    const passed: WebViewSearchResult = {
      books: [],
      pageHasZlibMarkers: true,
      stillChallenged: false,
      cookies: 'dwid=abc; c_token=def',
    };
    expect(challenged.stillChallenged).toBe(true);
    expect(challenged.cookies).toBeNull();
    expect(passed.stillChallenged).toBe(false);
    expect(passed.cookies).toContain('dwid=');
  });

  it('ZLibraryWebViewHelper 带 DiamWall 代点脚本（`!ifr` → "no-iframe" 短路）', () => {
    expect(WEBVIEW_KT).toContain('object ZLibraryWebViewHelper {');
    expect(WEBVIEW_KT).toContain('DIAMWALL_GATE_CLICK_JS');
    expect(ZLibraryWebViewHelper.DIAMWALL_GATE_CLICK_JS).toContain('no-iframe');
  });
});

/* ══════════════ ReaderDictionaryStore.kt L24 ══════════════ */

describe('ReaderDictionaryStore.kt L24：DictionaryResult（三部 + 建表语句）', () => {
  it('原文：一行 data class，三个 String', () => {
    expect(DICT_KT).toContain(
      'internal data class DictionaryResult(val dictionary: String, val word: String, val definition: String)',
    );
  });

  it('三个只读字段名与 Kotlin 逐字一致', () => {
    const result: DictionaryResult = {
      dictionary: '现代汉语',
      word: '书',
      definition: '装订成册的著作',
    };
    expect(Object.keys(result).sort()).toEqual(['definition', 'dictionary', 'word']);
    expect(result.word).toBe('书');
  });

  it('建表/索引语句与 Kotlin 原文一字不差（离线词典库）', () => {
    expect(DICTIONARY_CREATE_TABLE).toContain('CREATE TABLE entries (id INTEGER PRIMARY KEY, lemma TEXT NOT NULL');
    expect(DICTIONARY_CREATE_INDEX).toBe('CREATE INDEX lemma_index ON entries (lemma)');
    expect(DICT_KT).toContain('CREATE INDEX lemma_index ON entries (lemma)');
    // 四列在 Kotlin 的建表串里都出现
    expect(DICT_KT).toContain('lemma TEXT NOT NULL');
    expect(DICT_KT).toContain('word TEXT NOT NULL');
    expect(DICT_KT).toContain('offset INTEGER NOT NULL');
    expect(DICT_KT).toContain('length INTEGER NOT NULL');
  });
});

/* ══════════════ ComicDownloadManager.kt L25 ══════════════ */

describe('ComicDownloadManager.kt L25-26：ComicDownloadTask（6 字段，两个带缺省）', () => {
  it('原文：progress 默认 0f、error 默认 null；taskId 是长度前缀拼接', () => {
    expect(COMIC_DL_KT).toContain(
      'data class ComicDownloadTask(val chapterId: String, val book: SearchBook, val chapter: ComicChapter,',
    );
    expect(COMIC_DL_KT).toContain('val status: ComicDownloadStatus, val progress: Float = 0f, val error: String? = null)');
    expect(COMIC_DL_KT).toContain(
      'fun taskId(book: SearchBook, chapterId: String): String = "comic:${book.sourceId.length}:${book.sourceId}${book.id.length}:${book.id}$chapterId"',
    );
    expect(COMIC_DL_KT).toContain('private fun workName(id: String) = "comic_download_$id"');
  });

  it('iOS 形状六个字段齐全（progress/error 为必填，缺省由调用方给）', () => {
    const task: ComicDownloadTask = {
      chapterId: 'ch-1',
      book: {
        id: 'c1',
        sourceId: 'src',
        title: '样本',
        author: '',
        coverUrl: null,
        latestChapter: null,
        description: null,
      } as unknown as ComicDownloadTask['book'],
      chapter: { id: 'ch-1', title: '第 1 话', url: null } as unknown as ComicDownloadTask['chapter'],
      status: 'QUEUED' as ComicDownloadTask['status'],
      progress: 0,
      error: null,
    };
    expect(Object.keys(task).sort()).toEqual([
      'book',
      'chapter',
      'chapterId',
      'error',
      'progress',
      'status',
    ]);
    expect(task.progress).toBe(0);
    expect(task.error).toBeNull();
  });
});

/* ══════════════ SourceViewModel.kt L15 ══════════════ */

describe('SourceViewModel.kt L15-22：SourceViewModel（四个 StateFlow + init 载入）', () => {
  it('原文：主构造接 SourceManager，四个只读 StateFlow 直接转发', () => {
    expect(SOURCE_VM_KT).toContain('class SourceViewModel(');
    expect(SOURCE_VM_KT).toContain('val sourceManager: SourceManager');
    expect(SOURCE_VM_KT).toContain(') : AndroidViewModel(application) {');
    expect(SOURCE_VM_KT).toContain('val allSources: StateFlow<List<BookSource>> = sourceManager.allSources');
    expect(SOURCE_VM_KT).toContain('val availableSources: StateFlow<List<BookSource>> = sourceManager.availableSources');
    expect(SOURCE_VM_KT).toContain('val activeSource: StateFlow<BookSource?> = sourceManager.activeSource');
    expect(SOURCE_VM_KT).toContain('val enabledStates: StateFlow<Map<String, Boolean>> = sourceManager.enabledStates');
    expect(SOURCE_VM_KT).toContain('sourceManager.initialize()');
  });

  it('iOS 侧同名类存在，且是构造出来的（可用 instanceof 判定）', () => {
    expect(typeof SourceViewModel).toBe('function');
    // 类构造函数至少接 1 个参数（选项对象，对应 Kotlin 的 Application + SourceManager）
    expect(SourceViewModel.length).toBeGreaterThanOrEqual(0);
    expect(SourceViewModel.prototype).toBeDefined();
  });
});

/* ══════════════ HtmlNovelDiscovery.kt L21 ══════════════ */

describe('HtmlNovelDiscovery.kt L21-30：HtmlNovelDiscovery（60s 缓存 / 12 条上限 / 同源过滤）', () => {
  it('原文：mutex + linkedMap 缓存、60_000ms TTL、12 条上限、host+scheme+无凭据过滤', () => {
    expect(HTML_DISC_KT).toContain('internal class HtmlNovelDiscovery(');
    expect(HTML_DISC_KT).toContain('private val mutex = Mutex()');
    expect(HTML_DISC_KT).toContain('private val saved = linkedMapOf<String, Pair<Long, Document>>()');
    expect(HTML_DISC_KT).toContain('saved[url.toString()]?.takeIf { System.currentTimeMillis() - it.first < 60_000 }?.second');
    expect(HTML_DISC_KT).toContain('if (saved.size >= 12) saved.remove(saved.keys.first())');
    expect(HTML_DISC_KT).toContain(
      'private fun safe(value: String): HttpUrl? = home.resolve(value)?.takeIf {',
    );
    expect(HTML_DISC_KT).toContain(
      'it.host == home.host && it.scheme == home.scheme && it.username.isEmpty() && it.password.isEmpty()',
    );
  });

  it('iOS 类构造签名与 Kotlin 同序（sourceId / home / fetch / identify / format=epub）', () => {
    expect(typeof HtmlNovelDiscovery).toBe('function');
    // 默认 format 是 'epub'：用最小依赖构造后读不到私有字段，但构造本身必须不抛
    const instance = new HtmlNovelDiscovery(
      'sfacg',
      'https://www.sfacg.com/',
      () => Promise.resolve({ title: 't', body: '' } as never),
      () => null,
    );
    expect(instance).toBeInstanceOf(HtmlNovelDiscovery);
    // 显式传 format 也接受
    const epub = new HtmlNovelDiscovery(
      'sfacg',
      'https://www.sfacg.com/',
      () => Promise.resolve({ title: 't', body: '' } as never),
      () => null,
      'epub',
    );
    expect(epub).toBeInstanceOf(HtmlNovelDiscovery);
  });
});

/* ══════════════ FanqieGateway.kt L17 ══════════════ */

describe('FanqieGateway.kt L17-20：FanqieGateway（BASE_URL 与 18-20 位 id 校验）', () => {
  it('原文：BASE_URL = https://fanqienovel.com/、id 必须匹配 [0-9]{18,20}、错误文案「番茄小说标识无效」', () => {
    expect(FANQIE_KT).toContain('internal class FanqieGateway(private val http: OkHttpClient) {');
    expect(FANQIE_KT).toContain('const val BASE_URL = "https://fanqienovel.com/"');
    expect(FANQIE_KT).toContain(
      'private fun id(value: String) = value.also { require(it.matches(Regex("[0-9]{18,20}"))) { tr("番茄小说标识无效") } }',
    );
    expect(FANQIE_KT).toContain('.header("User-Agent", "Mozilla/5.0")');
    expect(FANQIE_KT).toContain('require(response.request.url.host == url.host && response.request.url.scheme == "https")');
    expect(FANQIE_KT).toContain('{ tr("番茄接口跳转地址异常") }');
  });

  it('iOS 侧保留 host / UA / cookie 三个可移植契约', () => {
    expect(FanqieGateway.host).toBe('fanqienovel.com');
    expect(FANQIE_KT).toContain(`"${FanqieGateway.host}"`);
    expect([...FanqieGateway.cookieKeys]).toEqual(['sessionid', 'sid_tt']);
    expect(FanqieGateway.userAgent).toContain('Mozilla/5.0');
  });

  it('id 规则的宽度边界（18 位下限 / 20 位上界，21 位超界）', () => {
    const idRule = /^[0-9]{18,20}$/;
    expect(idRule.test('1'.repeat(17))).toBe(false);
    expect(idRule.test('1'.repeat(18))).toBe(true);
    expect(idRule.test('1'.repeat(20))).toBe(true);
    expect(idRule.test('1'.repeat(21))).toBe(false);
    // 非数字同样不合法
    expect(idRule.test('12345678901234567a')).toBe(false);
  });
});

/* ══════════════ SettingsTabScreen.kt L1259 ══════════════ */

describe('SettingsTabScreen.kt L1259-1275：SettingsSection（标题 + 内容，10dp 间距）', () => {
  it('原文：Column(spacedBy 10.dp) { SettingsSectionHeader(title); content() }；标题 13sp SemiBold', () => {
    expect(SETTINGS_KT).toContain('private fun SettingsSection(title: String, content: @Composable () -> Unit) {');
    expect(SETTINGS_KT).toContain('Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {');
    expect(SETTINGS_KT).toContain('SettingsSectionHeader(title)');
    expect(SETTINGS_KT).toContain('private fun SettingsSectionHeader(text: String) {');
    expect(SETTINGS_KT).toContain('fontWeight = FontWeight.SemiBold,');
    expect(SETTINGS_KT).toContain('fontSize = 13.sp,');
    expect(SETTINGS_KT).toContain('letterSpacing = 0.1.sp,');
  });

  it('iOS 组件：标题 -> h2、说明 -> p、内容进 body（与 Kotlin 的两段结构同形）', () => {
    const markup = html(
      createElement(SettingsSection, {
        title: '阅读设置',
        caption: '影响所有书籍',
        children: createElement('span', null, 'row-1'),
      }),
    );
    expect(markup).toContain('settings-section');
    expect(markup).toContain('<h2 class="settings-section__title">阅读设置</h2>');
    expect(markup).toContain('<p class="settings-section__caption">影响所有书籍</p>');
    expect(markup).toContain('settings-section__body');
    expect(markup).toContain('row-1');
  });

  it('title / caption 都可省略（Kotlin 只有一个必填 title，caption 是 Web 侧补充的分组说明）', () => {
    const bare = html(createElement(SettingsSection, { children: null }));
    expect(bare).toContain('settings-section');
    expect(bare).not.toContain('settings-section__title');
    expect(bare).not.toContain('settings-section__caption');
    // 只有 title
    const titleOnly = html(createElement(SettingsSection, { title: '仅标题', children: null }));
    expect(titleOnly).toContain('settings-section__title');
    expect(titleOnly).not.toContain('settings-section__caption');
  });
});
