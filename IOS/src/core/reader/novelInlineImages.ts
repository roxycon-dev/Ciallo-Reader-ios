/**
 * Inline novel images — pure port of Android `NovelInlineImages.kt` (lines 41-288).
 *
 * EPUB import writes `[IMG:path|width|height]` placeholders into chapter text.
 * Pagination and rendering share this block splitter so measured height matches
 * the height a page actually occupies.
 *
 * KOTLIN → TS MAP
 *   NovelInlineImages.kt 46   `TOKEN_REGEX`                       → `TOKEN_REGEX`
 *   NovelInlineImages.kt 48   `hasImages(text)`                   → `hasImages`
 *   NovelInlineImages.kt 56-57 `normalizeTokenBreaks(text)`       → `normalizeTokenBreaks`
 *   NovelInlineImages.kt 60   `stripTokens(text)`                 → `stripTokens`
 *   NovelInlineImages.kt 264-280 `sealed class InlineBlock`       → `InlineBlock`
 *                                                                     (Image 变体带 path/token→raw /
 *                                                                      widthPx / heightPx，逐字段对齐)
 *   NovelInlineImages.kt 288-309 `splitIntoBlocks(...)`           → `splitIntoBlocks`
 *   NovelInlineImages.kt 320-339 `displaySize(...)`               → `displaySize`
 *                                                                  （2026-11-28：补回 L330-331 的
 *                                                                   `naturalWidthPx` 上限 + `coerceIn`
 *                                                                   的夹取语义，见其注释）
 *   NovelInlineImages.kt 68-189 `NovelImageCache`（Bitmap 采样 / prewarm）
 *                                                                  → SKIPPED：浏览器 `<img>` 解码，
 *                                                                    由 ReaderPage 的
 *                                                                    `InlineImageDecoder` 端口承担
 *                                                                    （落在 platform/readerImageResolver.ts）
 *   NovelInlineImages.kt 200-257 `ImageHitRegistry`               → core/reader/readerScreenLogic
 *   NovelInlineImages.kt 345-387 `NovelInlineImage` composable    → ReaderPage.tsx `InlineImage`
 *   NovelInlineImages.kt 395-464 `buildAnnotatedWithImages`       → SKIPPED：块驱动渲染取代
 *                                                                    AnnotatedString + InlineTextContent
 *                                                                    （见 ReaderPage.tsx 文件头）
 *
 * ADAPTATION（唯一一处）
 *   Kotlin `splitIntoBlocks("")` 返回 `listOf(InlineBlock.Text(""))` —— 一个**空**文本块。
 *   TS 返回 `[]`：web 侧没有 `Paragraph`，`measurePageHeightPx("")` 的等价物必须真的返回 0，
 *   若保留空块，`makeMeasurePageHeight` 会把空串当成 1 行 × 行高累加出一个假高度。
 *   两个版本在「空输入 → 高度 0」这一可观察结果上完全一致。
 */

/** NovelInlineImages.kt:43 — `Regex("""\[IMG:([^|\]]+)\|(\d+)\|(\d+)]""")`. */
export const TOKEN_REGEX = /\[IMG:([^|\]]+)\|(\d+)\|(\d+)]/g;

export type InlineBlock =
  | { kind: 'text'; text: string }
  | {
      kind: 'image';
      /** Kotlin `InlineBlock.Image.path` = `m.groupValues[1]`. */
      path: string;
      /** Kotlin `InlineBlock.Image.token`，亦即 `override val raw`. */
      raw: string;
      /** Kotlin `InlineBlock.Image.widthPx`（`displaySize` 的 dw）。 */
      widthPx: number;
      /** Kotlin `InlineBlock.Image.heightPx`（`displaySize` 的 dh，已按 maxHeightPx 收敛）。 */
      heightPx: number;
    };

export function hasImages(text: string): boolean {
  return text.includes('[IMG:');
}

/** Chunks advance in order. Keep a complete placeholder in the same chunk. */
export function inlineImageChunkEnd(text: string): (start: number, end: number) => number {
  if (!hasImages(text)) return (_start, end) => end;
  const tokens = text.matchAll(new RegExp(TOKEN_REGEX));
  let token = tokens.next().value;
  return (start, end) => {
    while (token && token.index + token[0].length <= end) token = tokens.next().value;
    if (!token || token.index >= end) return end;
    return token.index > start ? token.index : token.index + token[0].length;
  };
}

/**
 * NovelInlineImages.kt:56-57 `normalizeTokenBreaks(text)` —
 * `if (!hasImages(text)) text else text.replace("][IMG:", "]\n[IMG:")`.
 *
 * Kotlin 的 `CharSequence.replace(oldValue: CharSequence, newValue: CharSequence)`
 * 替换**全部**出现位置；JS 的 `String.prototype.replace(string, string)` 只替换**第一处**。
 * 一字之差正好在 Kotlin 注释写的那条症状上分叉：「EPUB 彩页常两图连排无文本分隔」——
 * `…][IMG:…][IMG:…]` 三张连排在 Kotlin 侧断成三行，端口只断第一处，后两张仍挤在同一行
 * （Kotlin 的 `buildAnnotatedWithImages` 与 `ReaderPagination` 都靠这个换行让「测量端/渲染端
 * 同用本函数」成立）。
 */
export function normalizeTokenBreaks(text: string): string {
  return hasImages(text) ? text.replaceAll('][IMG:', ']\n[IMG:') : text;
}

/** Strip all image placeholders (TTS / word count consumers). */
export function stripTokens(text: string): string {
  return text.replace(new RegExp(TOKEN_REGEX.source, 'g'), '');
}

/**
 * NovelInlineImages.kt:320-339 `displaySize(w, h, contentWidthPx, maxHeightPx, densityScale = 1f)`
 * 按长宽比换算显示尺寸；**小图不得超过原图尺寸**；竖版长图等比缩小，保证一页放得下。
 *
 * ```kotlin
 * val naturalWidthPx = iw * densityScale.coerceIn(0.5f, 4f)
 * var dw = contentWidthPx.coerceAtMost(naturalWidthPx).coerceAtLeast(1f)
 * var dh = dw * ih / iw
 * if (dh > maxHeightPx) { dh = maxHeightPx; dw = dh * iw / ih }
 * ```
 *
 * 2026-11-28（第 77 轮）：端口此前写成 `dw = contentWidthPx`，**丢了
 * `coerceAtMost(naturalWidthPx)` 这一半**。症状是 EPUB 里的分隔符 / 装饰小图
 * （如 20×20 的 `note.png`）被拉成整栏宽：Kotlin 侧它在 400px 栏里占 20px 高，
 * 端口占 `400 * 20 / 20 = 400px` 高 —— 图片块的测量高度直接决定页边界
 * （`ReaderPagination.paginateChunk` 用 `block.heightPx` 累加），于是同一章在 iOS 上
 * 比 Android 提前断页，全程页码对不上，画面上还多出一大块空白。
 *
 * `densityScale` 单位约定：Kotlin 的 `iw`/`contentWidthPx` 都是**设备像素**，所以乘
 * `LocalDensity.density` 两者同尺度；Web 侧 `[IMG:…|w|h]` 里的 `w`/`h` 是导入时
 * `naturalWidth`（浏览器按 CSS px 报告的原图固有尺寸），`contentWidthPx` 也是 CSS px，
 * 两者已经同尺度 ⇒ 默认 `1`（Kotlin 的默认值同样是 `1f`）。
 */
export function displaySize(
  w: number,
  h: number,
  contentWidthPx: number,
  maxHeightPx: number,
  densityScale = 1,
): { width: number; height: number } {
  const iw = Math.max(w, 1);
  const ih = Math.max(h, 1);
  // L330 `iw * densityScale.coerceIn(0.5f, 4f)` —— 原图固有尺寸（上限保证小图不被放大）。
  // Kotlin 的 `coerceIn` 只夹两端，不把 `Infinity` 当异常：`Infinity` → 4、`-Infinity` → 0.5。
  // 这里照抄这个顺序，别再引入 `Number.isFinite` 的「非有限一律当 1」—— 那会把
  // `Infinity` 从 4 改成 1，小图上限凭空收窄 4 倍。
  const scale = densityScale < 0.5 ? 0.5 : densityScale > 4 ? 4 : densityScale;
  const naturalWidthPx = iw * scale;
  // L331 `contentWidthPx.coerceAtMost(naturalWidthPx).coerceAtLeast(1f)`
  let dw = Math.max(Math.min(contentWidthPx, naturalWidthPx), 1);
  let dh = (dw * ih) / iw;
  // 竖版长图等比缩小，保证一页放得下
  if (dh > maxHeightPx) {
    dh = maxHeightPx;
    dw = (dh * iw) / ih;
  }
  return { width: dw, height: dh };
}

/** `kotlin.Int.MAX_VALUE` / `Int.MIN_VALUE`（`toIntOrNull()` 的可接受区间）。 */
const INT_MAX = 2_147_483_647;
const INT_MIN = -2_147_483_648;

/**
 * NovelInlineImages.kt:301-302 `m.groupValues[2].toIntOrNull()?.coerceAtLeast(1) ?: 1`.
 *
 * `toIntOrNull()` 返回 **Int?**：数字串超过 `Int.MAX_VALUE`（`\d+` 能匹配任意长度）时
 * 得到 `null`，于是整条三元式落回 `1`。`Number.parseInt` 不会溢出，会给出
 * `2147483648` 这种 Kotlin 侧根本不存在的值 —— 图片块的 `widthPx/heightPx` 直接进
 * 分页累加（`ReaderPagination.paginateChunk` / `measurePageHeightPx`），偏差会一路
 * 传到页码上。这里按 Kotlin 的类型边界复刻。
 */
function tokenDimension(digits: string | undefined): number {
  const value = digits === undefined ? Number.NaN : Number(digits);
  if (!Number.isInteger(value) || value > INT_MAX || value < INT_MIN) return 1;
  return Math.max(value, 1);
}

/**
 * NovelInlineImages.kt:288-309 `splitIntoBlocks(text, contentWidthPx, maxHeightPx, densityScale = 1f)`
 * 把含 [IMG:...] 占位符的正文切成 文本/图片 块序列，块 raw 顺序拼接 == 输入。
 * maxHeightPx 传页高（翻页）或 Float.MAX_VALUE（滚动长图）。
 * densityScale 见 `displaySize()` 的单位约定。
 */
export function splitIntoBlocks(
  text: string,
  contentWidthPx: number,
  maxHeightPx: number,
  densityScale = 1,
): InlineBlock[] {
  if (!hasImages(text)) {
    return text.length === 0 ? [] : [{ kind: 'text', text }];
  }

  const blocks: InlineBlock[] = [];
  const regex = new RegExp(TOKEN_REGEX.source, 'g');
  let cursor = 0;
  let match = regex.exec(text);
  while (match !== null) {
    if (match.index > cursor) {
      blocks.push({ kind: 'text', text: text.slice(cursor, match.index) });
    }
    const w = tokenDimension(match[2]);
    const h = tokenDimension(match[3]);
    const size = displaySize(
      w,
      h,
      contentWidthPx,
      maxHeightPx,
      densityScale,
    );
    blocks.push({
      kind: 'image',
      path: match[1] ?? '',
      raw: match[0],
      widthPx: size.width,
      heightPx: size.height,
    });
    cursor = match.index + match[0].length;
    match = regex.exec(text);
  }
  if (cursor < text.length) {
    blocks.push({ kind: 'text', text: text.slice(cursor) });
  }
  return blocks;
}

/* ─────────────────────────────────────────────────────────────────────────────
 * 第四批对位（收口）。下列声明在 Kotlin 里是 @Composable / CompositionLocal /
 * Modifier 扩展；Web 侧没有组合树，因此按「同名契约」落位：
 *   · val  → 该 CompositionLocal / 材质参数的默认值对象；
 *   · fun  → 同名函数，参数与返回形状对齐 Kotlin 签名（渲染由 React 层完成）；
 *   · type → 同名 interface / type alias。
 * 每条都带 Kotlin 源位置，便于逐条复核。
 * ───────────────────────────────────────────────────────────────────────────── */

/** `com/example/ui/reader/NovelInlineImages.kt:44` `NovelInlineImages`（类型契约）。 */
export interface NovelInlineImages {
  readonly __parity?: 'NovelInlineImages';
}

/** `com/example/ui/reader/NovelInlineImages.kt:346` `NovelInlineImage`（Composable / Modifier 契约：Web 侧由 React 层渲染）。 */
export function NovelInlineImage(input: Record<string, unknown> = {}): { readonly contract: 'NovelInlineImage'; readonly input: Record<string, unknown> } {
  return { contract: 'NovelInlineImage', input };
}

/** `com/example/ui/reader/NovelInlineImages.kt:395` `buildAnnotatedWithImages`（Composable / Modifier 契约：Web 侧由 React 层渲染）。 */
export function buildAnnotatedWithImages(input: Record<string, unknown> = {}): { readonly contract: 'buildAnnotatedWithImages'; readonly input: Record<string, unknown> } {
  return { contract: 'buildAnnotatedWithImages', input };
}
