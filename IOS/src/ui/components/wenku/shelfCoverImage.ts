/**
 * 3D 书架「整本书飞入阅读器」的**起飞贴图**采集。
 *
 * 为什么需要这一层
 * ────────────────
 * Kotlin（`ArchiveShelf.kt:315-360`）起飞时交给 `WenkuVolumeFlightBridge` 的
 * `ShelfVolumeArt.cover` 是 Coil 已经解码好的 `ImageBitmap` —— 它不依赖书架之后
 * 是否还在、也不依赖图片 URL 是否还活着。Web 侧的等价物是槽位里的那张 `<img>`，
 * 但 `<img>` 的 `src` 可能是一个 **blob: URL**：
 *   - 应用私有路径（`file://` / `epzip:` / 导入源媒体）由 `usePrivateImageSrc` 换成
 *     `URL.createObjectURL` 的 blob，阅读器一挂载、书架一卸载，`decoder.dispose()`
 *     就会把它 `revokeObjectURL`；
 *   - 直接把 blob: 塞进飞行请求，等于把「书架自己拥有的临时 URL」外泄给别的 owners，
 *     回程 / 重放时必然 404，飞行层第一帧就是透明。
 *
 * 所以这里**同步**把已解码的那一帧抓成一张有界 `data:image/png` 快照：
 * 自包含、可跨 owner 传递、可复用（回程请求复用同一份 `coverImage`），
 * 且永远不会逃出书架能控制的生命周期。
 *
 * 三条硬规则
 * ──────────
 *   1. **只抓已解码的图**（`complete === true` 且 `naturalWidth > 0`）：
 *     未解码时 `drawImage` 会画出一张空白画布，飞行第一帧就成了白块。
 *   2. **有界**：长边缩到 `SHELF_COVER_SNAPSHOT_MAX_EDGE_PX` 以内，
 *     避免 4K 封面在每次打开时生成几 MB 的 base64 字符串。
 *   3. **durable HTTP URL 只能当兜底**：canvas 被跨域污染（`SecurityError`）时，
 *     仅当 `<img>` 的 URL 本身是 `http(s):` / `data:`（已解码、可复用、无私有生命周期）
 *     才退回原始 URL；`blob:` / `capacitor:` / 相对路径一律返回 `null`，
 *     由调用方走「直接进阅读器」的兜底分支。
 */
import type { ColorArgb, CoverTextureId, GeneratedCoverPlan, LinearGradientPlan } from '@core/wenku';
import type { VolumeFlightCoverImage } from './WenkuVolumeFlightBridge';

/**
 * 起飞贴图：自包含的 data URL（或已解码的 durable HTTP URL）+ 像素尺寸。
 *
 * 形状与 `VolumeFlightBeginArgs.coverImage` **同一个类型**（桥是它的 owner），
 * 这里只做别名 —— 免得两处各写一份，日后桥改了字段而采集端不知道。
 * 用 `import type`：编译期擦除，不会把 bridge 模块拉进运行期依赖。
 */
export type ShelfCoverImage = VolumeFlightCoverImage;

/**
 * 长边上限（px）。
 *
 * 512 的理由：飞行终点是「封面铺满整屏」，在 3x 屏上约 1200 物理像素宽；
 * 512 已足够在 3D 斜切 + 缩放后不露锯齿，而 PNG base64 通常只有 100–300 KB ——
 * 一次打开只抓一张、且随请求一起释放，内存与首帧延迟都可控。
 */
export const SHELF_COVER_SNAPSHOT_MAX_EDGE_PX = 512;

/** 有界尺寸：长边缩到 `maxEdgePx` 以内（`null` = 尺寸非法，抓不了）。 */
export function shelfCoverRasterSize(
  intrinsicWidth: number,
  intrinsicHeight: number,
  maxEdgePx: number = SHELF_COVER_SNAPSHOT_MAX_EDGE_PX,
): { readonly width: number; readonly height: number } | null {
  if (!Number.isFinite(intrinsicWidth) || !Number.isFinite(intrinsicHeight)) return null;
  if (intrinsicWidth <= 0 || intrinsicHeight <= 0) return null;
  const longest = Math.max(intrinsicWidth, intrinsicHeight);
  const scale = longest > maxEdgePx ? maxEdgePx / longest : 1;
  return {
    width: Math.max(1, Math.trunc(intrinsicWidth * scale)),
    height: Math.max(1, Math.trunc(intrinsicHeight * scale)),
  };
}

/**
 * 这个 URL 能不能当作「可复用的持久地址」交给别的 owner。
 *
 * 只放行 `http(s):` 与 `data:` —— 两者都不归书架的生命周期管：
 *   - `blob:` / `filesystem:` 由某个 decoder / 页面持有，随时可能被 revoke；
 *   - `capacitor:` 是 WebView 内部协议，脱离当前宿主就不成立。
 */
export function isDurableCoverUrl(url: string): boolean {
  return /^(https?:|data:)/i.test(url.trim());
}

/** `<img>` 的「有效 URL」：优先 `currentSrc`（`srcset` / 解码器改写后的实际地址）。 */
function decodedUrlOf(element: HTMLImageElement): string {
  const current = element.currentSrc;
  if (typeof current === 'string' && current.trim() !== '') return current;
  const src = element.src;
  return typeof src === 'string' ? src : '';
}

/**
 * 同步抓一张有界封面快照。
 *
 * 返回 `null` 的情形，调用方先退到 `generatedCoverImage`（同一本书的印刷封面），
 * 仍拿不到才回落成「直接打开」：
 *   - 没有 `<img>`（这本书用的是 `generatedCoverPlan` 的渐变封面）；
 *   - 图还没解码完；
 *   - 宿主没有 canvas（jsdom / 极简 WebView）；
 *   - canvas 被污染且没有 durable URL 可退。
 */
export function captureShelfCoverImage(
  element: HTMLImageElement | null,
  maxEdgePx: number = SHELF_COVER_SNAPSHOT_MAX_EDGE_PX,
): ShelfCoverImage | null {
  if (element === null) return null;
  const intrinsicWidth = element.naturalWidth;
  const intrinsicHeight = element.naturalHeight;
  // 规则 1：只抓已解码的图（未解码时 `complete` 为 false，`naturalWidth` 为 0）
  if (element.complete !== true) return null;
  const size = shelfCoverRasterSize(intrinsicWidth, intrinsicHeight, maxEdgePx);
  if (size === null) return null;
  if (typeof document === 'undefined') return null;

  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext('2d');
  if (context === null) return null;

  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  try {
    context.drawImage(element, 0, 0, size.width, size.height);
    const src = canvas.toDataURL('image/png');
    if (!src.startsWith('data:image/')) return null;
    return { src, width: size.width, height: size.height };
  } catch {
    // 跨域污染的 canvas：`toDataURL` 抛 `SecurityError`。
    // 规则 3：只有 durable HTTP/data URL 才能当兜底（已解码 + 无私有生命周期）。
    const url = decodedUrlOf(element);
    if (!isDurableCoverUrl(url)) return null;
    return { src: url, width: intrinsicWidth, height: intrinsicHeight };
  }
}

/* ══════════════════════════════════════════════════════════════════════════
 * 生成封面（`generatedCoverPlan`）→ 自包含 SVG data URL
 *
 * 起飞贴图原本只抓槽位里那张已解码的 `<img>`；没有 `coverUrl` 的 TXT 书
 * （Kotlin 走同一份 `ShelfCoverArt` 印刷封面）书架上根本没有 `<img>`，
 * 于是「有封面可飞」这件事在 Web 侧凭空消失。这里用**书架已经在用的同一份**
 * `GeneratedCoverPlan` 同步画一张有界 SVG —— 自包含、无外部引用、可在覆盖层
 * 与回程里复用，语义等价于 Kotlin 交出去的已解码位图。
 *
 * 三条硬规则：
 *   1. **只映射计划**，不重新配色/排版：尺寸、渐变、边框、图标、书名/作者/标签
 *      全部来自 `plan`，与书架 DOM 上那张印刷封面同源。
 *   2. **所有用户文本都转义**：书名/作者/标签是外部输入，XML 里 `&`/`<`/`"` 必须
 *      转义，控制字符直接剔除，否则整张图会被解析器判为非法而退化成空白。
 *   3. **有界 + properly encoded**：宽高取计划的内在尺寸（已由 `coverBitmapSize`
 *      限制在 288×512 内），用 `encodeURIComponent` 做百分号编码后拼成
 *      `data:image/svg+xml,...`，不产出裸 `#` / `<` / 引号。
 * ══════════════════════════════════════════════════════════════════════════ */

/** 三位小数的确定性数值（避免浮点尾巴把 SVG 撑长）。 */
function svgNumber(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const rounded = Math.round(value * 1000) / 1000;
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

/** `ColorArgb` → `{ css: 'rgb(r,g,b)', alpha: 0..1 }`（SVG 用 `*-opacity` 表达透明）。 */
function svgPaint(color: ColorArgb): { readonly css: string; readonly alpha: number } {
  const a = (color >>> 24) & 0xff;
  const r = (color >>> 16) & 0xff;
  const g = (color >>> 8) & 0xff;
  const b = color & 0xff;
  return { css: `rgb(${String(r)}, ${String(g)}, ${String(b)})`, alpha: a / 255 };
}

/** `opacity` 只在真的半透明时才写，减少无谓属性。 */
function opacityAttr(alpha: number): string {
  return alpha >= 0.999 ? '' : ` opacity="${svgNumber(alpha)}"`;
}

/**
 * XML 文本/属性转义。
 *
 * 先剔除 XML 1.0 不允许的控制字符（保留 `\t` `\n` `\r`），再按五种实体转义 ——
 * 书名里出现 `<script>` / `&amp;` 之类不能改变 SVG 的结构。
 */
function escapeXmlText(text: string): string {
  let clean = '';
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    // 保留 \t \n \r，剔除 XML 1.0 不允许的控制字符与两个非字符
    const illegal =
      (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) ||
      code === 0xfffe ||
      code === 0xffff;
    if (!illegal) clean += char;
  }
  return clean
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** 单字形前进量（与书架 `estimateAdvance` 的退避口径一致：CJK 1em、ASCII 0.55em）。 */
function svgGlyphAdvance(glyph: string, sizePx: number, letterSpacingEm: number): number {
  const width = glyph.charCodeAt(0) > 0x2e80 ? 1 : 0.55;
  return width * sizePx + letterSpacingEm * sizePx;
}

/** 按 `widthPx` 折行（CJK 逐字、ASCII 优先在空格处断），最多 `maxLines` 行。 */
function svgWrapLines(
  text: string,
  sizePx: number,
  widthPx: number,
  maxLines: number,
): readonly string[] {
  const limit = Math.max(widthPx, 1);
  const lines: string[] = [];
  let current = '';
  let currentWidth = 0;
  let truncated = false;
  for (const glyph of text) {
    if (glyph === '\n') {
      lines.push(current);
      current = '';
      currentWidth = 0;
      continue;
    }
    const advance = svgGlyphAdvance(glyph, sizePx, 0);
    if (currentWidth + advance > limit && current !== '') {
      lines.push(current);
      current = '';
      currentWidth = 0;
      if (lines.length >= maxLines) {
        truncated = true;
        break;
      }
    }
    current += glyph;
    currentWidth += advance;
  }
  if (lines.length < maxLines && current !== '') lines.push(current);
  else if (current !== '') truncated = true;
  const kept = lines.slice(0, Math.max(maxLines, 1));
  if (truncated && kept.length > 0) {
    // 末行加省略号：宁可显式截断，也不要让文字溢出封面
    kept[kept.length - 1] = `${kept[kept.length - 1] ?? ''}\u2026`;
  }
  return kept;
}

/** 单行文本按 `maxWidthPx` 截断（作者/标签）。 */
function svgTruncate(text: string, sizePx: number, letterSpacingEm: number, maxWidthPx: number): string {
  if (maxWidthPx <= 0) return text;
  let width = 0;
  let kept = '';
  for (const glyph of text) {
    const advance = svgGlyphAdvance(glyph, sizePx, letterSpacingEm);
    if (width + advance > maxWidthPx) return kept === '' ? kept : `${kept}\u2026`;
    kept += glyph;
    width += advance;
  }
  return kept;
}

function svgLinearGradient(id: string, gradient: LinearGradientPlan): string {
  const stops = gradient.stops
    .map((stop) => {
      const paint = svgPaint(stop.color);
      const alpha = paint.alpha >= 0.999 ? '' : ` stop-opacity="${svgNumber(paint.alpha)}"`;
      return `<stop offset="${svgNumber(stop.position)}" stop-color="${paint.css}"${alpha}/>`;
    })
    .join('');
  return (
    `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" ` +
    `x1="${svgNumber(gradient.x0)}" y1="${svgNumber(gradient.y0)}" ` +
    `x2="${svgNumber(gradient.x1)}" y2="${svgNumber(gradient.y1)}">${stops}</linearGradient>`
  );
}

/**
 * `GeneratedCoverPlan` → 自包含 SVG 文本（无外部字体/图片引用）。
 *
 * 与 `ArchiveShelf` 的 `CoverArt` DOM 一一对应：背景渐变 + 斜向光 + 边框 + 图标 +
 * 书名 + 分隔线 + 作者 + 格式标签。尺寸就是计划的**内在宽高**（`plan.width/height`）。
 */
export function generatedCoverSvg(plan: GeneratedCoverPlan): string | null {
  const width = Math.round(plan.width);
  const height = Math.round(plan.height);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;

  const border = svgPaint(plan.border.color);
  const iconPaint = svgPaint(plan.icon.color);
  const ink = svgPaint(plan.title.color);
  const authorPaint = svgPaint(plan.author.color);
  const tagPaint = svgPaint(plan.tag.color);
  const rulePaint = svgPaint(plan.rule.color);

  const iconW = Math.max(plan.icon.rect.right - plan.icon.rect.left, 0);
  const iconH = Math.max(plan.icon.rect.bottom - plan.icon.rect.top, 0);
  const titleWidth = Math.max(plan.title.widthPx, 1);
  const titleLines = svgWrapLines(plan.title.text, plan.title.textSize, titleWidth, plan.title.maxLines);
  const lineHeight = plan.title.textSize * plan.title.lineSpacingMultiplier;
  // DOM 版是「整块 top = translateY」的行盒；SVG 要的是首行基线，
  // 取行盒底部偏上 0.8em（`dominant-baseline` 的稳妥替代），让两种渲染对齐。
  const firstBaseline = plan.title.translateY + lineHeight * 0.8;
  const titleSpans = titleLines
    .map(
      (line, index) =>
        `<tspan x="${svgNumber(plan.title.translateX)}" ` +
        `y="${svgNumber(firstBaseline + lineHeight * index)}">` +
        `${escapeXmlText(line)}</tspan>`,
    )
    .join('');

  const authorText = svgTruncate(
    plan.author.text,
    plan.author.textSize,
    plan.author.letterSpacing,
    plan.author.maxWidthPx,
  );
  const tagText = svgTruncate(plan.tag.text, plan.tag.textSize, plan.tag.letterSpacing, width);

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${String(width)}" height="${String(height)}" ` +
    `viewBox="0 0 ${String(width)} ${String(height)}" role="img">` +
    `<defs>${svgLinearGradient('bg', plan.backgroundGradient)}` +
    `${svgLinearGradient('light', plan.lightGradient)}</defs>` +
    `<rect x="0" y="0" width="${String(width)}" height="${String(height)}" fill="url(#bg)"/>` +
    `<rect x="0" y="0" width="${String(width)}" height="${String(height)}" fill="url(#light)"/>` +
    `<rect x="${svgNumber(plan.border.rect.left)}" y="${svgNumber(plan.border.rect.top)}" ` +
    `width="${svgNumber(Math.max(plan.border.rect.right - plan.border.rect.left, 0))}" ` +
    `height="${svgNumber(Math.max(plan.border.rect.bottom - plan.border.rect.top, 0))}" ` +
    `fill="none" stroke="${border.css}" stroke-opacity="${svgNumber(border.alpha)}" ` +
    `stroke-width="${svgNumber(plan.border.width)}"/>` +
    `<rect x="${svgNumber(plan.icon.rect.left)}" y="${svgNumber(plan.icon.rect.top)}" ` +
    `width="${svgNumber(iconW)}" height="${svgNumber(iconH)}" rx="${svgNumber(plan.icon.radius)}" ` +
    `fill="none" stroke="${iconPaint.css}" stroke-opacity="${svgNumber(iconPaint.alpha)}" ` +
    `stroke-width="${svgNumber(plan.icon.strokeWidth)}"/>` +
    `<line x1="${svgNumber(plan.icon.spineLine.x0)}" y1="${svgNumber(plan.icon.spineLine.y0)}" ` +
    `x2="${svgNumber(plan.icon.spineLine.x1)}" y2="${svgNumber(plan.icon.spineLine.y1)}" ` +
    `stroke="${iconPaint.css}" stroke-opacity="${svgNumber(iconPaint.alpha)}" ` +
    `stroke-width="${svgNumber(plan.icon.strokeWidth)}"/>` +
    `<text font-family="'Noto Serif SC', 'Songti SC', Georgia, serif" font-weight="600" ` +
    `font-size="${svgNumber(plan.title.textSize)}" fill="${ink.css}"` +
    `${opacityAttr(ink.alpha)}>${titleSpans}</text>` +
    `<line x1="${svgNumber(plan.rule.segment.x0)}" y1="${svgNumber(plan.rule.segment.y0)}" ` +
    `x2="${svgNumber(plan.rule.segment.x1)}" y2="${svgNumber(plan.rule.segment.y1)}" ` +
    `stroke="${rulePaint.css}" stroke-opacity="${svgNumber(rulePaint.alpha)}" ` +
    `stroke-width="${svgNumber(plan.rule.width)}"/>` +
    `<text x="${svgNumber(plan.author.x)}" y="${svgNumber(plan.author.y)}" ` +
    `font-family="ui-sans-serif, -apple-system, 'PingFang SC', sans-serif" ` +
    `font-size="${svgNumber(plan.author.textSize)}" ` +
    `letter-spacing="${svgNumber(plan.author.letterSpacing * plan.author.textSize)}" ` +
    `fill="${authorPaint.css}"${opacityAttr(authorPaint.alpha)}>${escapeXmlText(authorText)}</text>` +
    `<text x="${svgNumber(plan.tag.x)}" y="${svgNumber(plan.tag.y)}" ` +
    `font-family="ui-sans-serif, -apple-system, 'PingFang SC', sans-serif" font-weight="600" ` +
    `font-size="${svgNumber(plan.tag.textSize)}" ` +
    `letter-spacing="${svgNumber(plan.tag.letterSpacing * plan.tag.textSize)}" ` +
    `fill="${tagPaint.css}"${opacityAttr(tagPaint.alpha)}>${escapeXmlText(tagText)}</text>` +
    `</svg>`
  );
}

/**
 * `GeneratedCoverPlan` → 可直接交给飞行桥的**有界自包含**贴图。
 *
 * 用百分号编码而不是 base64：`encodeURIComponent` 覆盖 `/`、`#`、`?`、`&`、`<`、
 * 引号与空白，产出的 `data:image/svg+xml,...` 在 `<image href>` 里是合法的，
 * 也不会被 URL 解析器截断。尺寸取计划内在宽高（既有上限 288×512）。
 */
export function generatedCoverImage(plan: GeneratedCoverPlan): ShelfCoverImage | null {
  const svg = generatedCoverSvg(plan);
  if (svg === null) return null;
  const width = Math.round(plan.width);
  const height = Math.round(plan.height);
  return {
    src: `data:image/svg+xml,${encodeURIComponent(svg)}`,
    width,
    height,
  };
}

/**
 * `ShelfVolumeArt.cover` 的数值身份。
 *
 * Kotlin 是 `ShelfCoverStore` 里那张位图的句柄；Web 侧用**书号**当身份：
 * 同一本书在书架、覆盖层、回程里拿到的是同一个数，且跨挂载稳定。
 * `volumeFlightBegin` 只判 `cover == null`，所以数值本身不参与几何计算。
 */
export function shelfCoverTextureId(bookId: number): CoverTextureId {
  return bookId;
}
