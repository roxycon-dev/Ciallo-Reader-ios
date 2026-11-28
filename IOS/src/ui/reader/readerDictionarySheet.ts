/**
 * `ui/reader/ReaderDictionarySheet.kt`（228 行）的纯逻辑部分。
 *
 * Kotlin → TS 映射
 * ────────────────
 *   L51      `private enum class DictionaryPane { Lookup, Select, Manage }` → `DICTIONARY_PANES` + `DictionaryPane`
 *   L97      `delay(180)`                                                   → `DICTIONARY_LOOKUP_DEBOUNCE_MS`
 *   L112     `heightIn(max = 620.dp)` + `padding(start 20, end 20, bottom 14)` → `DICTIONARY_SHEET_MAX_HEIGHT`
 *   L117-121 `tr(when (pane) { … })`                                        → `dictionaryPaneTitle`
 *   L143     `query = it.take(120)`                                         → `DICTIONARY_QUERY_LIMIT`
 *   L160-165 无词典 / 空查询 / 加载中 / 无结果 四路状态                      → `dictionaryResultsState`
 *   L178-182 有道查词 URL                                                   → `YOUDao_SEARCH_URL`
 *   L194     `selectedText.text.substring(start, end).trim().take(120)`      → `queryFromSelection`
 *   L200-205 管理页说明与按钮文案                                             → 常量
 *
 * `isBlank()` / `trim()` 用的是 **Kotlin 的空白集**，不是 JS 的
 * ──────────────────────────────────────────────────
 * Kotlin 的 `String.isBlank()` / `trim()` 都按 `Char.isWhitespace()`
 * （= Java `Character.isWhitespace(c) || Character.isSpaceChar(c)`）判空白，
 * 与 JS 的 `trim()` / `/\s/` 有两个方向相反的差：
 *   · `\uFEFF`（BOM）：JS 当空白、Kotlin 不当 → `'\\uFEFF'.isBlank()` 是 **false**；
 *   · `\u001C`-`\u001F`：Kotlin 当空白、JS 不当。
 * 所以本文件统一走 `@ui/reader/readerSelection` 的 `isBlankLikeKotlin` /
 * `trimLikeKotlin`（同一张码点表，见那边的注释）。用 JS `trim()` 会在
 * 「只含一个 BOM 的查词串」上把 Kotlin 会去查的词判成空、把按钮/结果区判成 idle。
 */
import type { DictionaryResult, OfflineDictionary } from '@core/data/readerDictionaryStore';
import { isBlankLikeKotlin, trimLikeKotlin } from './readerSelection';

/** L51 `enum class DictionaryPane { Lookup, Select, Manage }`。 */
export const DICTIONARY_PANES = {
  Lookup: 'Lookup',
  Select: 'Select',
  Manage: 'Manage',
} as const;
export type DictionaryPane = (typeof DICTIONARY_PANES)[keyof typeof DICTIONARY_PANES];

/** L97 `delay(180)`。 */
export const DICTIONARY_LOOKUP_DEBOUNCE_MS = 180;
/** L143 / L194 `take(120)`。 */
export const DICTIONARY_QUERY_LIMIT = 120;
/** L63 `passage.take(1200)`。 */
export const DICTIONARY_SELECTION_LIMIT = 1200;
/** L112 `heightIn(max = 620.dp)`。 */
export const DICTIONARY_SHEET_MAX_HEIGHT = 620;
/** L112 `padding(start = 20.dp, end = 20.dp, bottom = 14.dp)`。 */
export const DICTIONARY_SHEET_PADDING = { start: 20, end: 20, bottom: 14 } as const;
/** L178-179 `dict.youdao.com/search?q=`。 */
export const YOUDao_SEARCH_URL = 'https://dict.youdao.com/search?q=';

/** L117-121 `tr(when (pane) { … })`。 */
export function dictionaryPaneTitle(pane: DictionaryPane): string {
  if (pane === DICTIONARY_PANES.Manage) return '离线词典';
  if (pane === DICTIONARY_PANES.Select) return '从正文选词';
  return '词典查词';
}

/** L144 `label = { Text(tr("输入单词或短语")) }`。 */
export function dictionaryPlaceholder(): string {
  return '输入单词或短语';
}

/** L158-175 的显示分支（顺序即优先级）。 */
export type DictionaryResultsState = 'busy' | 'empty' | 'idle' | 'loading' | 'missing' | 'results';

/**
 * L158-175 `when { busy -> Unit; dictionaries.none { it.enabled } -> …; query.isBlank() -> Unit;
 * loading -> …; results?.isEmpty() == true -> …; else -> results.forEach { … } }`。
 *
 * `busy` 与 `idle` 都不画任何东西 —— 但 `busy` 时**连「导入词典」的提示都不显示**，
 * 与 `query.isBlank()` 时的差异就在这里。
 */
export function dictionaryResultsState(input: {
  readonly busy: boolean;
  readonly dictionaries: readonly OfflineDictionary[];
  readonly query: string;
  readonly loading: boolean;
  readonly results: readonly DictionaryResult[] | null;
}): DictionaryResultsState {
  if (input.busy) return 'busy';
  if (input.dictionaries.every((item) => !item.enabled)) return 'empty';
  // L162 `query.isBlank() -> Unit`：Kotlin 的空白集，不是 `query.trim() === ''`
  // （只含一个 BOM 的查询在 Android 上会继续往下走到 loading / results）。
  if (isBlankLikeKotlin(input.query)) return 'idle';
  if (input.loading) return 'loading';
  if (input.results !== null && input.results.length === 0) return 'missing';
  return 'results';
}

/**
 * L194 `selectedText.text.substring(start, end).trim().take(120)`。
 *
 * 两个顺序敏感的细节：**先 substring、再 trim、最后 take(120)**。
 *   · 先 trim 后 substring 会让偏移落在裁剪后的串上（Kotlin 不是这个次序）；
 *   · `trim()` 是 Kotlin 语义（`Char.isWhitespace()`），`String.take(n)` 按 UTF-16
 *     码元截断 —— 所以 `slice(0, 120)` 而不是按码点切。
 */
export function queryFromSelection(text: string, start: number, end: number): string {
  const from = Math.min(Math.max(start, 0), text.length);
  const to = Math.min(Math.max(end, from), text.length);
  return trimLikeKotlin(text.slice(from, to)).slice(0, DICTIONARY_QUERY_LIMIT);
}

/*
 * L95 `if (query.isBlank() || dictionaries.none { it.enabled } || busy) return@LaunchedEffect`
 * 与 L176 `if (query.isNotBlank())` 的判据口径（本模块不导出实现）。
 *
 * 实现统一落在 `@ui/reader/readerSelection` 的 `isBlankLikeKotlin` / `trimLikeKotlin`
 * （同一张 Kotlin 码点表），本模块自己也是从那里 import 来用：`dictionaryResultsState`
 * 的 `query.isBlank()` 与 `queryFromSelection` 的 `trim()` 都是它们。
 *
 * 面板壳（`ReaderDictionarySheet.tsx`）也已全部改接过去，正文里不再有裸 JS `trim()`：
 * 防抖 `eligible`（effect 内与派生各一次）、「用有道在线查词」的可见性与其 URL 的 q、
 * 「从正文选词」的 disabled 规则、`initialQuery` 的初值归一化，都走这两个 helper。因此
 * 它对 `\uFEFF`（JS 当空白、Kotlin 不当）与 `\u001C-\u001F`（Kotlin 当空白、JS 不当）
 * 与 Kotlin 同向 —— 见文件头。这条口径由 `tests/unit/readerDictionaryQuerySemantics.test.ts`
 * 钉死：一条读 Kotlin 原文断言 `isBlank()` / `isNotBlank()` 的字面量锚点
 * （L95 / L151 / L162 / L176）加 BOM 与 `\u001C-\u001F` 的正反例，一条对壳文件
 * **去注释后的源码** grep 判「一个裸 `.trim(` 都不剩」—— 壳里只要有一处退回 JS
 * `trim()`，两条用例就会一起变红。
 */

/** L197 `enabled = !selectedText.selection.collapsed`。 */
export function selectionQueryEnabled(start: number, end: number): boolean {
  return end > start;
}

/** L160 `tr("导入 StarDict、MDX 或 MOBI 词典后即可离线查看释义。")`。 */
export const DICTIONARY_EMPTY_HINT = '导入 StarDict、MDX 或 MOBI 词典后即可离线查看释义。';
/** L164 `tr("离线词典未找到这个词")`。 */
export const DICTIONARY_MISSING_HINT = '离线词典未找到这个词';
/** L177 `tr("用有道在线查词")`。 */
export const DICTIONARY_ONLINE_QUERY = '用有道在线查词';
/** L200-201 / L203 `tr(...)` 的三条管理页文案。 */
export const DICTIONARY_MANAGE_HINT = '可选择 MDX、MOBI、ZIP，或同时选择同名的 StarDict .ifo、.idx 和 .dict 文件。';
export const DICTIONARY_IMPORT_LABEL = '导入词典';
export const DICTIONARY_IMPORT_FAILURE = '无法导入词典，请检查文件是否齐全或格式是否受支持';
/** L213 `tr(if (dictionary.enabled) "已启用" else "已停用")`。 */
export function dictionaryEnableLabel(enabled: boolean): string {
  return enabled ? '已启用' : '已停用';
}
/** L187 `tr("长按文字，拖动选区手柄选择单词或短语。")`。 */
export const DICTIONARY_SELECT_HINT = '长按文字，拖动选区手柄选择单词或短语。';
/** L191 `tr("查询选中文字")`。 */
export const DICTIONARY_SELECT_QUERY = '查询选中文字';
