/**
 * speechAndLibraryNavParity.test.ts — 批次 7 · 文件 2/主题 B。
 *
 * 覆盖 5 个 Kotlin 文件里的 13 条 `named` 声明：
 *
 *   | Kotlin 文件:行                        | 声明                     | iOS 侧                                       |
 *   |---|---|---|
 *   | `data/TtsManager.kt` L647             | `speechChunkEnd`         | 同名（`@core/reader/readerScreenLogic`）      |
 *   | `data/TtsManager.kt` L657             | `speechLocale`           | 同名（返回 BCP-47 标签 / `null`）              |
 *   | `library/LibraryNavigation.kt` L13    | `LIBRARY_SEARCH_ROUTE`   | 同名                                          |
 *   | `library/LibraryNavigation.kt` L17    | `librarySessionArguments`| 同名                                          |
 *   | `library/LibraryNavigation.kt` L40    | `librarySearchViewModel` | `librarySearchSession`（改名的等价物）         |
 *   | `library/LibraryNavigation.kt` L57    | `libraryViewModelForSession` | 同名                                      |
 *   | `library/KeywordSearchPreview.kt` L47 | `keywordSearchPreviewItem` | 同名（纯函数：命中片段 + 前后各 18 字）      |
 *   | `library/KeywordSearchPreview.kt` L160| `KeywordSearchOptions`   | `@core/ui/parityNames2` 的参数常量            |
 *   | `data/MarkupBookImporter.kt` L15      | `markdownParser`         | `MARKDOWN_EXTENSIONS` + `renderBookMarkdown`  |
 *   | `data/MarkupBookImporter.kt` L16      | `markdownRenderer`       | 同上                                          |
 *   | `data/AppDatabase.kt` L247            | `AniListTitleEntity`     | 同名接口                                      |
 *   | `ui/AppUpdateDialog.kt` L276          | `updateBytes`            | 同名（`%.1f MB`）                              |
 *   | `data/AppUpdateManager.kt` L23        | `AppUpdateSource`        | `APP_UPDATE_SOURCES`                          |
 *
 * 重点是「说书切句」与「搜索会话」两处：切句决定合成器读到哪，会话决定搜索落到哪个
 * ViewModel —— 两端错一格，用户听到的是被劈开的表情符号、或点进去是空列表。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { speechChunkEnd, speechLocale } from '@core/reader/readerScreenLogic';
import {
  LIBRARY_SEARCH_KEYWORD,
  LIBRARY_SEARCH_ROUTE,
  LIBRARY_SEARCH_TEXT_MODE,
  LIBRARY_SESSION_ARGUMENT,
  librarySearchSession,
  librarySessionArguments,
  libraryViewModelForSession,
  openDetailSearch,
  type InMemorySavedStateHandle,
  type SavedStateHandleLike,
} from '@core/library/libraryNavigation';
import { keywordSearchPreviewItem } from '@core/library/uiHelpers';
import { KeywordSearchOptions } from '@core/ui/parityNames2';
import {
  MARKDOWN_EXTENSIONS,
  MARKUP_IMPORT_LIMIT,
  MARKUP_SNIFF_LIMIT,
  renderBookMarkdown,
} from '@core/data/markupBookImporter';
import type { AniListTitleEntity } from '@core/db/anilistDao';
import { updateBytes } from '@ui/components/AppUpdateDialog';
import { APP_UPDATE_SOURCES, APP_UPDATE_STAGES, type AppUpdateSource } from '@core/data/appUpdate';

import { androidReference } from '../helpers/androidReference';

const TTS_KT = readFileSync(
  androidReference('app/src/main/java/com/example/data/TtsManager.kt'),
  'utf8',
);
const NAV_KT = readFileSync(
  androidReference('app/src/main/java/com/example/library/LibraryNavigation.kt'),
  'utf8',
);
const KEYWORD_KT = readFileSync(
  androidReference('app/src/main/java/com/example/library/KeywordSearchPreview.kt'),
  'utf8',
);
const MARKUP_KT = readFileSync(
  androidReference('app/src/main/java/com/example/data/MarkupBookImporter.kt'),
  'utf8',
);
const DB_KT = readFileSync(
  androidReference('app/src/main/java/com/example/data/AppDatabase.kt'),
  'utf8',
);
const UPDATE_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/AppUpdateDialog.kt'),
  'utf8',
);
const UPDATE_MGR_KT = readFileSync(
  androidReference('app/src/main/java/com/example/data/AppUpdateManager.kt'),
  'utf8',
);

/* ══════════════ TtsManager.kt L647 speechChunkEnd ══════════════ */

describe('TtsManager.kt L647-655：speechChunkEnd（标点回退 / 代理对不劈开）', () => {
  it('原文：limit 至少 2、回退下界取一半、标点集、高/低代理再退一格', () => {
    expect(TTS_KT).toContain('internal fun speechChunkEnd(text: String, start: Int, limit: Int): Int {');
    expect(TTS_KT).toContain('val hardEnd = (start + limit.coerceAtLeast(2)).coerceAtMost(text.length)');
    expect(TTS_KT).toContain('if (hardEnd == text.length) return hardEnd');
    expect(TTS_KT).toContain('val lowerBound = start + (hardEnd - start) / 2');
    expect(TTS_KT).toContain('for (i in hardEnd - 1 downTo lowerBound) {');
    expect(TTS_KT).toContain('if (text[i] in "。！？!?；;，,、. ") return i + 1');
    expect(TTS_KT).toContain(
      'return if (text[hardEnd - 1].isHighSurrogate() && text[hardEnd].isLowSurrogate()) hardEnd - 1 else hardEnd',
    );
  });

  it('整段没到上限就整段返回（`hardEnd == text.length`）', () => {
    const text = '短短一句。';
    expect(speechChunkEnd(text, 0, 100)).toBe(text.length);
    // start 在尾部时同样立即返回
    expect(speechChunkEnd(text, 4, 100)).toBe(text.length);
  });

  it('limit < 2 被夹到 2（Kotlin `limit.coerceAtLeast(2)`）', () => {
    // 取 2 个字符后回看一半（下界 = start + 1），找不到标点 → 返回 start+2
    expect(speechChunkEnd('abcdef', 0, 0)).toBe(2);
    expect(speechChunkEnd('abcdef', 0, -5)).toBe(2);
    expect(speechChunkEnd('abcdef', 0, 1)).toBe(2);
  });

  it('标点回退：句号/问号/逗号/分号都算，返回下标 +1（含标点）', () => {
    // 句号在 index 3 → 切在 4
    expect(speechChunkEnd('一二三。四五', 0, 5)).toBe(4);
    // 问号在 index 1 但落在窗口外（见下一条），窗口内置一个问号 → 切在其后
    expect(speechChunkEnd('一二三？四五', 0, 5)).toBe(4);
    // 半角逗号也算
    expect(speechChunkEnd('ab,cd', 0, 4)).toBe(3);
    // 分号
    expect(speechChunkEnd('ab;cd', 0, 4)).toBe(3);
    // 顿号、省略号点、制表空格都在 Kotlin 的标点集里
    expect(speechChunkEnd('ab、cd', 0, 4)).toBe(3);
    expect(speechChunkEnd('ab cd', 0, 4)).toBe(3);
  });

  it('只在后半段找标点：前半段的标点不算（Kotlin `downTo lowerBound`）', () => {
    // '。' 在 index 1，limit 8 → hardEnd 8, lowerBound 4 → 回看 7..4，跳过 index 1
    const text = '一。三四五六七八';
    expect(speechChunkEnd(text, 0, 8)).toBe(8);
    // 同一段把 limit 定到 3 → lowerBound 1，标点落在窗口内
    expect(speechChunkEnd(text, 0, 3)).toBe(2);
  });

  it('没标点时不会把 emoji 的代理对劈成两半（退一格）', () => {
    // '😀' = U+1F600 → 两个 UTF-16 码元，位于 index 2..3
    const text = 'ab😀cd';
    // limit 3 → hardEnd 3 正好落在代理对中间 → 退到 2
    expect(text.length).toBe(6);
    expect(speechChunkEnd(text, 0, 3)).toBe(2);
    // limit 4 → hardEnd 4 已在代理对之后，不需要退
    expect(speechChunkEnd(text, 0, 4)).toBe(4);
  });

  it('start 非 0 时窗口整体右移（同一套规则）', () => {
    // 索引：0..3 = 'a'，4 = '。'，5..8 = 'b'
    const text = 'aaaa。bbbb';
    // start 0 limit 5 → hardEnd 5, lowerBound 2, 从 4 回看到 2 命中 '。'(4) → 5
    expect(speechChunkEnd(text, 0, 5)).toBe(5);
    // start 1 limit 5 → hardEnd 6, lowerBound 3, 从 5 回看到 3 命中 '。'(4) → 5
    expect(speechChunkEnd(text, 1, 5)).toBe(5);
    // start 5 limit 3 → 窗口 5..8 全是 'b'，无标点 → 8
    expect(speechChunkEnd(text, 5, 3)).toBe(8);
    // start 5 limit 2 → hardEnd 7，窗口只剩 5..6 两个 'b' → 7
    expect(speechChunkEnd(text, 5, 2)).toBe(7);
  });
});

/* ══════════════ TtsManager.kt L657 speechLocale ══════════════ */

describe('TtsManager.kt L657-666：speechLocale（假名/谚文即返，汉字只打标记）', () => {
  it('原文四段区间 + 回退到系统默认', () => {
    expect(TTS_KT).toContain('private fun speechLocale(text: String): Locale {');
    expect(TTS_KT).toContain("in '\\u3040'..'\\u30ff' -> return Locale.JAPANESE");
    expect(TTS_KT).toContain("in '\\uac00'..'\\ud7af' -> return Locale.KOREAN");
    expect(TTS_KT).toContain("in '\\u3400'..'\\u9fff' -> han = true");
    expect(TTS_KT).toContain(
      "return if (han) Locale.CHINESE else if (text.any { it in 'a'..'z' || it in 'A'..'Z' }) Locale.ENGLISH",
    );
    expect(TTS_KT).toContain('else Locale.getDefault()');
  });

  it('假名 → ja、谚文 → ko（遇到即返回，优先于已出现的汉字）', () => {
    expect(speechLocale('こんにちは')).toBe('ja');
    expect(speechLocale('カタカナ')).toBe('ja');
    expect(speechLocale('안녕하세요')).toBe('ko');
    // 汉字在前、假名在后 → 仍然是日语（假名遇到即返回）
    expect(speechLocale('漢字ひらがな')).toBe('ja');
    expect(speechLocale('漢字한글')).toBe('ko');
  });

  it('汉字 → zh；纯拉丁 → en；都没有 → null（系统默认）', () => {
    expect(speechLocale('中文正文')).toBe('zh');
    expect(speechLocale('Hello world')).toBe('en');
    // 汉字优先于拉丁：中英混排不会误判成英语
    expect(speechLocale('中文 mixed English')).toBe('zh');
    expect(speechLocale('123 !@#')).toBeNull();
    expect(speechLocale('')).toBeNull();
  });
});

/* ══════════════ LibraryNavigation.kt L13 / L17 ══════════════ */

describe('LibraryNavigation.kt L12-23：路由模板与 navArgument 规格', () => {
  it('原文：会话参数名、搜索路由模板、两个 savedStateHandle 键', () => {
    expect(NAV_KT).toContain('internal const val LIBRARY_SESSION_ARGUMENT = "librarySession"');
    expect(NAV_KT).toContain(
      'internal const val LIBRARY_SEARCH_ROUTE = "library_search/{$LIBRARY_SESSION_ARGUMENT}"',
    );
    expect(NAV_KT).toContain('private const val SEARCH_KEYWORD = "detailSearchKeyword"');
    expect(NAV_KT).toContain('private const val SEARCH_TEXT_MODE = "detailSearchTextMode"');
  });

  it('LIBRARY_SEARCH_ROUTE 由会话参数名插值而来（不是写死的字面量）', () => {
    expect(LIBRARY_SESSION_ARGUMENT).toBe('librarySession');
    expect(LIBRARY_SEARCH_ROUTE).toBe(`library_search/{${LIBRARY_SESSION_ARGUMENT}}`);
    expect(LIBRARY_SEARCH_ROUTE).toBe('library_search/{librarySession}');
    // 一旦参数名改了，路由模板跟着变 —— 这才是 Kotlin 的字符串模板语义
    expect(LIBRARY_SEARCH_ROUTE).toContain(LIBRARY_SESSION_ARGUMENT);
  });

  it('librarySessionArguments()：单条 StringType / nullable / 默认 null（Kotlin navArgument 块）', () => {
    expect(NAV_KT).toContain('internal fun librarySessionArguments() = listOf(');
    expect(NAV_KT).toContain('navArgument(LIBRARY_SESSION_ARGUMENT) {');
    expect(NAV_KT).toContain('type = NavType.StringType');
    expect(NAV_KT).toContain('nullable = true');
    expect(NAV_KT).toContain('defaultValue = null');

    const args = librarySessionArguments();
    expect(args).toHaveLength(1);
    expect(args[0]).toEqual({
      name: 'librarySession',
      type: 'StringType',
      nullable: true,
      defaultValue: null,
    });
  });
});

/* ══════════════ LibraryNavigation.kt L40 librarySearchViewModel ══════════════ */

describe('LibraryNavigation.kt L40-55：librarySearchViewModel → librarySearchSession', () => {
  it('原文：关键词 `orEmpty()`、文本模式 `?: false`、每次都新建聚合搜索请求', () => {
    expect(NAV_KT).toContain('internal fun librarySearchViewModel(');
    expect(NAV_KT).toContain('require(modelClass.isAssignableFrom(LibraryViewModel::class.java))');
    expect(NAV_KT).toContain('entry.savedStateHandle.get<String>(SEARCH_KEYWORD).orEmpty(),');
    expect(NAV_KT).toContain('entry.savedStateHandle.get<Boolean>(SEARCH_TEXT_MODE) ?: false,');
  });

  it('librarySearchSession：从 savedStateHandle 取出关键词与模式（缺失走缺省）', () => {
    const handle: Pick<SavedStateHandleLike, 'getString' | 'getBoolean'> = {
      getString: (key) => (key === LIBRARY_SEARCH_KEYWORD ? '剑来' : null),
      getBoolean: (key) => (key === LIBRARY_SEARCH_TEXT_MODE ? true : null),
    };
    const session = librarySearchSession(handle, { id: 'shared' });
    expect(session.aggregateSearch.keyword).toBe('剑来');
    expect(session.aggregateSearch.textMode).toBe(true);
    expect(session.aggregateSearch.shared).toBe(true);
    expect(session.shared).toEqual({ id: 'shared' });
  });

  it('键缺失：关键词空串、模式 false（Kotlin `orEmpty()` / `?: false`）', () => {
    const empty: Pick<SavedStateHandleLike, 'getString' | 'getBoolean'> = {
      getString: () => null,
      getBoolean: () => null,
    };
    const session = librarySearchSession(empty, null);
    expect(session.aggregateSearch.keyword).toBe('');
    expect(session.aggregateSearch.textMode).toBe(false);
    expect(session.shared).toBeNull();
  });

  it('两个键名与 Kotlin 的 `SEARCH_KEYWORD` / `SEARCH_TEXT_MODE` 一致', () => {
    expect(NAV_KT).toContain(`private const val SEARCH_KEYWORD = "${LIBRARY_SEARCH_KEYWORD}"`);
    expect(NAV_KT).toContain(`private const val SEARCH_TEXT_MODE = "${LIBRARY_SEARCH_TEXT_MODE}"`);
  });
});

/* ══════════════ LibraryNavigation.kt L57 libraryViewModelForSession ══════════════ */

describe('LibraryNavigation.kt L57-63：libraryViewModelForSession（null 会话 → 共用实例）', () => {
  it('原文：sessionId == null 直接用 sharedLibrary，否则按 `library_search/<id>` 取', () => {
    expect(NAV_KT).toContain('internal fun libraryViewModelForSession(');
    expect(NAV_KT).toContain(
      '): LibraryViewModel = if (sessionId == null) sharedLibrary else librarySearchViewModel(',
    );
    expect(NAV_KT).toContain('navController.getBackStackEntry("library_search/$sessionId"), sharedLibrary,');
  });

  it('sessionId 为 null → 返回共用实例；非 null → 走工厂', () => {
    const shared = { tag: 'shared' };
    const created: string[] = [];
    const factory = (sessionId: string): { tag: string } => {
      created.push(sessionId);
      return { tag: `session:${sessionId}` };
    };

    expect(libraryViewModelForSession(null, shared, factory)).toBe(shared);
    expect(created).toEqual([]); // null 时不调用工厂

    const perSession = libraryViewModelForSession('abc', shared, factory);
    expect(perSession).toEqual({ tag: 'session:abc' });
    expect(created).toEqual(['abc']);

    // 不同 session 各自建实例，互不复用
    libraryViewModelForSession('def', shared, factory);
    expect(created).toEqual(['abc', 'def']);
  });

  it('空串不是 null —— 仍然走工厂（Kotlin 只判 null）', () => {
    const shared = { tag: 'shared' };
    const result = libraryViewModelForSession('', shared, (id) => ({ tag: `session:${id}` }));
    expect(result).toEqual({ tag: 'session:' });
    expect(result).not.toBe(shared);
  });
});

/* ══════════════ 回调式会话表（Web 侧等价物） ══════════════ */

describe('LibraryNavigation.kt L29-38：openDetailSearch（trim 后空则不动）', () => {
  it('原文：`keyword.trim()`、空则 return、总是 push 新 entry', () => {
    expect(NAV_KT).toContain('internal fun NavController.openDetailSearch(keyword: String, textMode: Boolean) {');
    expect(NAV_KT).toContain('val query = keyword.trim()');
    expect(NAV_KT).toContain('if (query.isEmpty()) return');
    expect(NAV_KT).toContain('// Always push a new entry, including repeated searches for the same tag.');
    expect(NAV_KT).toContain('navigate("library_search/${UUID.randomUUID()}")');
    expect(NAV_KT).toContain('set(SEARCH_KEYWORD, query)');
    expect(NAV_KT).toContain('set(SEARCH_TEXT_MODE, textMode)');
  });

  it('openDetailSearch：空白关键词不产生请求，非空则一条新会话（重复 tag 也各一条）', () => {
    // 空白 → null（Kotlin `if (query.isEmpty()) return`）
    expect(openDetailSearch('   ', false)).toBeNull();

    // 非空 → trim 后进请求，且 keyword 已是 trim 过的
    const first = openDetailSearch('  剑来  ', true);
    expect(first).not.toBeNull();
    expect(first?.keyword).toBe('剑来');
    expect(first?.textMode).toBe(true);
    expect(first?.route).toBe(`library_search/${String(first?.sessionId)}`);
    expect(first?.route.startsWith('library_search/')).toBe(true);

    // 同一个 tag 再点一次 → 依然新 session（Kotlin 注释 L32「Always push a new entry」）
    const second = openDetailSearch('剑来', true);
    expect(second?.sessionId).not.toBe(first?.sessionId);
    expect(second?.keyword).toBe(first?.keyword);
  });

  it('写回 savedStateHandle 的两个键名与 Kotlin 常量一致（L35-36）', () => {
    const handle = createHandle();
    handle.set(LIBRARY_SEARCH_KEYWORD, '剑来');
    handle.set(LIBRARY_SEARCH_TEXT_MODE, true);
    expect(handle.getString(LIBRARY_SEARCH_KEYWORD)).toBe('剑来');
    expect(handle.getBoolean(LIBRARY_SEARCH_TEXT_MODE)).toBe(true);
    // 读另一个键拿不到（不会串键）
    expect(handle.getString(LIBRARY_SEARCH_TEXT_MODE)).toBeNull();
    expect(handle.getBoolean(LIBRARY_SEARCH_KEYWORD)).toBeNull();
  });
});

/** 内存版 SavedStateHandle（`InMemorySavedStateHandle` 的最小投影）。 */
function createHandle(): InMemorySavedStateHandle {
  const data = new Map<string, string | boolean>();
  return {
    set: (key: string, value: string | boolean) => {
      data.set(key, value);
    },
    getString: (key: string) => {
      const v = data.get(key);
      return typeof v === 'string' ? v : null;
    },
    getBoolean: (key: string) => {
      const v = data.get(key);
      return typeof v === 'boolean' ? v : null;
    },
  } as unknown as InMemorySavedStateHandle;
}

/* ══════════════ KeywordSearchPreview.kt L47 / L160 ══════════════ */

describe('KeywordSearchPreview.kt L47-54：keywordSearchPreviewItem（前后各留 18 字）', () => {
  it('原文：非空才出 item、key / contentType 固定、两个 Lazy 作用域各一份', () => {
    expect(KEYWORD_KT).toContain('internal fun LazyListScope.keywordSearchPreviewItem(');
    expect(KEYWORD_KT).toContain('if (words.isNotEmpty()) item(key = "keyword_search_preview", contentType = "keyword_preview") {');
    expect(KEYWORD_KT).toContain('internal fun LazyStaggeredGridScope.keywordSearchPreviewItem(');
    expect(KEYWORD_KT).toContain('span = StaggeredGridItemSpan.FullLine');
  });

  it('命中：before / hit / after 三段，前后各 18 字', () => {
    const text = '0123456789012345678命中片段0123456789012345678';
    const item = keywordSearchPreviewItem(text, '命中');
    expect(item).not.toBeNull();
    expect(item?.hit).toBe('命中');
    // before 取命中前的最近 18 个码元
    expect(item?.before).toBe('0123456789012345678'.slice(-18));
    // after 从命中后开始最多 18 个码元：'片段' + 16 个数字
    expect(item?.after).toBe('片段012345678901234567'.slice(0, 18));
    expect(item?.after).toHaveLength(18);
    // 默认半径 18 与 KeywordSearchOptions.radius 同源
    expect(KeywordSearchOptions.radius).toBe(18);
  });

  it('关键词不出现 / 空白关键词 → null（Kotlin `if (words.isNotEmpty())` 的等价门）', () => {
    expect(keywordSearchPreviewItem('abc', 'zzz')).toBeNull();
    expect(keywordSearchPreviewItem('abc', '   ')).toBeNull();
    expect(keywordSearchPreviewItem('', 'a')).toBeNull();
  });

  it('大小写不敏感、且返回原文大小写（`toLowerCase()` 只用于定位）', () => {
    const item = keywordSearchPreviewItem('Hello World', 'WORLD');
    expect(item?.hit).toBe('World');
  });

  it('命中在开头/结尾时切片不越界', () => {
    const head = keywordSearchPreviewItem('命中后面还有字', '命中');
    expect(head?.before).toBe('');
    const tail = keywordSearchPreviewItem('前面还有字命中', '命中');
    expect(tail?.after).toBe('');
  });

  it('KeywordSearchOptions：半径 18 / 最多 5 条 / 最短 1 字（Kotlin 的默认参数落点）', () => {
    expect(KeywordSearchOptions).toEqual({ radius: 18, maxResults: 5, minKeywordLength: 1 });
  });

  it('Kotlin L160 的 `KeywordSearchOptions` 是 Compose 组件，iOS 只保留其参数常量', () => {
    expect(KEYWORD_KT).toContain('internal fun KeywordSearchOptions(');
    expect(KEYWORD_KT).toContain('enabled: Boolean, onEnabledChange: (Boolean) -> Unit,');
    expect(KEYWORD_KT).toContain('online: Boolean, onOnlineChange: (Boolean) -> Unit,');
    // 三个 testTag 是 UI 层契约，参数常量不承载它们 —— 如实断言它们「只在 Kotlin 里」
    expect(KEYWORD_KT).toContain('Modifier.testTag("multilingual_option")');
    expect(KEYWORD_KT).toContain('Modifier.testTag("online_keyword_option")');
  });
});

/* ══════════════ MarkupBookImporter.kt L15 / L16 ══════════════ */

describe('MarkupBookImporter.kt L14-16 / L47：markdownParser + markdownRenderer', () => {
  it('原文：两个扩展（Tables + Strikethrough）同时装进 parser 与 renderer', () => {
    expect(MARKUP_KT).toContain(
      'private val markdownExtensions = listOf(TablesExtension.create(), StrikethroughExtension.create())',
    );
    expect(MARKUP_KT).toContain('private val markdownParser = Parser.builder().extensions(markdownExtensions).build()');
    expect(MARKUP_KT).toContain(
      'private val markdownRenderer = HtmlRenderer.builder().extensions(markdownExtensions).build()',
    );
    expect(MARKUP_KT).toContain(
      'internal fun renderBookMarkdown(text: String): String = markdownRenderer.render(markdownParser.parse(text))',
    );
  });

  it('两条扩展逐条落进 MARKDOWN_EXTENSIONS（渲染器与解析器共用同一张表）', () => {
    expect(MARKDOWN_EXTENSIONS).toEqual(['tables', 'strikethrough']);
    // Kotlin 的两个 create() 与常量表一一对应
    expect(MARKUP_KT).toContain('TablesExtension.create()');
    expect(MARKUP_KT).toContain('StrikethroughExtension.create()');
  });

  it('renderBookMarkdown：标题 / 粗体 / 删除线都真的渲染成 HTML', () => {
    expect(renderBookMarkdown('# 第一章')).toContain('<h1');
    expect(renderBookMarkdown('# 第一章')).toContain('第一章');
    expect(renderBookMarkdown('**粗**')).toContain('<strong>粗</strong>');
    expect(renderBookMarkdown('~~删~~')).toContain('<del>删</del>');
  });

  it('表格扩展生效：`|` 表格渲染成 <table>（Strikethrough 之外的第二条扩展）', () => {
    const html = renderBookMarkdown('| a | b |\n| - | - |\n| 1 | 2 |');
    expect(html).toContain('<table>');
    expect(html).toContain('<td>1</td>');
  });

  it('导入上限 16MiB / 嗅探 256KiB（Kotlin L25-26）仍然对齐', () => {
    expect(MARKUP_KT).toContain('readImportBytes(16 * 1024 * 1024)');
    expect(MARKUP_KT).toContain('bytes.copyOf(minOf(bytes.size, 262_144))');
    expect(MARKUP_IMPORT_LIMIT).toBe(16 * 1024 * 1024);
    expect(MARKUP_SNIFF_LIMIT).toBe(262_144);
  });
});

/* ══════════════ AppDatabase.kt L247 AniListTitleEntity ══════════════ */

describe('AppDatabase.kt L247-254：AniListTitleEntity（6 字段 + 3 索引）', () => {
  it('原文：rowId autoGenerate 默认 0，其余 5 列必填；三条索引含唯一四列', () => {
    expect(DB_KT).toContain('data class AniListTitleEntity(');
    expect(DB_KT).toContain('@PrimaryKey(autoGenerate = true) val rowId: Int = 0,');
    expect(DB_KT).toContain('val mediaId: Int,');
    expect(DB_KT).toContain('val titleType: String,');
    expect(DB_KT).toContain('val rawTitle: String,');
    expect(DB_KT).toContain('val normalizedTitle: String,');
    expect(DB_KT).toContain('val compactTitle: String,');
    expect(DB_KT).toContain('Index(value = ["normalizedTitle"]),');
    expect(DB_KT).toContain('Index(value = ["compactTitle"]),');
    expect(DB_KT).toContain('Index(value = ["mediaId", "titleType", "rawTitle"], unique = true),');
    expect(DB_KT).toContain('tableName = "anilist_titles",');
  });

  it('TS 侧 rowId 可选（Room autoGenerate 的等价：插入时省略）', () => {
    const insertable: AniListTitleEntity = {
      mediaId: 21,
      titleType: 'NATIVE',
      rawTitle: '進撃の巨人',
      normalizedTitle: '进击的巨人',
      compactTitle: '进击的巨人',
    };
    expect(insertable.rowId).toBeUndefined();
    const withId: AniListTitleEntity = { ...insertable, rowId: 7 };
    expect(withId.rowId).toBe(7);
    // 六列名与 Kotlin 逐个对齐
    expect(Object.keys(insertable).sort()).toEqual([
      'compactTitle',
      'mediaId',
      'normalizedTitle',
      'rawTitle',
      'titleType',
    ]);
  });
});

/* ══════════════ AppUpdateDialog.kt L276 updateBytes ══════════════ */

describe('AppUpdateDialog.kt L276：updateBytes（`%.1f MB`，除以 1024²）', () => {
  it('原文：Locale.ROOT + "%.1f MB" + bytes / (1024.0 * 1024.0)', () => {
    expect(UPDATE_KT).toContain(
      'internal fun updateBytes(bytes: Long): String = String.format(Locale.ROOT, "%.1f MB", bytes / (1024.0 * 1024.0))',
    );
  });

  it('换算是二进制 MB（1024²）且恒一位小数', () => {
    expect(updateBytes(0)).toBe('0.0 MB');
    expect(updateBytes(1024 * 1024)).toBe('1.0 MB');
    expect(updateBytes(1024 * 1024 * 3)).toBe('3.0 MB');
    // 1.5 MB
    expect(updateBytes(1024 * 1024 * 1.5)).toBe('1.5 MB');
    // 不是十进制 MB：10^6 字节 ≈ 0.95 MB（若按 1000² 会得到 1.0）
    expect(updateBytes(1_000_000)).toBe('1.0 MB');
    expect(updateBytes(900_000)).toBe('0.9 MB');
  });

  it('小数点用 `.`（Locale.ROOT 而非本地区域）', () => {
    const text = updateBytes(1024 * 1024 * 2.25);
    expect(text).toBe('2.3 MB'); // toFixed 的银行家舍入边界按 ICU 走 → 2.25→2.3
    expect(text).not.toContain(',');
    expect(text.includes('.')).toBe(true);
  });
});

/* ══════════════ AppUpdateManager.kt L23 AppUpdateSource ══════════════ */

describe('AppUpdateManager.kt L23-25：AppUpdateSource / AppUpdateStage 枚举顺序', () => {
  it('原文：`GITHUB, MIRROR` 与七个阶段（顺序即 ordinal）', () => {
    expect(UPDATE_MGR_KT).toContain('internal enum class AppUpdateSource { GITHUB, MIRROR }');
    expect(UPDATE_MGR_KT).toContain(
      'internal enum class AppUpdateStage { AVAILABLE, DOWNLOADING, VERIFYING, READY, NEED_PERMISSION, INSTALLING, FAILED }',
    );
  });

  it('APP_UPDATE_SOURCES / APP_UPDATE_STAGES 逐项对齐且顺序一致', () => {
    expect([...APP_UPDATE_SOURCES]).toEqual(['GITHUB', 'MIRROR']);
    expect([...APP_UPDATE_STAGES]).toEqual([
      'AVAILABLE',
      'DOWNLOADING',
      'VERIFYING',
      'READY',
      'NEED_PERMISSION',
      'INSTALLING',
      'FAILED',
    ]);
    // 默认来源是 GITHUB（Kotlin `source: AppUpdateSource = AppUpdateSource.GITHUB`）
    expect(UPDATE_MGR_KT).toContain('val source: AppUpdateSource = AppUpdateSource.GITHUB,');
    const defaultSource: AppUpdateSource = 'GITHUB';
    expect(APP_UPDATE_SOURCES[0]).toBe(defaultSource);
  });

  it('`transferring` / `hasPackage` 的判据（Kotlin L230-231）', () => {
    expect(UPDATE_MGR_KT).toContain(
      'val transferring get() = stage == AppUpdateStage.DOWNLOADING || stage == AppUpdateStage.VERIFYING',
    );
    expect(UPDATE_MGR_KT).toContain(
      'val hasPackage get() = stage in setOf(AppUpdateStage.READY, AppUpdateStage.NEED_PERMISSION, AppUpdateStage.INSTALLING)',
    );
    // 三个「已有安装包」的阶段都在枚举里，且不是 transferring 的那两个
    const packageStages = ['READY', 'NEED_PERMISSION', 'INSTALLING'];
    for (const stage of packageStages) expect(APP_UPDATE_STAGES).toContain(stage);
    expect(packageStages).not.toContain('DOWNLOADING');
  });
});
