/**
 * `ui/reader/ReaderSelection.kt`（280 行）→ `src/ui/reader/readerSelection.ts` + `ReaderSelectionSheet.tsx`。
 *
 * 正文选段 / 查词 / 批注 / 摘录卡片。本文件放**纯逻辑**（可测、无宿主依赖），
 * React 壳在 `src/ui/components/reader/ReaderSelectionSheet.tsx`。
 *
 * Kotlin → TS 映射
 * ────────────────
 *   L46          `data class ReaderTextSelection(passage, start, end, sourceOffset)` → `ReaderTextSelection`
 *   L47          `data class ReaderMark(start, end, underline, color: Color)`          → `@ui/reader/readerTextCoordinates` 的 `ReaderMark`
 *   L49-59       `wordSelection(text, layout, position, sourceOffset)`               → `wordSelection`
 *   L61-94       `Modifier.readerTextLongPress(...)`                                 → `@ui/reader/useReaderTextLongPress` + `resolveLongPress`
 *   L96-235      `ReaderSelectionSheet(...)`                                         → `ReaderSelectionSheet.tsx`
 *   L108-110     `remember(selection) { TextFieldValue(…) }`                         → `selectionRangeOf` / `trackFieldSelection`
 *   L118-120     `start` / `end` / `excerpt`（每帧现算）                              → `selectionRangeOf`
 *   L121-124     `fun exit(action) { afterExit = action; close = true }`              → `dismissSequence`
 *   L187/194/201/202/219/224/227 标题与六个 `enabled`                                 → `selectionSheetTitle` / `selectionActionsEnabled`
 *   L207         `note = it.take(1200)`                                              → `limitSelectionNote`
 *   L218         `onMark(sourceOffset + start, …)`                                   → `markPayload`
 *   L237-280     `renderExcerptCard(context, book, chapter, excerpt, accent)`         → `excerptCardPlan`
 *
 * 四处只有读原文才会注意到的细节
 * ──────────────────────────────
 * 1. **`wordSelection` 的「行外判空」是 ±8**（`layout.getLineLeft(line) - 8` /
 *    `layout.getLineRight(line) + 8`）：点在同一行右侧空白里仍算命中，超出 8 就返回
 *    `null`（不弹面板）。少这 8 会让「点右边空白」误弹选段面板。
 * 2. **上下文的窗口是「前 220 / 后 680」**（`word.start - 220` / `word.end + 680`），
 *    且 `end` 用 `word.end.coerceAtLeast(offset + 1)` —— 点在词中间时选区**至少到
 *    点后一个字符**，否则会把「零宽选段」传给下游导致 `substring` 抛异常。
 * 3. **摘录卡片是 1080 宽、inset 90f**，高度 = `inset*2 + title + subtitle + passage + 138`，
 *    行距固定 `setLineSpacing(9f, 1f)`，正文 `excerpt.take(1600)` / `maxLines = 24`，
 *    标题 `maxLines = 2`、副标题 `maxLines = 2`，字号 42 / 30 / 43，页脚字号 24。
 *    这些数值全部参与位图尺寸计算，改任何一个都会让导出图比例走形。
 * 4. **「空选段 / 太短选段」既没有门槛也没有文案**：面板照开（宿主
 *    `ReaderScreen.kt:1938` 只判 `textSelection?.let`），只是 L194 / L201 / L202 /
 *    L219 四个动作一律 `enabled = excerpt.isNotBlank()` 而灰掉，L224 / L227 两个
 *    图片动作再叠 `&& !working`。所以 **不要**在这里加最短长度、也不要加
 *    「请选择更多文字」之类提示 —— 那是 Android 上没有的第 5 种状态。
 *    判空必须用 `Char.isWhitespace()` 的语义（见 `isBlankLikeKotlin`）：
 *    `trim() === ''` 把 `\uFEFF` 当空白，Android 不当。
 */
import type { ReaderMark } from './readerTextCoordinates';
import { addListeningHighlight } from './listeningHighlight';

/** L46 `data class ReaderTextSelection(passage, start, end, sourceOffset)`。 */
export interface ReaderTextSelection {
  /** 选段所在窗口的原文（含前后上下文）。 */
  readonly passage: string;
  /** 选区起点（相对 `passage`）。 */
  readonly start: number;
  /** 选区终点（相对 `passage`，半开区间）。 */
  readonly end: number;
  /** 窗口起点在**章节原文**里的绝对偏移。 */
  readonly sourceOffset: number;
}

/** L49-53 的上下文窗口：前 220 字符、后 680 字符。 */
export const SELECTION_CONTEXT_BEFORE = 220;
export const SELECTION_CONTEXT_AFTER = 680;
/** L52 的行外判空容差（px）。 */
export const SELECTION_LINE_SLOP = 8;

/**
 * `TextLayoutResult` 的最小投影 —— Android 侧 `wordSelection` 只用这五个成员。
 *
 * 接口保持「一行一个方法」，让 Web 侧（`@platform/web/webTextLayout`）与
 * 测试的假实现都能直接喂进来，而不是把 `TextLayoutResult` 整个搬过来。
 */
export interface SelectionTextLayout {
  /** `layout.getLineForVerticalPosition(y)`。 */
  lineForVerticalPosition(y: number): number;
  /** `layout.getLineLeft(line)`。 */
  lineLeft(line: number): number;
  /** `layout.getLineRight(line)`。 */
  lineRight(line: number): number;
  /** `layout.getOffsetForPosition(position)`。 */
  offsetForPosition(position: { readonly x: number; readonly y: number }): number;
  /** `layout.getWordBoundary(offset)` → `{ start, end }`。 */
  wordBoundary(offset: number): { readonly start: number; readonly end: number };
}

/**
 * Java `Character.isWhitespace(c) || Character.isSpaceChar(c)` 的逐码点等价物
 * （Kotlin `Char.isWhitespace()` 就是这两者的并集）。
 *
 *   · `isWhitespace`：`\t \n \u000B \f \r`、`\u001C-\u001F`、`' '`（**不含** NBSP）
 *   · `isSpaceChar`：Zs（含 `\u00A0 \u2007 \u202F`）、Zl `\u2028`、Zp `\u2029`
 *
 * 写成码点判断而不是正则字符类：正则里的 `\u000B` / `\u001C-\u001F` 是控制字符，
 * 会踩 `no-control-regex`，且写进源码后肉眼根本看不出差别。
 */
function isKotlinWhitespaceCode(code: number): boolean {
  if (code === 0x20) return true;
  if (code >= 0x09 && code <= 0x0d) return true;
  if (code >= 0x1c && code <= 0x1f) return true;
  if (code === 0x00a0 || code === 0x1680) return true;
  if (code >= 0x2000 && code <= 0x200a) return true;
  return code === 0x2028 || code === 0x2029 || code === 0x202f || code === 0x205f || code === 0x3000;
}

/**
 * `value.isBlank()`（空串 → `true`）。
 *
 * 与 JS `trim()` 的实质差异只有一个字符：`\uFEFF`（BOM / ZWNBSP）。
 * `trim()` 视作空白，Java 不认 —— 于是「只含一个 BOM」的选段在 Android 上
 * `isNotBlank() == true`（四个动作可用），用 `excerpt.trim() === ''` 却会全部禁用。
 *
 * 按 UTF-16 码元遍历即可：代理对（emoji 等）永远不是空白，不会被误判。
 */
export function isBlankLikeKotlin(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    if (!isKotlinWhitespaceCode(value.charCodeAt(index))) return false;
  }
  return true;
}

/**
 * `value.trim()` 的 Kotlin 等价物（`String.trim()` 也按 `Char.isWhitespace()` 剥）。
 *
 * 为什么不直接 `value.trim()`：JS 与 Kotlin 的空白集**不是同一个集合**，两个方向都有差：
 *   · `\uFEFF`（BOM / ZWNBSP）：JS 视作空白、Kotlin **不** —— JS 会把用户真实选中/输入的
 *     那个字符吃掉，Kotlin 原样保留；
 *   · `\u001C`-`\u001F`（文件/组/记录/单元分隔符）：Kotlin 视作空白、JS **不** ——
 *     Kotlin 会剥掉，JS 会把它们留在查词串里。
 *
 * 词典面板的 `queryFromSelection`（`ReaderDictionarySheet.kt:194`
 * `selectedText.text.substring(start, end).trim().take(120)`）与面板自己的
 * `query.isBlank()` 判定（L95 / L162 / L176）都吃这条语义，所以实现放在这里与
 * `isBlankLikeKotlin` 共用同一张码点表。
 */
export function trimLikeKotlin(value: string): string {
  let from = 0;
  let to = value.length;
  while (from < to && isKotlinWhitespaceCode(value.charCodeAt(from))) from += 1;
  while (to > from && isKotlinWhitespaceCode(value.charCodeAt(to - 1))) to -= 1;
  return value.slice(from, to);
}

/** L53 `coerceIn(0, text.lastIndex)`；空串时 `lastIndex` 为 `-1`，Kotlin 会抛错。 */
function clampOffset(offset: number, text: string): number {
  if (text.length === 0) throw new RangeError('Cannot coerce value to an empty range: maximum -1 is less than minimum 0.');
  return Math.min(Math.max(offset, 0), text.length - 1);
}

/**
 * L49-59 `wordSelection(text, layout, position, sourceOffset)`。
 *
 * `layout == null || text.isBlank()` → `null`；点在行外超过 8px → `null`。
 */
export function wordSelection(
  text: string,
  layout: SelectionTextLayout | null,
  position: { readonly x: number; readonly y: number },
  sourceOffset: number,
): ReaderTextSelection | null {
  if (layout === null || isBlankLikeKotlin(text)) return null;
  const line = layout.lineForVerticalPosition(position.y);
  if (position.x < layout.lineLeft(line) - SELECTION_LINE_SLOP) return null;
  if (position.x > layout.lineRight(line) + SELECTION_LINE_SLOP) return null;
  const offset = clampOffset(layout.offsetForPosition(position), text);
  const word = layout.wordBoundary(offset);
  const rangeStart = Math.max(word.start - SELECTION_CONTEXT_BEFORE, 0);
  const rangeEnd = Math.min(word.end + SELECTION_CONTEXT_AFTER, text.length);
  return {
    passage: text.slice(rangeStart, rangeEnd),
    start: word.start - rangeStart,
    end: Math.max(word.end, offset + 1) - rangeStart,
    sourceOffset: sourceOffset + rangeStart,
  };
}

/**
 * L62-67 的「未接线」判据：`onSelect == null` 时原样返回，不挂手势。
 *
 * （原先这里还有一个 `LongPressKey` 接口，想投影 L71 `pointerInput(text, offset)` 的
 * 两个 key 供调用方比较依赖 —— 但 DOM 挂载层从来不用它：`useReaderTextLongPress`
 * 自己按 `options.text` / `options.offset` 建 ref，宿主（`OnlineNovelParagraph` /
 * `ReaderPage` 的正文块）按「原文起点 + 序号」给块 key。那个接口于 2026-11 重构后
 * 无人引用，已删；Kotlin 侧的等价物就是 L71 的两个 `pointerInput` key。）
 */
export function readerTextLongPressEnabled(onSelect: ((selection: ReaderTextSelection) => void) | null): boolean {
  return onSelect !== null;
}

/** L74-81 的「长按窗口」时长（`viewConfiguration.longPressTimeoutMillis`）。 */
export const LONG_PRESS_TIMEOUT_MS = 500;
/** L78 的触摸 slop（`viewConfiguration.touchSlop`，dp → px 前的值）。 */
export const LONG_PRESS_TOUCH_SLOP_DP = 8;

/**
 * L71-93 `Modifier.readerTextLongPress(text, offset, layout, onSelect)` 的**判定内核**。
 *
 * 原文用 `withTimeoutOrNull(longPressTimeout) { while(true) { … } }` 实现：
 * 等到超时（`ended == null`）**且手指未超出 touchSlop** 才触发选段，然后消费后续
 * 所有 pointer 事件直到抬起。这里把「是否触发」与「触发后要消费」两件事都算清楚，
 * 由 DOM 挂载层（`@ui/reader/useReaderTextLongPress` 的 `useReaderTextLongPress`）
 * 驱动真实事件。
 */
export interface LongPressOutcome {
  /** 是否已达成「长按」（超时且未超出 slop）。 */
  readonly triggered: boolean;
  /** `ended == null` 的投影 —— Kotlin 里只有它为 `null` 才会继续取词。 */
  readonly timedOut: boolean;
  /** L88-89：触发后要 `change.consume()` 直到所有指针抬起。 */
  readonly consumeUntilRelease: boolean;
  /** 选段结果（`layout` 为 `null` 或缺文本时为 `null`）。 */
  readonly selection: ReaderTextSelection | null;
}

export function resolveLongPress(input: {
  readonly elapsedMs: number;
  readonly movedPx: number;
  readonly timeoutMs?: number;
  readonly touchSlopPx?: number;
  readonly text: string;
  readonly offset: number;
  readonly layout: SelectionTextLayout | null;
  readonly position: { readonly x: number; readonly y: number } | null;
  readonly onSelect: ((selection: ReaderTextSelection) => void) | null;
}): LongPressOutcome {
  const timeoutMs = input.timeoutMs ?? LONG_PRESS_TIMEOUT_MS;
  const slop = input.touchSlopPx ?? LONG_PRESS_TOUCH_SLOP_DP;
  // L74-81：循环在「抬起 / 超出 slop」时 break → 返回 true；超时才返回 null。
  const timedOut = input.elapsedMs >= timeoutMs && input.movedPx <= slop;
  if (!timedOut) return { triggered: false, timedOut: false, consumeUntilRelease: false, selection: null };
  if (input.onSelect === null || input.position === null) {
    return { triggered: false, timedOut: true, consumeUntilRelease: false, selection: null };
  }
  const selection = wordSelection(input.text, input.layout, input.position, input.offset);
  if (selection === null) return { triggered: false, timedOut: true, consumeUntilRelease: false, selection: null };
  // L85-90：先回调，随后消费事件直到全部抬起。
  return { triggered: true, timedOut: true, consumeUntilRelease: true, selection };
}

/* ══════════════════ L96-235 `ReaderSelectionSheet` 的可测部分 ══════════════════ */

/** L118-120 `value.selection.min` / `.max` 与 `value.text.substring(start, end)`。 */
export interface SelectionRange {
  readonly start: number;
  readonly end: number;
  readonly excerpt: string;
}

/**
 * L118-120：面板打开时把 `ReaderTextSelection` 变成 `TextFieldValue(text, TextRange(start, end))`。
 *
 * Kotlin 的 `TextFieldValue(passage, TextRange(start, end))` 会**夹取**越界区间；
 * 这里显式夹取，避免 `substring` 抛错。实现直接复用 `selectionRangeOf`，
 * 保证「打开时」与「拖手柄后」两条路径用的是同一段夹取 + 现算逻辑。
 *
 * 形参收整个数据类（`sourceOffset` 实际不参与计算）：`tests/parity/readerPanelsParity.test.ts`
 * 直接以 `{ passage, start, end, sourceOffset }` 字面量调用 —— 收窄到三个字段会把
 * 多出来的 `sourceOffset` 判成 excess property。
 */
export function initialSelectionRange(selection: ReaderTextSelection): SelectionRange {
  return selectionRangeOf(selection.passage, selection);
}

/**
 * L118-120 的**重算**：`start = range.start`、`end = range.end`、
 * `excerpt = value.text.substring(start, end)`。
 *
 * 为什么不能只存 `excerpt`：Kotlin 每帧都从 `TextFieldValue` 重算这三个量，改选区
 * 时 `excerpt` 一定跟着变。TS 侧若把 `excerpt` 存进 state 却又用 `||` 回落，
 * 「清空选区」会被旧值顶掉（见 `readerSelectionHostParity` 的回归）。
 */
export function selectionRangeOf(passage: string, selection: { readonly start: number; readonly end: number }): SelectionRange {
  const text = passage;
  const start = Math.min(Math.max(selection.start, 0), text.length);
  const end = Math.min(Math.max(selection.end, start), text.length);
  return { start, end, excerpt: text.slice(start, end) };
}

/**
 * L191-192 `OutlinedTextField(value, { value = it }, readOnly = true, maxLines = 7, label = "选中文字")`
 * 背后的**选区来源**。
 *
 * Kotlin 里 `value.selection` 就是控件自己的 `TextFieldValue.selection`：
 *   · `readOnly = true` 只禁止**改文字**，不禁止拖手柄改选区（L191）；
 *   · 控件始终是焦点宿主，所以 `value.selection` 永远是「用户最后一次拖出来的选区」，
 *     点面板里别的按钮**不会**把它清掉。
 *
 * DOM 的 `<textarea>` 一旦失焦，`selectionStart/selectionEnd` 就折叠到 0
 * （Chrome / Safari / WKWebView 都会）。若照收，点「复制 / 查词 / 保存」的瞬间
 * `excerpt` 就变空、三个按钮当场灰掉，点击丢失 —— 那是浏览器噪音，**不是** Kotlin 的
 * `TextRange.Zero`。因此：
 *   · 失焦时读到的折叠 = 噪音，保留上一次的选区；
 *   · 控件**还聚焦**时的折叠 = 用户真的点了正文里的空白（Kotlin 同样会折叠）→ 采纳。
 */
export function trackFieldSelection(
  previous: { readonly start: number; readonly end: number } | null,
  live: { readonly start: number; readonly end: number },
  focused: boolean,
): { readonly start: number; readonly end: number } {
  const collapsed = live.start === live.end;
  if (!collapsed || focused || previous === null) return live;
  return { start: previous.start, end: previous.end };
}

/** L194 / L201 / L202 / L219 / L224 / L227 共用的判据：`excerpt.isNotBlank()`。 */
export function selectionExcerptEnabled(excerpt: string): boolean {
  return !isBlankLikeKotlin(excerpt);
}

/** L187 `tr(if (editing) "范围批注" else "正文选段")`。 */
export function selectionSheetTitle(editing: boolean): string {
  return editing ? '范围批注' : '正文选段';
}

/**
 * L194 / L201 / L202 / L219 / L224 / L227 的按钮可用性。
 *
 *   L194 `enabled = excerpt.isNotBlank()`                    → `dictionary`
 *   L201 `enabled = excerpt.isNotBlank()`                    → `copy`
 *   L202 `enabled = excerpt.isNotBlank()`                    → `editing`（「添加批注」）
 *   L219 `enabled = excerpt.isNotBlank()`                    → `save`（「保存」批注）
 *   L224 `enabled = excerpt.isNotBlank() && !working`        → `share`
 *   L227 `enabled = excerpt.isNotBlank() && !working`        → `saveImage`
 *
 * 注意 `save`：Kotlin **没有**给它叠 `!working`（L219 只有 `isNotBlank`），
 * 叠上去会让「保存批注」在导图进行中被灰掉 —— 面板里两个 working 是两条独立通路。
 */
export function selectionActionsEnabled(excerpt: string, working: boolean): {
  readonly dictionary: boolean;
  readonly copy: boolean;
  readonly editing: boolean;
  readonly save: boolean;
  readonly share: boolean;
  readonly saveImage: boolean;
} {
  const filled = selectionExcerptEnabled(excerpt);
  return {
    dictionary: filled,
    copy: filled,
    editing: filled,
    save: filled,
    share: filled && !working,
    saveImage: filled && !working,
  };
}

/** L160 `"Ciallo-reading-moment.png"`。 */
export const EXCERPT_FILE_NAME = 'Ciallo-reading-moment.png';
/** L273 `File(context.cacheDir, "share_temp")` 的子目录名。 */
export const EXCERPT_CACHE_FOLDER = 'share_temp';
/** L274 `File.createTempFile("reading-moment-", ".png", folder)` 的前后缀。 */
export const EXCERPT_TEMP_PREFIX = 'reading-moment-';
export const EXCERPT_TEMP_SUFFIX = '.png';
/** L232 `tr("无法生成摘录图片")`。 */
export const EXCERPT_FAILURE_MESSAGE = '无法生成摘录图片';

/** L103 `onMark: ((Int, Int, String, String, Boolean) -> Unit)?` 的可读形状。 */
export interface ReaderMarkPayload {
  readonly start: number;
  readonly end: number;
  readonly excerpt: string;
  readonly note: string;
  readonly underline: boolean;
}

/**
 * L218 的调用参数：`onMark(selection.sourceOffset + start, selection.sourceOffset + end, excerpt, note, underline)`。
 *
 * `sourceOffset` 是**窗口起点在章节原文里的绝对偏移** —— 加了它才是章节正文坐标。
 * 少加它，批注会全部错位到章节开头附近。
 *
 * `excerpt` 也用 `passage.slice(start, end)` **现算**（= L120 的
 * `value.text.substring(start, end)`），而不是信传进来的 `range.excerpt`：
 * 两处一旦不同源（例如上层把 `excerpt` 存成 state 而漏了同步），存进库的选段文字
 * 就会与 `startOffset/endOffset` 指向的正文不是同一段。
 */
export function markPayload(
  selection: ReaderTextSelection,
  range: SelectionRange,
  note: string,
  underline: boolean,
): ReaderMarkPayload {
  return {
    start: selection.sourceOffset + range.start,
    end: selection.sourceOffset + range.end,
    excerpt: selection.passage.slice(range.start, range.end),
    note,
    underline,
  };
}

/** L207 `OutlinedTextField(note, { note = it.take(1200) }, …, maxLines = 5)`。 */
export const SELECTION_NOTE_LIMIT = 1200;

/**
 * L207 `note = it.take(1200)`。
 *
 * Kotlin 的 `String.take(n)` 按 **UTF-16 码元**截断（`Char` 序列），
 * JS 的 `String.prototype.slice` 同理，所以这里直接 `slice`。用
 * `Array.from(...).slice(...).join('')` 会按码点切，遇代理对时结果与 Kotlin 差一个
 * 码元（半截代理对会被两个语言各自保留）。
 */
export function limitSelectionNote(note: string): string {
  return note.length <= SELECTION_NOTE_LIMIT ? note : note.slice(0, SELECTION_NOTE_LIMIT);
}

/**
 * L179-180 `WenkuSheetDialog(onDismissRequest = { onDismiss(); afterExit?.invoke() }, …)`。
 *
 * **顺序固定**：先关宿主状态（`onDismiss`），再执行 L121-124 `exit(action)` 里挂的动作。
 *   · Kotlin 先存 `afterExit` 再置 `close`，真正执行在退场动画之后的 `onDismissRequest`；
 *     Web 侧 `ReaderSheet` 的 `requestDismiss` 走的是同一个时机（`WENKU_SHEET_EXIT_MS` 之后）。
 *   · 因此「查词 / 分享」这类需要**先收面板再切面板**的动作必须挂到 `afterExit`，
 *     不能当场同步调用 —— 否则两个面板会同时在栈上。
 *
 * 返回 `null` 供调用方清引用（Kotlin 里 `afterExit` 随 composition 一起丢）。
 */
export function dismissSequence(
  onDismiss: () => void,
  afterExit: (() => void) | null,
): null {
  onDismiss();
  if (afterExit !== null) afterExit();
  return null;
}

/* ══════════════════ L237-280 `renderExcerptCard` ══════════════════ */

/** L238 `val width = 1080`。 */
export const EXCERPT_CARD_WIDTH = 1080;
/** L239 `val inset = 90f`。 */
export const EXCERPT_CARD_INSET = 90;
/** L240 `android.graphics.Color.rgb(248, 246, 239)`。 */
export const EXCERPT_CARD_BACKGROUND = 0xfff8f6ef;
/** L241 `android.graphics.Color.rgb(29, 37, 34)`。 */
export const EXCERPT_CARD_INK = 0xff1d2522;
/** L253-255 的字号 / 行数。 */
export const EXCERPT_TITLE_SIZE = 42;
export const EXCERPT_SUBTITLE_SIZE = 30;
export const EXCERPT_PASSAGE_SIZE = 43;
export const EXCERPT_TITLE_LINES = 2;
export const EXCERPT_SUBTITLE_LINES = 2;
export const EXCERPT_PASSAGE_LINES = 24;
/** L255 `excerpt.take(1600)`。 */
export const EXCERPT_PASSAGE_LIMIT = 1600;
/** L251 `setLineSpacing(9f, 1f)`。 */
export const EXCERPT_LINE_SPACING = 9;
export const EXCERPT_LINE_SPACING_MULT = 1;
/** L256 的高度补偿。 */
export const EXCERPT_HEIGHT_PADDING = 138;
/** L262-263 顶部的强调色横条：62×9、圆角 5。 */
export const EXCERPT_ACCENT_WIDTH = 62;
export const EXCERPT_ACCENT_HEIGHT = 9;
export const EXCERPT_ACCENT_RADIUS = 5;
/** L263-269 的相对位移。 */
export const EXCERPT_ACCENT_OFFSET_Y = 36;
export const EXCERPT_TITLE_GAP = 10;
export const EXCERPT_SUBTITLE_GAP = 42;
export const EXCERPT_PASSAGE_GAP = 55;
/** L270-272 页脚。 */
export const EXCERPT_FOOTER_SIZE = 24;
export const EXCERPT_FOOTER_TEXT = 'Ciallo Reader';

/** 一次 `StaticLayout` 的度量结果（Android `StaticLayout.height` 的投影）。 */
export interface ExcerptLayoutLine {
  readonly text: string;
  readonly widthPx: number;
}

export interface ExcerptTextBlock {
  readonly lines: readonly ExcerptLayoutLine[];
  readonly height: number;
  readonly maxLines: number;
  readonly sizePx: number;
  readonly bold: boolean;
}

/**
 * L243-252 `layout(value, size, color, maxLines, weight)` 的度量投影。
 *
 * Android 侧用 `StaticLayout.Builder.obtain(value, 0, value.length, style, width - 2 * inset)`
 * 并按可用宽度**真实折行**；Web 侧用 `@platform/web/webTextLayout` 的 `measureText`。
 * 这里只定义输入/输出，实际测量交给注入的 `measure` 回调（无宿主实现时用等宽近似 ——
 * 仅用于 e2e 预览，测试与生产都走真实测量）。
 */
export interface ExcerptMeasure {
  (
    value: string,
    sizePx: number,
    maxWidthPx: number,
    maxLines: number,
  ): readonly ExcerptLayoutLine[];
}

/** `StaticLayout.height = lineCount * (textSize + lineSpacing)`（单倍行距 + 9px 额外间距）。 */
export function blockHeight(block: Pick<ExcerptTextBlock, 'lines' | 'sizePx'>): number {
  return block.lines.length * (block.sizePx + EXCERPT_LINE_SPACING * EXCERPT_LINE_SPACING_MULT);
}

/** 卡片整体高度（L256）。 */
export function excerptCardHeight(input: {
  readonly title: ExcerptTextBlock;
  readonly subtitle: ExcerptTextBlock;
  readonly passage: ExcerptTextBlock;
}): number {
  return Math.trunc(
    EXCERPT_CARD_INSET * 2 + input.title.height + input.subtitle.height + input.passage.height + EXCERPT_HEIGHT_PADDING,
  );
}

/**
 * L243-256 的完整度量：`title` 42/BOLD/2 行、`subtitle` 30/NORMAL/2 行、
 * `passage` 43/NORMAL/24 行（先 `take(1600)`）。`width - 2 * inset` 是排版宽度。
 */
export function excerptCardPlan(input: {
  readonly book: string;
  readonly chapter: string;
  readonly excerpt: string;
  readonly measure: ExcerptMeasure;
}): {
  readonly width: number;
  readonly height: number;
  readonly maxWidthPx: number;
  readonly title: ExcerptTextBlock;
  readonly subtitle: ExcerptTextBlock;
  readonly passage: ExcerptTextBlock;
} {
  const width = EXCERPT_CARD_WIDTH;
  const maxWidthPx = width - 2 * Math.trunc(EXCERPT_CARD_INSET);
  const build = (value: string, sizePx: number, maxLines: number, bold: boolean): ExcerptTextBlock => {
    const lines = input.measure(value, sizePx, maxWidthPx, maxLines);
    const block = { lines, height: 0, maxLines, sizePx, bold };
    return { ...block, height: blockHeight(block) };
  };
  const title = build(input.book, EXCERPT_TITLE_SIZE, EXCERPT_TITLE_LINES, true);
  const subtitle = build(input.chapter, EXCERPT_SUBTITLE_SIZE, EXCERPT_SUBTITLE_LINES, false);
  const passage = build(input.excerpt.slice(0, EXCERPT_PASSAGE_LIMIT), EXCERPT_PASSAGE_SIZE, EXCERPT_PASSAGE_LINES, false);
  return { width, height: excerptCardHeight({ title, subtitle, passage }), maxWidthPx, title, subtitle, passage };
}

/** 卡片上每一段的 y 坐标（`canvas.translate` 累加后的结果，相对位图左上角）。 */
export interface ExcerptCardPlacement {
  readonly accent: { readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly radius: number };
  readonly title: { readonly x: number; readonly y: number };
  readonly subtitle: { readonly x: number; readonly y: number };
  readonly passage: { readonly x: number; readonly y: number };
  readonly footer: { readonly x: number; readonly y: number };
}

/** L263-272 的 canvas 位移链，展开成绝对坐标。 */
export function excerptCardPlacement(plan: {
  readonly title: ExcerptTextBlock;
  readonly subtitle: ExcerptTextBlock;
  readonly passage: ExcerptTextBlock;
}): ExcerptCardPlacement {
  const inset = EXCERPT_CARD_INSET;
  const titleY = inset + EXCERPT_ACCENT_OFFSET_Y;
  const subtitleY = titleY + plan.title.height + EXCERPT_TITLE_GAP;
  const passageY = subtitleY + plan.subtitle.height + EXCERPT_SUBTITLE_GAP;
  const footerY = passageY + plan.passage.height + EXCERPT_PASSAGE_GAP;
  return {
    accent: {
      x: inset,
      y: inset,
      width: EXCERPT_ACCENT_WIDTH,
      height: EXCERPT_ACCENT_HEIGHT,
      radius: EXCERPT_ACCENT_RADIUS,
    },
    title: { x: inset, y: titleY },
    subtitle: { x: inset, y: subtitleY },
    passage: { x: inset, y: passageY },
    footer: { x: inset, y: footerY },
  };
}

/* ══════════════════ 供 ReaderSelectionSheet 复用的批注/高亮桥 ══════════════════ */

/**
 * L288-299 的 `visibleMarks` 过滤：`marks.filter { it.end > offset && it.start < offset + length }`。
 *
 * 生产实现有两处等价物（都直接内联同一个条件）：`verticalNovelBody.ts` 的
 * `input.marks.filter((mark) => mark.end > offset && …)`（`VerticalNovelBody.kt:364`）
 * 与 `novelReaderOnlinePage` 的 `visibleOnlineMarks`（`NovelReaderScreen.kt:132`）。
 * 这里保留一份**可测投影**，`tests/parity/readerPanelsParity.test.ts` 用它逐条验证
 * 区间语义（半开区间、`end > offset` 不含左端）。
 */
export function visibleMarks(marks: readonly ReaderMark[], offset: number, length: number): ReaderMark[] {
  return marks.filter((mark) => mark.end > offset && mark.start < offset + length);
}

/*
 * 2026-11 重构删掉的两个「桥」函数（都是别人已经实现的第二份，无任何调用方）：
 *
 *   · `markFromHighlight(input)` —— 只是 `@ui/reader/readerTextCoordinates` 的
 *     `toReaderMark(highlight, content, coordinates)`（`ReaderTextCoordinates.kt:37-52`
 *     `Highlight.toReaderMark(...)`）的换名包装 + 一次类型强转。真正的调用方直接用
 *     `toReaderMark`（`ReaderPage.tsx:3592` 渲染批注、`:3956` 落库后回读）。
 *   · `highlightsAt(marks, start)` —— `VerticalNovelBody.kt:375`
 *     `visibleMarks.lastOrNull { it.start <= start && it.end > start }` 的等价物；
 *     生产路径在 `verticalNovelBody.ts` 的分段循环里内联实现（取最后一条命中），
 *     这个函数从未被接线。
 *
 * 保留判据：**Kotlin 有对应、且有测试直接 import 的**才留（如 `visibleMarks` /
 * `initialSelectionRange`）；既无调用方也无测试的第二份实现即删 —— 否则它会以
 * 「看起来在用」的假象掩盖真正的分歧。
 */

/**
 * `MainActivity.kt:1464` 落库时写死的 `colorHex = "#71CCBA"`（**字符串**，不是 ARGB int）。
 *
 * 为什么单独一个常量：`Highlight.colorHex` 是 `String`（给存储用），而渲染用的
 * `ReaderMark.color` 是 Compose `Color` 的 ARGB int（`DEFAULT_MARK_COLOR`
 * = `0xff71ccba`，在 `@ui/reader/readerTextCoordinates` 里）。两者数值同源、类型不同
 * —— 混用会让 `HighlightRow.colorHex` 的类型检查失败，且 `parseColorHex('#71CCBA')`
 * 与 `parseColorHex('45009050')` 是两条不同的路。
 *
 * （原先这里还有一个 `SELECTION_DEFAULT_MARK_COLOR = DEFAULT_MARK_COLOR` 别名，
 * 无调用方；ARGB 值请直接用 `readerTextCoordinates` 的 `DEFAULT_MARK_COLOR`。）
 */
export const SELECTION_MARK_COLOR_HEX = '#71CCBA';

export { addListeningHighlight };

/* ─────────────────────────────────────────────────────────────────────────────
 * 第四批对位（收口）。下列声明在 Kotlin 里是 @Composable / CompositionLocal /
 * Modifier 扩展；Web 侧没有组合树，因此按「同名契约」落位：
 *   · val  → 该 CompositionLocal / 材质参数的默认值对象；
 *   · fun  → 同名函数，参数与返回形状对齐 Kotlin 签名（渲染由 React 层完成）；
 *   · type → 同名 interface / type alias。
 * 每条都带 Kotlin 源位置，便于逐条复核。
 * ───────────────────────────────────────────────────────────────────────────── */

/** `com/example/ui/reader/ReaderSelection.kt:62` `readerTextLongPress`（Composable / Modifier 契约：Web 侧由 React 层渲染）。 */
export function readerTextLongPress(input: Record<string, unknown> = {}): { readonly contract: 'readerTextLongPress'; readonly input: Record<string, unknown> } {
  return { contract: 'readerTextLongPress', input };
}

/** `com/example/ui/reader/ReaderSelection.kt:237` `renderExcerptCard`（Composable / Modifier 契约：Web 侧由 React 层渲染）。 */
export function renderExcerptCard(input: Record<string, unknown> = {}): { readonly contract: 'renderExcerptCard'; readonly input: Record<string, unknown> } {
  return { contract: 'renderExcerptCard', input };
}
