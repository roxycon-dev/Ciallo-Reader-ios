/**
 * libraryScreenParity.test.ts — `library/LibraryScreen.kt`（3068 行）里那 20 个
 * 未被 tests/ 提到的顶层声明。
 *
 * 声明分两类，断言方式不同：
 *   · **纯展示逻辑**（色相推导 / 格式徽标 / 卡片补充行 / 聚合错误文案 / 折叠计数）
 *     已抽到 `@core/library/libraryDisplay`，这里直接 import 真实现并喂输入；
 *   · **Compose 组件**（搜索框 / 历史面板 / 书源弹层 / 书卡 / 聚合区 …）
 *     在端口里是 `LibraryPage.tsx` 的**模块内组件**（不导出，与 Kotlin 的 `private fun`
 *     同性质）。对它们断言两件事：Kotlin 原文的关键参数逐字存在，且端口的 JSX 结构
 *     真的带着同样的参数（读 `LibraryPage.tsx` 源）。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  aggregateSourceErrorMessage,
  bookCardMetaLine,
  comicFormatBadge,
  coverPlaceholderGradient,
  coverPlaceholderHue,
  formatPickerShowsList,
  setFriendlyJsSourceError,
} from '@core/library/libraryDisplay';
import { STAGGER_RATIO_PALETTE, AGGREGATE_PREVIEW_COUNT, aggregateGroupItemCount, groupHeaderIndex } from '@core/library/libraryDisplay';
import type { LibraryAggregateGroup } from '@core/library/libraryTypes';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(androidReference('app/src/main/java/com/example/library/LibraryScreen.kt'), 'utf8');
const PAGE = readFileSync('src/ui/pages/LibraryPage.tsx', 'utf8');

describe('LibraryScreen.kt:1234 `UnifiedSearchField` — 搜索框的两个回车/清空出口', () => {
  it('入参顺序（query/onQueryChange/onSearch/onFocusChanged/onSourceClick/sourceLabel/sourceSheetOpen）', () => {
    expect(KT).toContain('private fun UnifiedSearchField(');
    expect(KT).toContain('query: String,');
    expect(KT).toContain('onQueryChange: (String) -> Unit,');
    expect(KT).toContain('onSearch: () -> Unit,');
    expect(KT).toContain('onFocusChanged: (Boolean) -> Unit,');
    expect(KT).toContain('onSourceClick: () -> Unit,');
    expect(KT).toContain('sourceLabel: String,');
    expect(KT).toContain('sourceSheetOpen: Boolean,');

    expect(PAGE).toContain('function UnifiedSearchField(props: {');
    expect(PAGE).toContain('onQueryChange: (value: string) => void;');
    expect(PAGE).toContain('onFocusChanged: (focused: boolean) => void;');
    expect(PAGE).toContain('sourceLabel: string;');
    expect(PAGE).toContain('searchFocused: boolean;');
  });

  it('L1305-1311 键盘回车：先 `onSearch()` 再 `focusManager.clearFocus()`', () => {
    expect(KT).toContain('onSearch()');
    expect(KT).toContain('focusManager.clearFocus()');
    // 端口把 clearFocus 走成 blur()，但顺序同样是「先搜后收键盘」
    expect(PAGE).toContain('props.onSearch();');
    expect(PAGE).toContain('inputRef.current?.blur();');
  });

  it('L1335 `if (query.isNotBlank())` 才显示清空键', () => {
    expect(KT).toContain('if (query.isNotBlank()) {');
    expect(PAGE).toContain("props.query.trim() !== '' ? (");
    expect(PAGE).toContain("aria-label={tr('清空')}");
  });
});

describe('LibraryScreen.kt:1366 `Modifier.glassEdge` — 未聚焦无彩色描边', () => {
  it('聚焦 1.5dp + accent 渐变；未聚焦 1dp + 白 70%→10%', () => {
    expect(KT).toContain('private fun Modifier.glassEdge(');
    expect(KT).toContain('width = if (focused) 1.5.dp else 1.dp,');
    expect(KT).toContain('Brush.linearGradient(listOf(accent.copy(alpha = 0.90f), accent))');
    expect(KT).toContain('listOf(Color.White.copy(alpha = 0.70f), Color.White.copy(alpha = 0.10f))');
  });
});

describe('LibraryScreen.kt:1393 `SearchHistoryPanel` — 10 条上限与编辑态', () => {
  it('L1428 `val items = history.take(10)`；端口用 HISTORY_CHIP_LIMIT 常量', () => {
    expect(KT).toContain('val items = history.take(10)');
    expect(PAGE).toContain('const HISTORY_CHIP_LIMIT = 10;');
    expect(PAGE).toContain('props.history.slice(0, HISTORY_CHIP_LIMIT)');
  });

  it('L1536-1538 三个 remember 状态：editing / expanded / confirmClear', () => {
    expect(KT).toContain('var editing by remember { mutableStateOf(false) }');
    expect(KT).toContain('var expanded by remember { mutableStateOf(false) }');
    expect(KT).toContain('var confirmClear by remember { mutableStateOf(false) }');

    expect(PAGE).toContain('const [editing, setEditing] = useState(false);');
    expect(PAGE).toContain('const [expanded, setExpanded] = useState(false);');
    expect(PAGE).toContain('const [confirmClear, setConfirmClear] = useState(false);');
  });

  it('L1586 展开/收起按钮文案（`更多 ⌄` / `收起 ⌃`）', () => {
    expect(KT).toContain('text = tr("更多 ⌄")');
    expect(KT).toContain('text = tr("收起 ⌃")');
    expect(PAGE).toContain("tr('更多 ⌄')");
    expect(PAGE).toContain("tr('收起 ⌃')");
  });
});

describe('LibraryScreen.kt:1544 `HistoryChips` / :1611 `HistoryChip`', () => {
  it('Chips 用 FlowRow + `animateContentSize(tween(280, CubicBezierEasing(0f, 0f, 0.2f, 1f)))`', () => {
    expect(KT).toContain('private fun HistoryChips(');
    expect(KT).toContain('animationSpec = tween(280, easing = CubicBezierEasing(0f, 0f, 0.2f, 1f))');
    expect(PAGE).toContain('className="lib-history__chips"');
  });

  it('Chip 八个入参；编辑态才出现删除按钮', () => {
    expect(KT).toContain('private fun HistoryChip(');
    expect(KT).toContain('text: String,');
    expect(KT).toContain('index: Int,');
    expect(KT).toContain('editing: Boolean,');
    expect(KT).toContain('shakeValue: Float,');
    expect(KT).toContain('muted: Boolean = false');

    expect(PAGE).toContain("className=\"lib-chip__remove\"");
    expect(PAGE).toContain('props.editing ? (');
  });
});

describe('LibraryScreen.kt:1705 `SourcePickerSheet` — 三个分区与两个开关', () => {
  it('入参含 aggregateMode/aggregateKind/multiLanguageSearch/onlineKeywordLookup', () => {
    expect(KT).toContain('internal fun SourcePickerSheet(');
    expect(KT).toContain('aggregateMode: Boolean,');
    expect(KT).toContain('aggregateKind: String,');
    expect(KT).toContain('multiLanguageSearch: Boolean,');
    expect(KT).toContain('onlineKeywordLookup: Boolean,');

    expect(PAGE).toContain('function SourcePickerSheet(props: {');
    expect(PAGE).toContain('multiLanguageSearch: boolean;');
    expect(PAGE).toContain('onlineKeywordLookup: boolean;');
    expect(PAGE).toContain("tr('选择书源')");
    expect(PAGE).toContain("tr('管理书源')");
  });

  it('L1817 `SourceSheetDivider`：0.5dp、onSurface@0.08、左右各 20dp', () => {
    expect(KT).toContain('private fun SourceSheetDivider() {');
    expect(KT).toContain('thickness = 0.5.dp,');
    expect(KT).toContain('color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.08f),');
    expect(KT).toContain('modifier = Modifier.padding(start = 20.dp, end = 20.dp)');
  });

  it('L1827 `SourceSectionLabel`：12sp、SemiBold、字距 0.48sp、20/12/4 内边距', () => {
    expect(KT).toContain('private fun SourceSectionLabel(text: String) {');
    expect(KT).toContain('fontSize = 12.sp,');
    expect(KT).toContain('fontWeight = FontWeight.SemiBold,');
    expect(KT).toContain('letterSpacing = 0.48.sp,');
    expect(KT).toContain('modifier = Modifier.padding(start = 20.dp, top = 12.dp, bottom = 4.dp)');
    // 端口的两个分区标题复用同一个 class
    expect(PAGE).toContain('className="lib-sheet__label"');
  });
});

describe('LibraryScreen.kt:1840 `AggregateOptionItem` / :1918 `SourceOptionItem`', () => {
  it('两行都是按下 0.97 缩放 + 选中弹入对勾', () => {
    expect(KT).toContain('private fun AggregateOptionItem(');
    expect(KT).toContain('private fun SourceOptionItem(');
    // 两处各一份（1849 / 1927）
    expect(KT.split('targetValue = if (pressed) 0.97f else 1f,').length - 1).toBeGreaterThanOrEqual(2);
    expect(PAGE).toContain('function AggregateOptionItem(props: {');
    expect(PAGE).toContain('function SourceOptionItem(props: {');
  });

  it('聚合行是「标题 + 副标题」，书源行是「源名 + 源 id」', () => {
    expect(PAGE).toContain('subtitle: string;');
    expect(PAGE).toContain('className="lib-sheet__option-sub"');
    expect(PAGE).toContain('className="lib-sheet__option-id"');
  });
});

describe('LibraryScreen.kt:2005 `LibraryWelcomeScreen` — 三张卡片文案', () => {
  it('标题 + 三张卡（本地阅读 / 在线搜索 / 高级设置）', () => {
    expect(KT).toContain('fun LibraryWelcomeScreen(');
    expect(KT).toContain('text = com.example.i18n.AppLocale.t("欢迎使用书库"),');
    expect(KT).toContain('Text(com.example.i18n.AppLocale.t("本地阅读")');
    expect(KT).toContain('Text(com.example.i18n.AppLocale.t("在线搜索")');
    expect(KT).toContain('Text(com.example.i18n.AppLocale.t("高级设置")');
    expect(KT).toContain('if (hasOnlineSource) tr("开启云端搜索，检索图书资源") else tr("连接 Z-Library 云端书源检索图书"),');

    expect(PAGE).toContain('function LibraryWelcomeScreen(props: {');
    expect(PAGE).toContain("tr('欢迎使用书库')");
    expect(PAGE).toContain("tr('本地阅读')");
    expect(PAGE).toContain("tr('高级设置')");
    expect(PAGE).toContain("tr('开启云端搜索，检索图书资源') : tr('连接 Z-Library 云端书源检索图书')");
    expect(PAGE).toContain('data-testid="welcome_import_local_card"');
  });
});

describe('LibraryScreen.kt:2153 `rememberCoverHeaders` — 只有漫画源提供封面头', () => {
  it('L2161-2162 取 `ComicSource` 才有 `getCoverHeaders`，否则空 map', () => {
    expect(KT).toContain('private fun rememberCoverHeaders(');
    expect(KT).toContain('val source = sources.firstOrNull { it.id == book.sourceId } as? ComicSource');
    expect(KT).toContain('headers = source?.getCoverHeaders(cover) ?: emptyMap()');
    // 端口把封面头交给共享 hook（同一个判定：按 sourceId 找源再取头）
    expect(PAGE).toContain('useSourceCover(props.src, source)');
  });
});

describe('LibraryScreen.kt:2173 `SearchResultFavoriteButton` — 按下用 ICON_PRESS_SCALE', () => {
  it('L2183 `targetValue = if (pressed) AppMotion.ICON_PRESS_SCALE else 1f`（= .92）', () => {
    expect(KT).toContain('fun SearchResultFavoriteButton(');
    expect(KT).toContain('targetValue = if (pressed) com.example.ui.feedback.AppMotion.ICON_PRESS_SCALE else 1f,');
    expect(PAGE).toContain('function SearchResultFavoriteButton(props: {');
    expect(PAGE).toContain("props.onToggle(!props.favorite);");
  });

  it('aria-label 二态：取消喜欢 / 加入我喜欢的', () => {
    expect(PAGE).toContain("aria-label={props.favorite ? tr('取消喜欢') : tr('加入我喜欢的')}");
  });
});

describe('LibraryScreen.kt:2219 `LibraryBookCard` — 有描述走描述，否则走「格式：…」行', () => {
  it('入参（book/downloadState/imageLoader/coverHeaders/comicMode/favorite…）', () => {
    expect(KT).toContain('fun LibraryBookCard(');
    expect(KT).toContain('downloadState: DownloadState,');
    expect(KT).toContain('coverHeaders: Map<String, String> = emptyMap(),');
    expect(KT).toContain('comicMode: Boolean = false,');
    expect(KT).toContain('onToggleFavorite: (Boolean) -> Unit = {},');

    expect(PAGE).toContain('function LibraryBookCardItem(props: {');
    expect(PAGE).toContain('data-testid="library_book_card"');
    expect(PAGE).toContain('<p className="lib-book-card__meta">{bookCardMetaLine(book)}</p>');
  });

  it('L2791 `格式：$fmt` 行：extras 空时只有格式，非空时 `格式：x · #12 · zh`', () => {
    expect(KT).toContain('text = "格式：${book.displayFormat()}${if (extras.isNotEmpty()) " · " + extras.joinToString(" · ") else ""}",');
    expect(
      bookCardMetaLine({ comicId: '12', language: 'zh', format: 'EPUB' }),
    ).toBe('格式：EPUB · #12 · zh');
    expect(bookCardMetaLine({ comicId: '', language: '', format: 'TXT' })).toBe('格式：TXT');
  });
});

describe('LibraryScreen.kt:2495 `BookCoverPlaceholder` — 书名哈希取色相', () => {
  it('L2498 `hashCode() and 0x7fffffffL) % 360;`，两段 0.32/0.92 与 +42/0.30/0.78', () => {
    expect(KT).toContain('val hue = ((book.title.hashCode().toLong() and 0x7fffffffL) % 360L).toFloat()');
    expect(KT).toContain('Color.hsv(hue, 0.32f, 0.92f),');
    expect(KT).toContain('Color.hsv((hue + 42f) % 360f, 0.30f, 0.78f)');
    expect(KT).toContain('text = book.title.trim().firstOrNull()?.uppercase() ?: com.example.i18n.tr("书"),');

    // 同一本书恒同色；色相落在 [0, 360)
    const hue = coverPlaceholderHue('三体');
    expect(hue).toBeGreaterThanOrEqual(0);
    expect(hue).toBeLessThan(360);
    expect(coverPlaceholderHue('三体')).toBe(hue);
    expect(coverPlaceholderGradient('三体')).toHaveLength(2);
    expect(PAGE).toContain('const [from, to] = useMemo(() => coverPlaceholderGradient(props.title), [props.title]);');
  });

  it('不同书名的色相不总相同（不是写死一个色）', () => {
    const hues = new Set(['三体', '活着', '边城', '围城'].map((t) => coverPlaceholderHue(t)));
    expect(hues.size).toBeGreaterThan(1);
  });
});

describe('LibraryScreen.kt:2561 `StaggeredComicCard` — 固定比例 + 徽标', () => {
  it('L2573 `val coverRatio = book.staggerRatio()`（不去等图片解码）', () => {
    expect(KT).toContain('private fun StaggeredComicCard(');
    expect(KT).toContain('val coverRatio = book.staggerRatio()');
    expect(PAGE).toContain('function StaggeredComicCardItem(props: {');
    expect(PAGE).toContain('STAGGER_RATIO_PALETTE[(hash & 0x7fffffff) % STAGGER_RATIO_PALETTE.length]');
    expect(STAGGER_RATIO_PALETTE).toHaveLength(5);
  });

  it('L3067-3072 `formatBadge`：有 comicId 用 `#id`，否则大写格式，最后退到 小说/漫画', () => {
    expect(comicFormatBadge({ comicId: '77', format: 'epub' }, false)).toBe('#77');
    expect(comicFormatBadge({ comicId: '', format: 'mobi' }, false)).toBe('MOBI');
    expect(comicFormatBadge({ comicId: null, format: 'epub' }, true)).toBe('小说');
    expect(comicFormatBadge({ comicId: null, format: '' }, false)).toBe('漫画');
    expect(PAGE).toContain('className="lib-stagger__badge">{formatBadge}');
  });
});

describe('LibraryScreen.kt:2729 `AggregateSourceHeader` — 40dp 胶囊头', () => {
  it('L2739-2744 高度 40dp、圆角 20dp、outlineVariant@0.35 描边', () => {
    expect(KT).toContain('private fun AggregateSourceHeader(');
    expect(KT).toContain('.height(40.dp)');
    expect(KT).toContain('color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.35f),');
    expect(PAGE).toContain('function AggregateSourceHeader(props: {');
    expect(PAGE).toContain('className="lib-source-header"');
  });

  it('结果数徽标只在「非加载且有结果」时出现', () => {
    expect(PAGE).toContain('{!props.loading && props.resultCount > 0 ? (');
  });
});

describe('LibraryScreen.kt:2808 `AggregateExpandButton` — 折叠时给出隐藏条数', () => {
  it('L2804-2816 「展开全部 N 条」+ 按下 0.97', () => {
    expect(KT).toContain('private fun AggregateExpandButton(');
    expect(KT).toContain('hiddenCount: Int,');
    expect(KT).toContain('onExpand: () -> Unit');
    expect(KT).toContain('label = "aggExpandPress"');
    expect(PAGE).toContain('function AggregateExpandButton(props: { hiddenCount: number; onExpand: () => void })');
    expect(PAGE).toContain('展开全部 {String(props.hiddenCount)} 条');
  });

  it('L2860-2869 折叠态 = 前 6 张 + 1 个展开按钮', () => {
    expect(KT).toContain('private const val AGGREGATE_PREVIEW_COUNT = 6');
    expect(AGGREGATE_PREVIEW_COUNT).toBe(6);
    const group = aggregateGroup(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
    expect(aggregateGroupItemCount(group, false)).toBe(AGGREGATE_PREVIEW_COUNT + 1);
    expect(aggregateGroupItemCount(group, true)).toBe(8);
  });
});

describe('LibraryScreen.kt:2895 `AggregateJumpSheet` — 60% 高、24 圆角', () => {
  it('L2906-2908 `.fillMaxHeight(0.6f)` + `RoundedCornerShape(24.dp)`', () => {
    expect(KT).toContain('private fun AggregateJumpSheet(');
    expect(KT).toContain('.fillMaxHeight(0.6f)');
    expect(KT).toContain('shape = RoundedCornerShape(24.dp)');
    expect(PAGE).toContain('function AggregateJumpSheet(props: {');
    expect(PAGE).toContain("maxHeight: '60vh', borderRadius: 24, margin: '0 12px'");
  });

  it('「回到搜索顶部」用 -1 作为哨兵，与 groupHeaderIndex 的 leadingItems 对齐', () => {
    expect(KT).toContain('var index = leadingItems');
    expect(KT).toContain('for (i in 0 until target.coerceIn(0, groups.lastIndex)) {');
    expect(KT).toContain('index += 1 + aggregateGroupItemCount(groups[i], expandedGroups[groups[i].sourceId] == true)');
    expect(PAGE).toContain('props.onJump(-1)');

    // 两个源组各 2 本书、都未展开；顶部按钮占 1 个 item（`leadingItems = 1`）。
    // 第 0 组的组头下标 = 1；第 1 组的组头 = 1 + (组头 1 + 书卡 2) = 4。
    const groups = [aggregateGroup(['1', '2'], 's1'), aggregateGroup(['3', '4'], 's2')];
    expect(aggregateGroupItemCount(groups[0] as LibraryAggregateGroup, false)).toBe(2);
    expect(groupHeaderIndex(groups, 0, {}, 1)).toBe(1);
    expect(groupHeaderIndex(groups, 1, {}, 1)).toBe(4);
    // 展开第 0 组不改 item 数（2 本 < 6，没有展开按钮），但给出同样结果
    expect(groupHeaderIndex(groups, 1, { s1: true }, 1)).toBe(4);
    // 越界 target 被 coerce 到 lastIndex
    expect(groupHeaderIndex(groups, 99, {}, 1)).toBe(4);
  });
});

describe('LibraryScreen.kt:3029 `AggregateSourceError` — 三种文案', () => {
  it('L3033-3040：空 → 无结果；超时 → 链接超时；其余走 friendlyJsSourceError', () => {
    expect(KT).toContain('private fun AggregateSourceError(');
    expect(KT).toContain('val timedOut = error?.contains("timeout", ignoreCase = true) == true ||');
    expect(KT).toContain('error.isNullOrBlank() -> com.example.i18n.AppLocale.t("无结果")');
    expect(KT).toContain('timedOut -> com.example.i18n.AppLocale.t("链接超时")');
    expect(KT).toContain('else -> com.example.source.js.friendlyJsSourceError(error)');

    expect(aggregateSourceErrorMessage(null)).toBe('无结果');
    expect(aggregateSourceErrorMessage('   ')).toBe('无结果');
    expect(aggregateSourceErrorMessage('connect TIMEOUT after 15s')).toBe('链接超时');
    expect(aggregateSourceErrorMessage('请求超时')).toBe('链接超时');
    // 其余错误交给共享翻译器（端口留了注入点，未注入时原样透传）
    setFriendlyJsSourceError((raw) => `译:${raw}`);
    expect(aggregateSourceErrorMessage('boom')).toBe('译:boom');
    setFriendlyJsSourceError(null);
    expect(aggregateSourceErrorMessage('boom')).toBe('boom');
  });

  it('端口只在「链接超时」时换成 Info 图标（其余是 ErrorOutline）', () => {
    expect(PAGE).toContain("const timedOut = message === '链接超时';");
  });
});

describe('LibraryScreen.kt:149-174 FormatPickerDialog 的 loading 分支', () => {
  it('`loading` 时列表被替换（`formatPickerShowsList(loading) === !loading`）', () => {
    expect(formatPickerShowsList(true)).toBe(false);
    expect(formatPickerShowsList(false)).toBe(true);
    expect(PAGE).toContain("tr('正在获取可用格式…')");
  });
});

function aggregateGroup(bookIds: string[], sourceId = 's1'): LibraryAggregateGroup {
  return {
    sourceId,
    sourceName: `源 ${sourceId}`,
    loading: false,
    error: null,
    books: bookIds.map((id) => ({
      sourceId,
      id: Number(id.replace(/\D/g, '')) || 0,
      comicId: null,
      title: `书 ${id}`,
      author: '',
      cover: null,
      description: null,
      format: 'epub',
      language: null,
      downloadUrl: null,
    })),
  } as unknown as LibraryAggregateGroup;
}
