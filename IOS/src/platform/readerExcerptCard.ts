/**
 * `ui/reader/ReaderSelection.kt` L237-280 `renderExcerptCard(context, book, chapter, excerpt, accent)`
 * → `renderExcerptCardPng`。
 *
 * Kotlin 用 `Bitmap.createBitmap(1080, height, ARGB_8888)` + `Canvas` + `StaticLayout` 画
 * 「阅读时刻」分享图；Web/WKWebView 侧用 `<canvas>` 做同一件事，再用 `fast-png`
 * 编码成 PNG（与 `platform/raster/comicLoader.ts` 的 `png()` 同一条通路）。
 *
 * 布局数值全部来自 `@ui/reader/readerSelection` 的常量（那里有 Kotlin 行号），
 * 本文件只负责「按 Kotlin 的 canvas 位移链把文字画到位」。
 *
 * 与 Kotlin 的三处刻意对齐
 * ──────────────────────
 * 1. **换行宽度是 `width - 2 * inset`**（`StaticLayout.Builder.obtain(..., width - 2 * inset)`），
 *    行距 `setLineSpacing(9f, 1f)` → 每行高度 = `textSize + 9`。
 * 2. **三段的 y 是累加的**（`canvas.translate` 链）：标题在 `inset + 36`，副标题再 `+ title.height + 10`，
 *    正文再 `+ subtitle.height + 42`，页脚再 `+ passage.height + 55`。这里展开成绝对坐标（`excerptCardPlacement`）。
 * 3. **`maxLines` 截断后画省略号**（`TruncateAt.END`）：超出就最后一行尾部加 `…`。
 */
import { encode } from 'fast-png';

import {
  EXCERPT_CARD_BACKGROUND,
  EXCERPT_CARD_INSET,
  EXCERPT_CARD_INK,
  EXCERPT_CARD_WIDTH,
  EXCERPT_FOOTER_SIZE,
  EXCERPT_FOOTER_TEXT,
  EXCERPT_PASSAGE_LIMIT,
  EXCERPT_PASSAGE_LINES,
  EXCERPT_PASSAGE_SIZE,
  EXCERPT_SUBTITLE_LINES,
  EXCERPT_SUBTITLE_SIZE,
  EXCERPT_TITLE_LINES,
  EXCERPT_TITLE_SIZE,
  blockHeight,
  excerptCardPlacement,
} from '@ui/reader/readerSelection';
import type { ExcerptLayoutLine, ExcerptTextBlock } from '@ui/reader/readerSelection';

/** `Typeface.create("sans-serif", weight)` 的 Web 投影（`BOLD` → 700）。 */
const FONT_FAMILY = 'sans-serif';

export interface RenderExcerptCardInput {
  readonly book: string;
  readonly chapter: string;
  readonly excerpt: string;
  /** Kotlin `colors.primary.toArgb()`（`0xAARRGGBB`）。 */
  readonly accentArgb: number;
}

function makeCanvas(width: number, height: number): HTMLCanvasElement {
  if (typeof document === 'undefined') throw new Error('摘录图片需要 Canvas：当前宿主没有 document');
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  if (canvas.getContext('2d') === null) throw new Error('摘录图片需要 2D Canvas：当前宿主不支持');
  return canvas;
}

/**
 * L243-252 `layout(value, size, color, maxLines, weight)` 的 Canvas 版折行。
 *
 * CJK 逐字可断、Latin 按空格断 —— 与 `StaticLayout` 的默认断行规则一致到
 * 「不会把英文单词劈开」这一层。`maxLines` 之外的文本丢弃并给最后一行补 `…`。
 */
function layoutText(
  context: CanvasRenderingContext2D,
  value: string,
  sizePx: number,
  maxWidthPx: number,
  maxLines: number,
  bold: boolean,
): readonly ExcerptLayoutLine[] {
  context.font = `${bold ? '700' : '400'} ${String(sizePx)}px ${FONT_FAMILY}`;
  const lines: ExcerptLayoutLine[] = [];
  for (const paragraph of value.split('\n')) {
    let current = '';
    const flush = (): boolean => {
      if (current === '') return true;
      lines.push({ text: current, widthPx: context.measureText(current).width });
      current = '';
      return lines.length < maxLines;
    };
    // 逐「排版单元」推进：CJK 单字、Latin 单词、空白。
    const units = paragraph.match(/[\u3000-\u9fff\uff00-\uffef]|[^\s\u3000-\u9fff\uff00-\uffef]+|\s+/gu) ?? [];
    for (const unit of units) {
      const candidate = current + unit;
      if (context.measureText(candidate).width <= maxWidthPx || current === '') {
        current = candidate;
        continue;
      }
      if (!flush()) break;
      // 行首不放空白（`StaticLayout` 会吃掉折行处的空格）
      current = unit.trim() === '' ? '' : unit;
    }
    if (lines.length >= maxLines) break;
    flush();
    if (lines.length >= maxLines) break;
  }
  if (lines.length === 0) lines.push({ text: '', widthPx: 0 });
  return lines.slice(0, maxLines);
}

/**
 * L237-280 `renderExcerptCard(...)` —— 返回 PNG 字节。
 *
 * 失败（无 Canvas / 尺寸超预算）抛错，由面板显示「无法生成摘录图片」。
 */
export async function renderExcerptCardPng(input: RenderExcerptCardInput): Promise<Uint8Array> {
  // 先建一张 1×1 的 canvas 只为拿 `measureText`（Kotlin 用 `TextPaint` 度量）。
  const measureCanvas = makeCanvas(1, 1).getContext('2d');
  if (measureCanvas === null) throw new Error('摘录图片需要 2D Canvas：当前宿主不支持');
  const measureContext: CanvasRenderingContext2D = measureCanvas;
  const measure = (value: string, sizePx: number, maxWidthPx: number, maxLines: number, bold: boolean) =>
    layoutText(measureContext, value, sizePx, maxWidthPx, maxLines, bold);

  const maxWidthPx = EXCERPT_CARD_WIDTH - 2 * Math.trunc(EXCERPT_CARD_INSET);
  const build = (value: string, sizePx: number, maxLines: number, bold: boolean): ExcerptTextBlock => {
    const lines = measure(value, sizePx, maxWidthPx, maxLines, bold);
    const block = { lines, height: 0, maxLines, sizePx, bold };
    return { ...block, height: blockHeight(block) };
  };
  const title = build(input.book, EXCERPT_TITLE_SIZE, EXCERPT_TITLE_LINES, true);
  const subtitle = build(input.chapter, EXCERPT_SUBTITLE_SIZE, EXCERPT_SUBTITLE_LINES, false);
  const passage = build(
    input.excerpt.slice(0, EXCERPT_PASSAGE_LIMIT),
    EXCERPT_PASSAGE_SIZE,
    EXCERPT_PASSAGE_LINES,
    false,
  );
  const height = Math.trunc(
    EXCERPT_CARD_INSET * 2 + title.height + subtitle.height + passage.height + 138,
  );
  if (height <= 0 || height > 20000) throw new Error('摘录图片尺寸超出预算');

  const canvas = makeCanvas(EXCERPT_CARD_WIDTH, height);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (context === null) throw new Error('摘录图片需要 2D Canvas：当前宿主不支持');

  // L240-241 `canvas.drawColor(background)` + 墨色
  context.fillStyle = argbToCss(EXCERPT_CARD_BACKGROUND);
  context.fillRect(0, 0, EXCERPT_CARD_WIDTH, height);
  const ink = argbToCss(EXCERPT_CARD_INK);
  const accent = argbToCss(input.accentArgb);

  const place = excerptCardPlacement({ title, subtitle, passage });

  // L261-262 `canvas.drawRoundRect(inset, inset, inset + 62, inset + 9, 5f, 5f, paint)`（强调横条）
  context.fillStyle = accent;
  roundRect(context, place.accent.x, place.accent.y, place.accent.width, place.accent.height, place.accent.radius);
  context.fill();

  const drawBlock = (block: ExcerptTextBlock, x: number, y: number): void => {
    context.fillStyle = ink;
    context.textBaseline = 'top';
    context.font = `${block.bold ? '700' : '400'} ${String(block.sizePx)}px ${FONT_FAMILY}`;
    let top = y;
    block.lines.forEach((line, index) => {
      const last = index === block.lines.length - 1;
      const truncated = last && block.lines.length === block.maxLines;
      context.fillText(truncated ? `${line.text}…` : line.text, x, top);
      top += block.sizePx + 9; // `setLineSpacing(9f, 1f)`
    });
  };

  drawBlock(title, place.title.x, place.title.y);
  drawBlock(subtitle, place.subtitle.x, place.subtitle.y);
  drawBlock(passage, place.passage.x, place.passage.y);

  // L270-272 页脚
  context.fillStyle = ink;
  context.textBaseline = 'alphabetic';
  context.font = `400 ${String(EXCERPT_FOOTER_SIZE)}px ${FONT_FAMILY}`;
  context.fillText(EXCERPT_FOOTER_TEXT, place.footer.x, place.footer.y);

  const image = context.getImageData(0, 0, EXCERPT_CARD_WIDTH, height);
  return encode({
    width: EXCERPT_CARD_WIDTH,
    height,
    data: new Uint8Array(image.data.buffer, image.data.byteOffset, image.data.byteLength),
    channels: 4,
    depth: 8,
  });
}

function roundRect(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  context.beginPath();
  context.moveTo(x + radius, y);
  context.lineTo(x + width - radius, y);
  context.quadraticCurveTo(x + width, y, x + width, y + radius);
  context.lineTo(x + width, y + height - radius);
  context.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
  context.lineTo(x + radius, y + height);
  context.quadraticCurveTo(x, y + height, x, y + height - radius);
  context.lineTo(x, y + radius);
  context.quadraticCurveTo(x, y, x + radius, y);
  context.closePath();
}

/** `0xAARRGGBB` → `rgba(r, g, b, a)`（alpha 取高位字节）。 */
function argbToCss(value: number): string {
  const a = ((value >>> 24) & 0xff) / 255;
  const r = (value >>> 16) & 0xff;
  const g = (value >>> 8) & 0xff;
  const b = value & 0xff;
  return `rgba(${String(r)}, ${String(g)}, ${String(b)}, ${String(a)})`;
}
