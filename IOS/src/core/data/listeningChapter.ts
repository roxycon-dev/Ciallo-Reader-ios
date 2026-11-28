/**
 * `data/ListeningChapter.kt`（42 行）→ `src/core/data/listeningChapter.ts`。
 *
 * 听书的数据模型与「正文 → 可朗读段落」的切分规则。三处要点：
 *
 * 1. **`spokenParagraphs` 保留每段的原文偏移**（`line.range.first` /
 *    `last + 1`）—— 朗读高亮要靠它把「第 N 段」映射回正文区间；只存文本会让
 *    高亮错位。
 * 2. **`[IMG:…]` 在朗读时被剔除**（`inlineImage.replace(line.value, "")`），
 *    但偏移仍按**原始行**计算 —— 否则图片后面的段落全会前移。
 * 3. **`paragraphAt` 用 `binarySearchBy(offset) { it.start }`**：命中返回下标，
 *    未命中返回 `-index - 2`（前一段），并 `coerceAtLeast(0)` —— 正文开头之前
 *    的偏移落在第 0 段。
 */

/** L3 `data class SpokenParagraph(text, start, end)` —— 去掉图片后的可朗读文本 + 原文区间。 */
export interface SpokenParagraph {
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

/** L5-11 `data class ListeningChapter`。 */
export interface ListeningChapter {
  readonly bookKey: string;
  readonly chapterKey: string;
  readonly bookTitle: string;
  readonly title: string;
  readonly paragraphs: readonly SpokenParagraph[];
}

/** L13-23 `data class ListeningState` —— 十个字段，默认值与 Kotlin 一致。 */
export interface ListeningState {
  readonly chapter: ListeningChapter | null;
  readonly paragraph: number;
  readonly playing: boolean;
  readonly preparing: boolean;
  readonly engineReady: boolean;
  readonly error: string | null;
  readonly completion: number;
  readonly finished: boolean;
  readonly timer: number;
  /**
   * `ListeningChapter.kt:23`（1.6.8 新增）`val buffering: String? = null`。
   *
   * 与 `preparing` 的区别：`preparing` 是**第一次**装引擎/起前台服务，`buffering` 是
   * 「已经在播、这一段还没就绪」（换段、换章、seek 之后）。文案由 `TtsManager` 写入
   * （`"正在准备语音"` / `"正在加载下一章"`），听书面板原样 `tr(state.buffering)` 显示，
   * 优先于 `preparing` 的固定文案。
   *
   * 两个文案在 TS 侧**都已有生产者**：`"正在准备语音"` 由 `speak()` 写入，
   * `"正在加载下一章"` 由 `ttsManager.ts:1592` 写入 —— 即 `advance()` 里 `loader != null`
   * 的那一支（对应 Kotlin `TtsManager.kt:676` 的
   * `update { copy(buffering = "正在加载下一章") }`）。
   *
   * **产出条件**：只有**存在 loader**（已装自动续章回调）时才出现。没有 loader 的那一支
   * （`ttsManager.ts:1579-1585`，对应 Kotlin L672-675）只发 `completion + 1` 等外部
   * （UI）调 `continueWith`，**不写任何 `buffering` 文案** —— 此时面板显示「本章已播完」，
   * 而不是「正在加载下一章」。收敛路径与 Kotlin 一致：拿到下一章 → `play()` →
   * `speak()` 改写成「正在准备语音」→ 起播清空；失败/定时停止则 `pause()` 一并清空。
   *
   * 面板对该值有渲染分支（`listeningStatusText` 第一优先，见 `readerListeningPanel.ts`），
   * 与状态机侧一一对应；口径登记见 `tests/unit/listeningContractKotlin.test.ts`。
   */
  readonly buffering: string | null;
}

/** L13-23 的默认构造（Kotlin 的具名默认参数）。 */
export function createListeningState(overrides: Partial<ListeningState> = {}): ListeningState {
  return {
    chapter: null,
    paragraph: 0,
    playing: false,
    preparing: false,
    engineReady: false,
    error: null,
    completion: 0,
    finished: false,
    timer: 0,
    buffering: null,
    ...overrides,
  };
}

/** L25 `Regex("\\[IMG:[^\\]]*]")` —— 朗读时剔除的内联图片标记。 */
export const LISTENING_INLINE_IMAGE = /\[IMG:[^\]]*\]/g;
/** L26 `Regex("[^\\r\\n]+")` —— 一行就是一段。 */
export const LISTENING_PARAGRAPH_LINE = /[^\r\n]+/g;
/**
 * L26 `private val paragraphLine = Regex("[^\\r\\n]+")` 的 Kotlin 原名出口。
 *
 * `LISTENING_PARAGRAPH_LINE` 是带 `g` 标志的共享实例，`exec()` 会推进 `lastIndex`；
 * 这里给的是**同一语义的新实例**（不带 `g`），供「只要一次匹配」的调用方安全使用。
 */
export const paragraphLine = /[^\r\n]+/;

/**
 * L26 `private val inlineImage = Regex("\\[IMG:[^\\]]*]")` 的 Kotlin 原名出口。
 *
 * 与 `LISTENING_INLINE_IMAGE` **同语义、不同实例**：Kotlin 的 `Regex` 本身无状态，
 * 而 JS 的正则实例带可变的 `lastIndex`。共用一个实例时，任何一次 `exec()` / `test()`
 * 探测都会把 `spokenParagraphs` 里下一次 `replace()` 的起点带偏 —— 所以这里另建一份
 * （与上面的 `paragraphLine` 同一个理由）。
 *
 * 带 `g`：Kotlin `inlineImage.replace(line.value, "")` 是**替换全部**命中（一段里可以
 * 出现多张图，`Regex.replace` 本就逐个替换），非全局只换第一处，第二张图会变成朗读文本。
 */
export const inlineImage = /\[IMG:[^\]]*\]/g;

/**
 * L28-32 `spokenParagraphs(content)`。
 *
 * 逐行取非空行；行内的 `[IMG:…]` 剥掉后再 `trim()`，**空串整段丢弃**（纯图片的
 * 段落不朗读）。`end` 用 `range.last + 1`（Kotlin 的半开区间）。
 */
export function spokenParagraphs(content: string): SpokenParagraph[] {
  const out: SpokenParagraph[] = [];
  LISTENING_PARAGRAPH_LINE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = LISTENING_PARAGRAPH_LINE.exec(content)) !== null) {
    const line = match[0];
    const speech = line.replace(LISTENING_INLINE_IMAGE, '').trim();
    if (speech !== '') {
      out.push({ text: speech, start: match.index, end: match.index + line.length });
    }
  }
  return out;
}

/**
 * L34-37 `List<SpokenParagraph>.paragraphAt(offset)`。
 *
 * `binarySearchBy` 命中 → 该段；未命中 → `(-index - 2).coerceAtLeast(0)`，
 * 即「插入点的前一段」。
 */
export function paragraphAt(paragraphs: readonly SpokenParagraph[], offset: number): number {
  let low = 0;
  let high = paragraphs.length - 1;
  let found = -1;
  while (low <= high) {
    const mid = (low + high) >>> 1;
    const start = (paragraphs[mid] as SpokenParagraph).start;
    if (start < offset) low = mid + 1;
    else if (start > offset) high = mid - 1;
    else {
      found = mid;
      break;
    }
  }
  if (found >= 0) return found;
  /**
   * Kotlin `binarySearchBy` 未命中时返回 `-(插入点) - 1`，再 `(-index - 2)` ⇒ **插入点 − 1**。
   * 循环结束时 `low` 就是插入点，所以这里必须是 `low - 1`。
   *
   * 旧实现写成 `-(low + 1) - 1`（= `-low - 2`）：插入点 > 1 时一律夹到 0，
   * 于是「读到第 3 段中间」会被判成第 0 段 —— 朗读高亮整段错位。
   */
  return Math.max(low - 1, 0);
}

/** L39-42 `formatNovelReadingText(text, indent)` —— 段首两个全角空格，已有的不重复加。 */
export function formatNovelReadingText(text: string, indent: boolean): string {
  if (!indent) return text;
  return text
    .split('\n')
    .map((line) => (line.trim() !== '' && !line.startsWith('\u3000\u3000') ? `\u3000\u3000${line}` : line))
    .join('\n');
}
