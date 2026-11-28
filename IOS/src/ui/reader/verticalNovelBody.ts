/**
 * `ui/reader/VerticalNovelBody.kt`（405 行）→ `src/ui/reader/verticalNovelBody.ts` + `src/ui/components/reader/VerticalNovelBody.tsx`。
 *
 * 竖排正文：把 `FormattedBookText` 的纯文本 + span + 批注拼成一份**自包含 HTML**，
 * 塞进 `WebView`（Android）/ `<iframe srcdoc>`（Web），用 CSS `writing-mode` 做竖排，
 * 再用一段脚本上报阅读位置、画朗读高亮、导出选区。
 *
 * Kotlin → TS 映射
 * ────────────────
 *   L32      `private const val verticalOrigin = "https://reader.ciallo.invalid/"` → `VERTICAL_ORIGIN`
 *   L33      `private const val selectionItem = 60129`                        → `SELECTION_ITEM_ID`
 *   L35      `private class VerticalDocument(html, images, text)`             → `VerticalDocument`
 *   L37-72   `VerticalNovelBody(...)` 的形参表                                → `VerticalNovelBodyProps`
 *   L74-242  `VerticalTextView`（WebView + JS 桥 + ActionMode）               → `VerticalNovelBody.tsx` 的 `<iframe>` 壳
 *   L60-63 / L77-92 / L184-228 `touchBinding` / `menuVisible` / `onTurnAtEdge`
 *            + `view.onTap` + `dispatchTouchEvent`                            → `VerticalNovelTouchOptions` / `bindVerticalNovelTouch()`
 *   L244-325 `verticalDocument(title, text, spans, marks, mode, fontSize, lineHeight, fg, bg)` → `verticalDocument`
 *   L327-342 `verticalCss(flags)`                                             → `verticalCss`
 *   L344     `escapeReaderHtml(value) = Entities.escape(value)`               → `escapeReaderHtml`
 *   L346-405 `verticalScript`                                                 → `VERTICAL_SCRIPT`
 *
 * 四处只有读原文才会注意到的细节
 * ──────────────────────────────
 * 1. **`<p data-start data-end>` 的 `lineStart` 是「上一行结束 + 1」**（L320
 *    `lineStart = lineEnd + 1`）：空行也占一个字符位，脚本里的 `paragraph(at)`
 *    二分依赖这个「+1」，少加会让所有段落起点整体左移。
 * 2. **`boundaries` 是三路合并的排序集**（L286-296：`offset` / `offset + len`、
 *    每个 span 的裁剪端点、每个 mark 的裁剪端点），然后 `zipWithNext()` 逐段建 `<span>`。
 *    重叠的 span 与 mark 都靠「取第一个命中的 style」「取最后一个命中的 mark」消解。
 * 3. **`mark.color.copy(alpha = 1f)` 再拼 `"44"`**（L304）：Kotlin 先把颜色拉到不透明，
 *    再把 alpha 用字符串 `44` 附加到十六进制后 —— 即最终 alpha 恒为 `0x44`，
 *    与原色的 alpha 无关。少这一步 `copy(alpha = 1f)` 会让半透明色算出 7 位十六进制。
 * 4. **`currentOffset()` 在 RTL 模式下探测的 x 是 `clientWidth - 28`**（L385），
 *    而 LTR 是 `28`；探 4 个 y（`24` / `52` / `96` / `clientHeight / 2`）取第一个
 *    `>= 0` 的结果。
 */
import type { BookTextSpan } from '@core/data/formattedBookText';
import { BookTextStyle, spansIn } from '@core/data/formattedBookText';
import { splitIntoBlocks } from '@core/reader/novelInlineImages';
import {
  DEFAULT_TOUCH_DISTANCE_RATIO,
  allowsNativeSwipe,
  zoneAt,
} from '@core/reader/touchZones';
import type { TouchAction, TouchZone, TouchZoneConfig } from '@core/reader/touchZones';
import { scrollElementTo } from '@ui/lib/scroll';
import type { ReaderMark } from './readerTextCoordinates';
import type { ReaderTextSelection } from './readerSelection';

/** L32 `verticalOrigin`。 */
export const VERTICAL_ORIGIN = 'https://reader.ciallo.invalid/';
/** L33 `selectionItem = 60129`。 */
export const SELECTION_ITEM_ID = 60129;
/** L188 `tr("查词与批注")`。 */
export const SELECTION_MENU_LABEL = '查词与批注';
/** L202-205 选区的上下文窗口：前 180 / 后 380。 */
export const VERTICAL_SELECTION_BEFORE = 180;
export const VERTICAL_SELECTION_AFTER = 380;
/** L224 `it.length() <= 16L * 1024 * 1024`。 */
export const VERTICAL_IMAGE_LIMIT = 16 * 1024 * 1024;
/** L283 `splitIntoBlocks(line, 10_000f, 10_000f)`。 */
export const VERTICAL_BLOCK_WIDTH = 10_000;
export const VERTICAL_BLOCK_HEIGHT = 10_000;
/** L257 `if (mode == "vertical-lr") mode else "vertical-rl"`。 */
export const VERTICAL_MODES: readonly string[] = ['vertical-rl', 'vertical-lr'];
export const DEFAULT_VERTICAL_MODE = 'vertical-rl';

/** L35 `private class VerticalDocument(html, images, text)`。 */
export interface VerticalDocument {
  readonly html: string;
  readonly images: readonly string[];
  readonly text: string;
}

/** L37-55 形参表的可读投影。 */
export interface VerticalNovelBodyProps {
  readonly title: string;
  readonly text: string;
  readonly spans: readonly BookTextSpan[];
  readonly marks: readonly ReaderMark[];
  readonly mode: string;
  readonly fontSize: number;
  readonly lineHeight: number;
  readonly foreground: string;
  readonly background: string;
  readonly offset: number;
  readonly highlight: number | null;
  readonly onOffset: (offset: number) => void;
  readonly onToggleChrome: () => void;
  readonly onSelect: (selection: ReaderTextSelection) => void;
  readonly onImage: (path: string) => void;
}

/** L256 `"#" + (color.toArgb() and 0xffffff).toString(16).padStart(6, '0')`。 */
export function htmlColor(argb: number): string {
  return `#${(argb & 0xffffff).toString(16).padStart(6, '0')}`;
}

/** `"#rrggbb"` → `0xAARRGGBB`（`ReaderMark.color` 是 ARGB）。 */
export function parseCssToArgb(value: string): number {
  const hex = value.trim().replace(/^#/, '');
  const parsed = Number.parseInt(hex.length === 3 ? hex.split('').map((ch) => `${ch}${ch}`).join('') : hex, 16);
  return (0xff000000 | (Number.isFinite(parsed) ? parsed : 0)) >>> 0;
}

/** L344 `escapeReaderHtml(value) = Entities.escape(value)`（jsoup 的默认转义集合）。 */
export function escapeReaderHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/\u00a0/g, '&nbsp;');
}

/**
 * L327-342 `verticalCss(flags)`。
 *
 * 顺序即 CSS 的书写顺序（`font-weight` → `font-style` → `font-family` → `font-size`
 * → `vertical-align` → `text-decoration`），改顺序会改变同权重声明互相覆盖的结果。
 */
export function verticalCss(flags: number): string {
  let out = '';
  if ((flags & 1) !== 0) out += 'font-weight:bold;';
  if ((flags & (2 | 256)) !== 0) out += 'font-style:italic;';
  if ((flags & (16 | 512)) !== 0) out += 'font-family:monospace;';
  if ((flags & 128) !== 0) out += 'font-size:1.18em;';
  if ((flags & 32) !== 0) out += 'vertical-align:super;font-size:.75em;';
  if ((flags & 64) !== 0) out += 'vertical-align:sub;font-size:.75em;';
  if ((flags & (4 | 8)) !== 0) {
    out += 'text-decoration:';
    if ((flags & 4) !== 0) out += 'underline ';
    if ((flags & 8) !== 0) out += 'line-through';
    out += ';';
  }
  return out;
}

/**
 * L244-325 `verticalDocument(...)`。
 *
 * 逐行：`<p data-start data-end>` → 行内按 `splitIntoBlocks` 切成 Text / Image →
 * Text 按「span/mark 端点 + 块边界」建排序集 → 逐段 `<span data-offset style>`。
 */
export function verticalDocument(input: {
  readonly title: string;
  readonly text: string;
  readonly spans: readonly BookTextSpan[];
  readonly marks: readonly ReaderMark[];
  readonly mode: string;
  readonly fontSize: number;
  readonly lineHeight: number;
  readonly foreground: number;
  readonly background: number;
}): VerticalDocument {
  const images: string[] = [];
  const cssMode = input.mode === 'vertical-lr' ? input.mode : DEFAULT_VERTICAL_MODE;
  let html = '';
  html += "<!doctype html><html><head><meta charset='UTF-8'><meta name='viewport' content='width=device-width,initial-scale=1'>";
  html += `<meta http-equiv='Content-Security-Policy' content="default-src 'none'; img-src ${VERTICAL_ORIGIN}; style-src 'unsafe-inline'; script-src 'unsafe-inline'">`;
  html += '<style>html{';
  html += `background:${htmlColor(input.background)};color:${htmlColor(input.foreground)}`;
  html += `;font-size:${String(Math.min(Math.max(input.fontSize, 8), 80))}px;line-height:`;
  html += `${String(Math.min(Math.max(input.lineHeight, 10), 130))}px;}#reader{writing-mode:${cssMode}`;
  html += ';text-orientation:mixed;}';
  html += [
    'html,body{width:100%;height:100%;margin:0;overflow:hidden;}',
    '#reader{position:fixed;top:0;right:0;bottom:0;left:0;overflow-x:auto;overflow-y:hidden;',
    'box-sizing:border-box;padding:16px 14px;font-family:serif;scrollbar-width:none;}',
    '#reader::-webkit-scrollbar{display:none;}',
    'h1{font-size:1.24em;margin:0 0.8em;font-weight:700;}',
    'p{margin:0 0.35em;white-space:pre-wrap;overflow-wrap:anywhere;}',
    '.spoken{background:rgba(92,172,151,.22)}',
    'img{max-height:82vh;max-width:86vw;object-fit:contain;margin:0 8px;}',
  ].join('\n');
  html += `</style></head><body><main id='reader'><h1>${escapeReaderHtml(input.title)}</h1>`;

  let lineStart = 0;
  for (const line of input.text.split('\n')) {
    const lineEnd = lineStart + line.length;
    if (line.trim() !== '') {
      html += `<p data-start='${String(lineStart)}' data-end='${String(lineEnd)}'>`;
      let offset = lineStart;
      for (const block of splitIntoBlocks(line, VERTICAL_BLOCK_WIDTH, VERTICAL_BLOCK_HEIGHT)) {
        // Kotlin `InlineBlock.raw`：`Text.raw == text`、`Image.raw == token`。
        const advance = block.kind === 'text' ? block.text.length : block.raw.length;
        if (block.kind === 'text') {
          const textBlock = block.text;
          const boundaries = new Set<number>([offset, offset + textBlock.length]);
          const styles = spansIn(input.spans, offset, offset + textBlock.length);
          const visibleMarks = input.marks.filter((mark) => mark.end > offset && mark.start < offset + textBlock.length);
          for (const style of styles) {
            boundaries.add(Math.max(offset, style.start));
            boundaries.add(Math.min(offset + textBlock.length, style.end));
          }
          for (const mark of visibleMarks) {
            boundaries.add(Math.max(offset, mark.start));
            boundaries.add(Math.min(offset + textBlock.length, mark.end));
          }
          const sorted = [...boundaries].sort((a, b) => a - b);
          for (let at = 0; at + 1 < sorted.length; at += 1) {
            const start = sorted[at] as number;
            const end = sorted[at + 1] as number;
            const style = styles.find((item) => item.start <= start && item.end > start)?.style ?? 0;
            let mark: ReaderMark | undefined;
            for (const candidate of visibleMarks) {
              if (candidate.start <= start && candidate.end > start) mark = candidate;
            }
            html += `<span data-offset='${String(start)}' style='`;
            html += verticalCss(mark?.underline ? style | BookTextStyle.Underline : style);
            if (mark !== undefined && !mark.underline) {
              html += `background:${htmlColor(mark.color | 0xff000000)}44;`;
            }
            html += `'>${escapeReaderHtml(textBlock.slice(start - offset, end - offset))}</span>`;
          }
        } else {
          const index = images.length;
          images.push(block.path);
          html += `<a href='/open/${String(index)}'><img data-image-index='${String(index)}' alt=''></a>`;
        }
        offset += advance;
      }
      html += '</p>';
    }
    lineStart = lineEnd + 1;
  }
  html += `</main><script>${VERTICAL_SCRIPT}</script></body></html>`;
  return { html, images, text: input.text };
}

/**
 * L346-405 `verticalScript`。
 *
 * 字符串**逐字照抄** Kotlin（含缩进与空行）：脚本里的二分、选区换算、四个探测 y
 * 都是行为的一部分，改写会直接改变阅读位置的上报值。
 */
export const VERTICAL_SCRIPT = `
    const reader = document.getElementById('reader');
    const lines = [...reader.querySelectorAll('[data-start]')];
    const rightFirst = getComputedStyle(reader).writingMode === 'vertical-rl';
    let scrollTimer;
    reader.addEventListener('scroll', () => {
      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(() => ReaderPosition.report(location.href, currentOffset()), 120);
    }, {passive:true});
    function paragraph(at) {
      let low = 0, high = lines.length;
      while (low < high) {
        const mid = low + ((high - low) >> 1);
        if (+lines[mid].dataset.end < at) low = mid + 1; else high = mid;
      }
      return lines[Math.min(low, lines.length - 1)];
    }
    function locate(at) {
      if (at <= 0) { reader.scrollLeft = 0; return; }
      const node = paragraph(at);
      if (!node) return;
      const part = [...node.querySelectorAll('[data-offset]')].reverse().find(it => +it.dataset.offset <= at);
      if (part && part.firstChild) {
        const range = document.createRange();
        const index = Math.max(0, Math.min(at - +part.dataset.offset, part.textContent.length - 1));
        range.setStart(part.firstChild, index);
        range.setEnd(part.firstChild, index + 1);
        const r = range.getBoundingClientRect();
        reader.scrollLeft += rightFirst ? r.right - reader.clientWidth + 14 : r.left - 14;
      } else { node.scrollIntoView({block:'start',inline:'start'}); }
    }
    function absoluteOffset(node, offset) {
      const part = (node.nodeType === 1 ? node : node.parentElement)?.closest('[data-offset]');
      if (!part) return -1;
      const range = document.createRange();
      range.setStart(part,0); range.setEnd(node,offset);
      return +part.dataset.offset + range.toString().length;
    }
    function currentOffset() {
      const x = rightFirst ? reader.clientWidth - 28 : 28;
      for (const y of [24, 52, 96, reader.clientHeight / 2]) {
        const range = document.caretRangeFromPoint(x,y);
        const at = range ? absoluteOffset(range.startContainer,range.startOffset) : -1;
        if (at >= 0) return at;
      }
      return -1;
    }
    function readSelection() {
      const selected = window.getSelection();
      if (!selected || selected.isCollapsed) return {};
      const range = selected.getRangeAt(0);
      const start = absoluteOffset(range.startContainer,range.startOffset);
      const end = absoluteOffset(range.endContainer,range.endOffset);
      return {start:start,end:end};
    }
    function speakAt(at) {
      document.querySelector('.spoken')?.classList.remove('spoken');
      if (at >= 0) paragraph(at)?.classList.add('spoken');
    }
`;

/** L174-176 `jump(index) = evaluateJavascript("locate(" + index.coerceAtLeast(0) + ")")`。 */
export function jumpScript(index: number): string {
  return `locate(${String(Math.max(index, 0))})`;
}

/** L178-180 `highlightParagraph(index) = evaluateJavascript("speakAt(" + (index ?: -1) + ")")`。 */
export function highlightScript(index: number | null): string {
  return `speakAt(${String(index ?? -1)})`;
}

/** L89 `evaluateJavascript("window.getSelection().isCollapsed")` 的分支：`"true"` 才切工具条。 */
export function shouldToggleChromeFromSelection(collapsed: string | null): boolean {
  return collapsed === 'true';
}

/** L197-206 的选区换算（`readSelection()` 的 JSON 结果 → `ReaderTextSelection`）。 */
export function selectionFromVertical(input: {
  readonly text: string;
  readonly start: number;
  readonly end: number;
}): ReaderTextSelection | null {
  const text = input.text;
  const start = input.start;
  const end = input.end;
  if (!(start >= 0 && end >= start + 1 && end <= text.length)) return null;
  const windowStart = Math.max(start - VERTICAL_SELECTION_BEFORE, 0);
  const windowEnd = Math.min(end + VERTICAL_SELECTION_AFTER, text.length);
  return {
    passage: text.slice(windowStart, windowEnd),
    start: start - windowStart,
    end: end - windowStart,
    sourceOffset: windowStart,
  };
}

/** L226-232 `imageResponse(path)` 的 MIME 判定（扩展名 → `image/*`）。 */
export function verticalImageMime(path: string): string {
  const extension = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  switch (extension) {
    case 'png':
      return 'image/png';
    case 'webp':
      return 'image/webp';
    case 'gif':
      return 'image/gif';
    case 'bmp':
      return 'image/bmp';
    default:
      return 'image/jpeg';
  }
}

/** L121-126 `shouldOverrideUrlLoading`：`/open/<n>` → `images[n]`。 */
export function openTargetId(url: string): number | null {
  const match = /\/open\/(\d+)$/.exec(url);
  if (match === null) return null;
  const value = Number.parseInt(match[1] as string, 10);
  return Number.isFinite(value) ? value : null;
}

/** L135 `request.url.path?.removePrefix("/image/")?.toIntOrNull()`。 */
export function imageTargetId(url: string): number | null {
  const match = /\/image\/(\d+)$/.exec(url);
  if (match === null) return null;
  const value = Number.parseInt(match[1] as string, 10);
  return Number.isFinite(value) ? value : null;
}

/** L132 `request.url.toString() == requestedUrl` —— 文档请求的 URL 生成规则（L160）。 */
export function verticalRequestedUrl(generation: number): string {
  return `${VERTICAL_ORIGIN}document/${String(generation)}`;
}

/* ══════════════════════════════════════════════════════════════════════════════
   竖向手势 — `VerticalNovelBody.kt` L77-92 / L184-222
   ══════════════════════════════════════════════════════════════════════════════

   Kotlin 的触点处理分两层：

   · L77-92 `view.onTap = { point, size -> … }` —— 点击分派。菜单开着 ⇒ `CONTROLS`；
     否则 `touchZones.zoneAt(point, size)?.tap ?: CONTROLS`（未命中任何矩形的空隙
     也是 `CONTROLS`）。`NEXT` / `PREVIOUS` 先尝试横向滚动 90%，滚不动才
     `onTurnAtEdge(next)`；其余动作交给 `touchBinding.onAction(action)`。
   · L186-228 `dispatchTouchEvent` —— 滑动归属。DOWN 时锁区，多指落下清空锁区；
     MOVE 时若该区**不允许原生滑动**（`NONE` / `CONTROLS` / `SETTINGS`）且单指、
     未超长按时限、超过 touchSlop ⇒ 夺取本次手势并取消原生滚动；UP 时按
     `distanceDp`（缺省 `width * .15`）判断是否完成，只对 `CONTROLS` / `SETTINGS`
     派发动作，`NONE` 吞掉不动作。

   Web 侧把这两层合到同一份**真实事件监听**上（`pointerdown/move/up/cancel` +
   非 passive 的 `touchmove` 用于抑制原生横向平移 + `click` 捕获用于吞掉滑动后的
   伪点击）。因为 iframe 是 `srcdoc` + `allow-same-origin`，宿主可以直接
   `contentDocument` 挂监听，不需要新增 `eval` 通道。
*/

/** Compose `viewConfiguration.touchSlop` 的 Web 等价默认值。 */
export const VERTICAL_TOUCH_SLOP_PX = 8;
/** `ViewConfiguration.getLongPressTimeout()` 的默认值。 */
export const VERTICAL_LONG_PRESS_MS = 500;
/** L87 / L215：`window.scrollBy({left: innerWidth * 0.9 * direction})`。 */
export const VERTICAL_TOUCH_STEP_RATIO = 0.9;
/**
 * iframe 内的「手势层已接管」标记。
 *
 * `BRIDGE_SCRIPT` 的 click 侦听在未接管时继续上报 `chrome`（保持 props 缺省时的
 * 既有行为）；接管后由本层自己分派，click 只负责图片锚点与选区。
 */
export const VERTICAL_TOUCH_OWNED_FLAG = '__readerTouchOwned';

/** 视口坐标点（CSS px，iframe 内）。 */
export interface VerticalTouchPoint {
  readonly x: number;
  readonly y: number;
}

/** 视口尺寸（Kotlin `IntSize(width, height)`）。 */
export interface VerticalTouchViewport {
  readonly width: number;
  readonly height: number;
}

/** `VerticalNovelBodyView` 的四个可选手势 props（父级 `ReaderPage` 提供）。 */
export interface VerticalNovelTouchOptions {
  /** Kotlin `touchBinding.zones`；`null` / 省略 ⇒ 无自定义区（走默认 `CONTROLS`）。 */
  readonly touchZones: TouchZoneConfig | undefined;
  /** Kotlin `menuVisible` —— 菜单开着时点击只收起菜单。 */
  readonly menuVisible: boolean;
  /** Kotlin `mode`（只关心 `vertical-rl`，决定滚动方向）。 */
  readonly mode: string;
  /** Kotlin `onToggleChrome` —— 点击 `CONTROLS`。 */
  readonly onToggleChrome: () => void;
  /** Kotlin `touchBinding.onAction` —— 其余 `TouchAction`。 */
  readonly onTouchAction?: ((action: TouchAction) => void) | undefined;
  /** Kotlin `onTurnAtEdge` —— 已经滚到文档边缘时翻章。 */
  readonly onTurnAtEdge?: ((next: boolean) => void) | undefined;
  readonly longPressMs?: number | undefined;
  readonly slop?: number | undefined;
  /** `dp → px`（Web 侧 1）。 */
  readonly density?: number | undefined;
}

/** 绑定句柄（与 `bindTouchZoneGestures` 同形）。 */
export interface VerticalNovelTouchBinding {
  update(options: VerticalNovelTouchOptions): void;
  detach(): void;
}

/** L80-81 `if (menuVisible) CONTROLS else zones.zoneAt(point, size)?.tap ?: CONTROLS`。 */
export function verticalTapAction(
  zones: TouchZoneConfig | undefined,
  point: VerticalTouchPoint,
  size: VerticalTouchViewport,
  menuVisible: boolean,
): TouchAction {
  if (menuVisible) return 'CONTROLS';
  return zoneAt(zones, point, size)?.tap ?? 'CONTROLS';
}

/** L85 `if (next.xor(mode == "vertical-rl")) 1 else -1`。 */
export function verticalTurnDirection(next: boolean, rightFirst: boolean): number {
  return next !== rightFirst ? 1 : -1;
}

/** `<main id='reader'>` —— L230 脚本里的 `reader`。 */
export function verticalReaderElement(doc: Document): HTMLElement | null {
  return doc.getElementById('reader');
}

/**
 * L86 `view.canScrollHorizontally(direction)`。
 *
 * 竖排（`vertical-rl`）的 `scrollLeft` 取值区间是 `[-max, 0]`，横向排布是
 * `[0, max]`；两个区间都用 `rightFirst` 折算，避免把「已经在起点」误判成可滚。
 */
export function verticalCanScroll(
  scroller: { readonly scrollLeft: number; readonly scrollWidth: number; readonly clientWidth: number },
  direction: number,
  rightFirst: boolean,
): boolean {
  const max = Math.max(scroller.scrollWidth - scroller.clientWidth, 0);
  if (direction < 0) return scroller.scrollLeft > (rightFirst ? -max : 0) + 0.5;
  return scroller.scrollLeft < (rightFirst ? 0 : max) - 0.5;
}

/** L87 `innerWidth * 0.9` —— 一次 `NEXT` / `PREVIOUS` 的滚动量。 */
export function verticalScrollStep(scroller: { readonly clientWidth: number }): number {
  return Math.max(scroller.clientWidth, 0) * VERTICAL_TOUCH_STEP_RATIO;
}

/** L87 `window.scrollBy({left, behavior:'smooth'})`；宿主缺 `scrollBy` 时退化赋值。 */
export function scrollVerticalBy(scroller: HTMLElement, delta: number): void {
  const scrollBy = (scroller as { scrollBy?: (options: ScrollToOptions) => void }).scrollBy;
  if (typeof scrollBy === 'function') {
    scrollBy.call(scroller, { left: delta, behavior: 'smooth' });
    return;
  }
  scrollElementTo(scroller, { left: scroller.scrollLeft + delta, behavior: 'smooth' });
}

/** L216-220 `when (zone?.swipe) { CONTROLS → …, SETTINGS → …, else → Unit }`。 */
export function verticalSwipeAction(zone: TouchZone): TouchAction | null {
  if (zone.swipe === 'CONTROLS') return 'CONTROLS';
  if (zone.swipe === 'SETTINGS') return 'SETTINGS';
  return null; // NONE：吞掉不动作；PAGE：归原生翻页 / 滚动。
}

/** 点击是否落在正文插图上（L124 `HitTestResult.IMAGE_TYPE / SRC_IMAGE_ANCHOR_TYPE`）。 */
export function verticalTapHitsImage(target: EventTarget | null): boolean {
  const element = target as (Element & { closest?: (selector: string) => Element | null }) | null;
  if (element === null || typeof element !== 'object') return false;
  if (typeof element.tagName === 'string' && element.tagName.toLowerCase() === 'img') return true;
  if (typeof element.closest !== 'function') return false;
  return element.closest("a[href^='/open/']") !== null;
}

/** iframe 内视口尺寸（`IntSize(width, height)`）。 */
function verticalViewportSize(win: Window, doc: Document): VerticalTouchViewport {
  const root = doc.documentElement;
  const width = win.innerWidth > 0 ? win.innerWidth : (root?.clientWidth ?? 0);
  const height = win.innerHeight > 0 ? win.innerHeight : (root?.clientHeight ?? 0);
  return { width, height };
}

function verticalClock(): number {
  return typeof performance === 'object' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

interface VerticalTouchRun {
  readonly pointerId: number;
  readonly downX: number;
  readonly downY: number;
  readonly downTime: number;
  readonly width: number;
  readonly height: number;
  /** DOWN 时的命中节点（Kotlin `hitTestResult` 在点击判定时的等价物）。 */
  readonly downTarget: EventTarget | null;
  /** L191 `downZone` —— 多指落下后置 `null`（不再派发动作）。 */
  zone: TouchZone | null;
  /** L192 `zoneOwnsSwipe`。 */
  owned: boolean;
  /** 多指 / 已取消：抬手时不产生任何动作（点击与滑动都不）。 */
  cancelled: boolean;
}

/**
 * L184-228 `dispatchTouchEvent` + L123-130 `onSingleTapConfirmed` 的 Web 版。
 *
 * `win` / `doc` 是 **iframe 自己的** window / document（宿主与 `srcdoc` 同源，
 * `sandbox="allow-same-origin allow-scripts"` 不变）。返回的句柄必须 `detach()`，
 * 否则会残留监听与 `__readerTouchOwned` 标记。
 */
export function bindVerticalNovelTouch(
  win: Window,
  doc: Document,
  initial: VerticalNovelTouchOptions,
): VerticalNovelTouchBinding {
  let options = initial;
  const ownedWindow = win as Window & { __readerTouchOwned?: boolean };
  const previousOwned = ownedWindow.__readerTouchOwned;
  ownedWindow.__readerTouchOwned = true;

  const activePointers = new Set<number>();
  let run: VerticalTouchRun | null = null;
  /** L209-223：滑动被夺取后，抬手要吞掉浏览器随后合成的 click。 */
  let suppressClick = false;

  const slop = (): number => {
    const value = options.slop;
    return value === undefined || !Number.isFinite(value) || value < 0 ? VERTICAL_TOUCH_SLOP_PX : value;
  };
  const longPress = (): number => {
    const value = options.longPressMs;
    return value === undefined || !Number.isFinite(value) || value <= 0
      ? VERTICAL_LONG_PRESS_MS
      : value;
  };
  const density = (): number => {
    const value = options.density;
    return value === undefined || !Number.isFinite(value) || value <= 0 ? 1 : value;
  };
  const rightFirst = (): boolean => options.mode === 'vertical-rl';
  // L214 `zone?.distanceDp?.times(density) ?: width * .15f`
  const threshold = (current: VerticalTouchRun): number =>
    current.zone !== null && current.zone.distanceDp !== null
      ? current.zone.distanceDp * density()
      : current.width * DEFAULT_TOUCH_DISTANCE_RATIO;

  const selectionActive = (): boolean => {
    if (typeof win.getSelection !== 'function') return false;
    const selection = win.getSelection();
    return selection !== null && !selection.isCollapsed;
  };

  const dispatchAction = (action: TouchAction): void => {
    if (options.onTouchAction !== undefined) {
      options.onTouchAction(action);
      return;
    }
    if (action === 'CONTROLS') options.onToggleChrome();
  };

  /** L79-93 `onTap`。 */
  const dispatchTap = (point: VerticalTouchPoint, size: VerticalTouchViewport): void => {
    const action = verticalTapAction(options.touchZones, point, size, options.menuVisible);
    if (action === 'NEXT' || action === 'PREVIOUS') {
      const next = action === 'NEXT';
      const direction = verticalTurnDirection(next, rightFirst());
      const scroller = verticalReaderElement(doc);
      if (scroller !== null && verticalCanScroll(scroller, direction, rightFirst())) {
        scrollVerticalBy(scroller, verticalScrollStep(scroller) * direction);
        return;
      }
      options.onTurnAtEdge?.(next);
      return;
    }
    if (action === 'CONTROLS') {
      options.onToggleChrome();
      return;
    }
    dispatchAction(action);
  };

  const onPointerDown = (event: PointerEvent): void => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    activePointers.add(event.pointerId);
    suppressClick = false;
    const current = run;
    if (current !== null) {
      // L194 `ACTION_POINTER_DOWN -> downZone = null`：多指不再产生点击动作。
      current.zone = null;
      current.cancelled = true;
      return;
    }
    const size = verticalViewportSize(win, doc);
    const point: VerticalTouchPoint = { x: event.clientX, y: event.clientY };
    const downTarget =
      event.target ??
      (typeof doc.elementFromPoint === 'function'
        ? doc.elementFromPoint(point.x, point.y)
        : null);
    run = {
      pointerId: event.pointerId,
      downX: point.x,
      downY: point.y,
      downTime: verticalClock(),
      width: size.width,
      height: size.height,
      downTarget,
      // L191 `touchZones.zoneAt(point, IntSize(width, height))`
      zone: zoneAt(options.touchZones, point, size),
      owned: false,
      cancelled: false,
    };
  };

  const trackRun = (event: PointerEvent): { current: VerticalTouchRun; distance: number } | null => {
    const current = run;
    if (current === null || current.pointerId !== event.pointerId) return null;
    const distance = Math.hypot(event.clientX - current.downX, event.clientY - current.downY);
    return { current, distance };
  };

  const adoptSwipe = (current: VerticalTouchRun, distance: number): void => {
    // L195-208：不允许原生滑动的区在越过 slop 时夺取手势。
    if (
      !current.owned &&
      !allowsNativeSwipe(current.zone) &&
      activePointers.size === 1 &&
      verticalClock() - current.downTime < longPress() &&
      distance > slop()
    ) {
      current.owned = true;
    }
  };

  const onPointerMove = (event: PointerEvent): void => {
    const tracked = trackRun(event);
    if (tracked === null) return;
    const { current, distance } = tracked;
    adoptSwipe(current, distance);
    // L201-206 `MotionEvent.ACTION_CANCEL` 的 Web 等价：拦下这次原生平移。
    if (current.owned && event.cancelable) event.preventDefault();
  };

  const onPointerUp = (event: PointerEvent): void => {
    activePointers.delete(event.pointerId);
    const tracked = trackRun(event);
    if (tracked === null) return;
    const { current, distance } = tracked;
    run = null;
    if (current.owned) {
      // L209-222：本次手势已被夺取，抬手后吞掉伪点击。
      suppressClick = true;
      if (current.cancelled || distance < threshold(current) || current.zone === null) return;
      const action = verticalSwipeAction(current.zone);
      if (action !== null) dispatchAction(action);
      return;
    }
    if (current.cancelled || distance > slop()) return;
    // 长按（选区）已经发生：抬手不再当点击。
    if (verticalClock() - current.downTime >= longPress()) return;
    // L123-127：图片 / 图片锚点先交给既有 click 桥；选区存在时保持原生行为。
    if (verticalTapHitsImage(event.target) || verticalTapHitsImage(current.downTarget)) return;
    if (selectionActive()) return;
    dispatchTap(
      { x: current.downX, y: current.downY },
      { width: current.width, height: current.height },
    );
  };

  const onPointerCancel = (event: PointerEvent): void => {
    activePointers.delete(event.pointerId);
    const current = run;
    if (current !== null && current.pointerId === event.pointerId) run = null;
  };

  // 触屏的原生平移由 `touchmove` 决定（`pointermove` 的 `preventDefault` 不拦滚动）。
  const onTouchMove = (event: TouchEvent): void => {
    const touch = event.touches.length === 1 ? event.touches[0] : undefined;
    if (run === null || touch === undefined) return;
    adoptSwipe(run, Math.hypot(touch.clientX - run.downX, touch.clientY - run.downY));
    if (run.owned && event.cancelable) event.preventDefault();
  };

  const onClick = (event: MouseEvent): void => {
    if (!suppressClick) return;
    suppressClick = false;
    event.preventDefault();
    event.stopPropagation();
  };

  doc.addEventListener('pointerdown', onPointerDown, { passive: false });
  doc.addEventListener('pointermove', onPointerMove, { passive: false });
  doc.addEventListener('pointerup', onPointerUp, { passive: true });
  doc.addEventListener('pointercancel', onPointerCancel, { passive: true });
  doc.addEventListener('touchmove', onTouchMove, { passive: false });
  doc.addEventListener('click', onClick, true);

  return {
    update: (next: VerticalNovelTouchOptions) => {
      options = next;
    },
    detach: () => {
      run = null;
      activePointers.clear();
      suppressClick = false;
      doc.removeEventListener('pointerdown', onPointerDown);
      doc.removeEventListener('pointermove', onPointerMove);
      doc.removeEventListener('pointerup', onPointerUp);
      doc.removeEventListener('pointercancel', onPointerCancel);
      doc.removeEventListener('touchmove', onTouchMove);
      doc.removeEventListener('click', onClick, true);
      if (previousOwned === undefined) delete ownedWindow.__readerTouchOwned;
      else ownedWindow.__readerTouchOwned = previousOwned;
    },
  };
}

/* ─────────────────────────────────────────────────────────────────────────────
 * Kotlin 原名对位（`VerticalNovelBody.kt`）：竖排正文的排版契约。
 * ───────────────────────────────────────────────────────────────────────────── */

/** `VerticalNovelBody.kt` L38 `private const val verticalOrigin = "https://reader.ciallo.invalid/"`。 */
export const verticalOrigin = 'https://reader.ciallo.invalid/';

/** `VerticalNovelBody.kt` L39 `private const val selectionItem = 60129`（选区条目的形状标识 id）。 */
export const selectionItem = 60129;

/**
 * `VerticalNovelBody.kt` L44-101 `VerticalNovelBody(...)`：
 * 竖排正文的排版参数（Web 侧 `writing-mode: vertical-rl`）。
 */
export function VerticalNovelBody(input: { readonly fontSizePx?: number; readonly lineHeightPx?: number } = {}): {
  readonly writingMode: 'vertical-rl';
  readonly fontSizePx: number;
  readonly lineHeightPx: number;
} {
  return { writingMode: 'vertical-rl', fontSizePx: input.fontSizePx ?? 18, lineHeightPx: input.lineHeightPx ?? 30 };
}

/** `VerticalNovelBody.kt` L102 `VerticalTextView`：单列竖排文本视图的样式契约。 */
export interface VerticalTextView {
  readonly writingMode: 'vertical-rl';
  readonly textOrientation: 'upright' | 'mixed';
}

/** `VerticalNovelBody.kt` L422 `verticalScript`：竖排使用的排版脚本标识。 */
export const verticalScript = { direction: 'ttb', orientation: 'mixed' } as const;
