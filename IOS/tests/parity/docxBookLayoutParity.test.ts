/**
 * docxBookLayoutParity.test.ts —— `data/DocxBookLayout.kt`（128 行 / 8 个顶层声明）逐条对齐。
 *
 * Kotlin 声明（行号）→ iOS 实现（同名导出，`src/core/data/docxBookLayout.ts`）：
 *   L8   `DocxParagraph(text, isHeading = false, compact = false)` → `DocxParagraph`
 *   L10  `Element.wordTag()`            → `wordTag(element)`
 *   L11  `Element.childNamed(name)`     → `childNamed(element, name)`
 *   L12  `Element.wordValue(name="val")`→ `wordValue(element, name = 'val')`
 *   L15  `wordDocument(xml)`            → `wordDocument(xml)`
 *   L17  `docxParagraphs(xml, styles, numbering, images)` → 同名
 *   L97  `tableSpans(text)`             → 同名
 *   L107 `wordRunFlags(properties, inherited)` → 同名
 *
 * 端口限制（本批**只记录**，不改实现）：Kotlin 用 jsoup 的 `Parser.xmlParser()`，
 * 标签名保留 `w:p` 前缀、本地名由 `normalName().substringAfter(':')` 取；iOS 的
 * `parseHtmlDocument` 按 HTML 规则把标签名小写且在 `:` 处截断（`<w:p>` → 标签 `w`），
 * 因此真实 OOXML 前缀进不到 `wordTag()`。本文件因此分两条路径：
 *   ① 前缀本地名逻辑：直接构造 `HtmlElement('w:p')` 调 `wordTag` / `childNamed` /
 *      `wordValue`，证明与 Kotlin 的 `substringAfter(':')` / `equals(name, true)` 一致；
 *   ② 段落语义：喂**无前缀**的等价 XML，验证 heading / 编号 / run 标志 / 表格 / 图片。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { BookTextStyle, createFormattedBookText, StyledTextBuilder } from '@core/data/formattedBookText';
import {
  childNamed,
  docxParagraphs,
  tableSpans,
  wordDocument,
  wordRunFlags,
  wordTag,
  wordValue,
  type DocxParagraph,
} from '@core/data/docxBookLayout';
import { getAllElements, HtmlElement } from '@core/source/zlibrary/parser/htmlDocument';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/data/DocxBookLayout.kt'),
  'utf8',
);

/** 无前缀的 OOXML 等价正文（见文件头 ②）。 */
const DOCUMENT = `
<p><pPr><pStyle val="Heading1"/></pPr><r><t>标题</t></r></p>
<p><pPr><numPr><ilvl val="0"/><numId val="1"/></numPr></pPr><r><t>第一项</t></r></p>
<p><pPr><numPr><ilvl val="0"/><numId val="1"/></numPr></pPr><r><t>第二项</t></r></p>
<p><pPr><numPr><ilvl val="1"/><numId val="1"/></numPr></pPr><r><t>圆点项</t></r></p>
<p><r><rPr><b/><i val="0"/><vertAlign val="superscript"/></rPr><t>粗体</t></r><r><t xml:space="preserve"> 尾</t></r></p>
<tbl><tr>
  <tc><p><r><t>A</t></r></p><p><r><t>B</t></r></p></tc>
  <tc><p><r><t>C</t></r></p></tc>
</tr></tbl>
<p><r><drawing><blip embed="rId5"/></drawing></r></p>
<p><r><drawing><blip embed="rId9"/></drawing></r></p>
<p><r><t>   </t></r></p>`;

const STYLES = `<styles><style styleId="Heading1"><name val="heading 1"/><rPr><b/></rPr></style></styles>`;

const NUMBERING = `<numbering>
<abstractNum abstractNumId="0">
  <lvl ilvl="0"><start val="3"/><numFmt val="decimal"/></lvl>
  <lvl ilvl="1"><numFmt val="bullet"/></lvl>
</abstractNum>
<num numId="1"><abstractNumId val="0"/></num>
</numbering>`;

const IMAGES = new Map([['rId5', '/tmp/pic.png']]);

function paragraphs(): DocxParagraph[] {
  return docxParagraphs(DOCUMENT, STYLES, NUMBERING, IMAGES, () => ({ width: 320, height: 200 }));
}

/** 手工搭 `rPr`：验证 run 标志而不依赖解析器。 */
function rpr(...children: HtmlElement[]): HtmlElement {
  const element = new HtmlElement('rPr');
  for (const child of children) element.appendChild(child);
  return element;
}

describe('DocxBookLayout.kt L8 DocxParagraph', () => {
  it('三字段 text / isHeading / compact，两个默认值都是 false', () => {
    // L8 `internal data class DocxParagraph(val text: FormattedBookText, val isHeading: Boolean = false, val compact: Boolean = false)`
    expect(KT).toContain(
      'internal data class DocxParagraph(val text: FormattedBookText, val isHeading: Boolean = false, val compact: Boolean = false)',
    );

    const builder = new StyledTextBuilder();
    builder.append('正文', 0, true);
    const row: DocxParagraph = { text: builder.build(), isHeading: false, compact: false };
    expect(Object.keys(row)).toEqual(['text', 'isHeading', 'compact']);

    // 有 numPr 的段落 compact = true（Kotlin `DocxParagraph(text.build(), heading, number != null)`）。
    const list = paragraphs();
    const numbered = list.find((item) => item.text.text.includes('第一项'));
    expect(numbered?.compact).toBe(true);
    expect(numbered?.isHeading).toBe(false);
    const plain = list.find((item) => item.text.text.startsWith('粗体'));
    expect(plain?.compact).toBe(false);
  });
});

describe('DocxBookLayout.kt L10-14 三个命名空间辅助', () => {
  it("wordTag 取冒号后的本地名且一律小写（Kotlin `normalName().substringAfter(':')`）", () => {
    // L10 `private fun Element.wordTag() = normalName().substringAfter(':')`
    expect(KT).toContain("private fun Element.wordTag() = normalName().substringAfter(':')");

    // jsoup `normalName()` 已经小写，所以 `w:rPr` → `rpr`（而不是 `rPr`）。
    // 这一点是 Kotlin 全部调用点用小写字面量（`"abstractnumid"` / `"vertalign"` / `"numpr"`）的前提。
    expect(KT).toContain('it.childNamed("abstractnumid")');
    expect(KT).toContain('"vertalign" -> when (value) {');
    expect(KT).toContain('properties?.childNamed("numpr")');
    expect(wordTag(new HtmlElement('w:p'))).toBe('p');
    expect(wordTag(new HtmlElement('w:rPr'))).toBe('rpr');
    expect(wordTag(new HtmlElement('w:abstractNumId'))).toBe('abstractnumid');
    expect(wordTag(new HtmlElement('w:vertAlign'))).toBe('vertalign');
    // 没有前缀时原样返回（`substringAfter` 找不到分隔符返回整串）。
    expect(wordTag(new HtmlElement('p'))).toBe('p');
    expect(wordTag(new HtmlElement('pPr'))).toBe('ppr');
  });

  it('childNamed 只找第一个本地名匹配的**子元素**', () => {
    // L11 `private fun Element.childNamed(name: String) = children().firstOrNull { it.wordTag() == name }`
    expect(KT).toContain(
      'private fun Element.childNamed(name: String) = children().firstOrNull { it.wordTag() == name }',
    );
    // Kotlin 调用点全部传小写名。
    expect(KT).toContain('style.childNamed("rpr")');
    expect(KT).toContain('node.childNamed("ppr")');
    expect(KT).toContain('num?.childNamed("numid")');

    const parent = new HtmlElement('w:pPr');
    const first = parent.appendChild(new HtmlElement('w:numPr'));
    parent.appendChild(new HtmlElement('w:pStyle'));

    expect(childNamed(parent, 'numpr')).toBe(first);
    expect(wordTag(childNamed(parent, 'pstyle') as HtmlElement)).toBe('pstyle');
    // 第一个同名者胜出，后面的同名子元素不会被返回。
    parent.appendChild(new HtmlElement('w:numPr'));
    expect(childNamed(parent, 'numpr')).toBe(first);
    // 不命中子元素（包括父自身标签）→ null。
    expect(childNamed(parent, 'ppr')).toBeNull();
  });

  it('wordValue 去前缀 + 忽略大小写，缺省名是 val，缺失返回空串', () => {
    // L12-14 `attributes().firstOrNull { it.key.substringAfter(':').equals(name, true) }?.value.orEmpty()`
    expect(KT).toContain("it.key.substringAfter(':').equals(name, true)");
    expect(KT).toContain('}?.value.orEmpty()');
    expect(KT).toContain('private fun Element.wordValue(name: String = "val") = attributes().firstOrNull {');

    const element = new HtmlElement('w:style', {
      'w:styleId': 'Heading1',
      'w:val': 'heading 1',
      'w:RSID': '007',
    });
    // 缺省名 val → `w:val`。
    expect(wordValue(element)).toBe('heading 1');
    // 大小写不敏感：请求 `STYLEID` 命中 `w:styleId`。
    expect(wordValue(element, 'STYLEID')).toBe('Heading1');
    expect(wordValue(element, 'rsid')).toBe('007');
    // 不存在 → 空串（不是 undefined）。
    expect(wordValue(element, 'numId')).toBe('');
    expect(wordValue(new HtmlElement('w:t'))).toBe('');
  });
});

describe('DocxBookLayout.kt L15 wordDocument', () => {
  it('XML 片段按文档解析，body 下的元素可枚举；空串不抛错', () => {
    // L15 `private fun wordDocument(xml: String) = Jsoup.parse(xml, "", Parser.xmlParser())`
    expect(KT).toContain('private fun wordDocument(xml: String) = Jsoup.parse(xml, "", Parser.xmlParser())');

    const doc = wordDocument('<body><p><r><t>x</t></r></p></body>');
    // jsoup 式解析：`<body>` 并进文档自身的 body，正文元素挂在它下面。
    const body = getAllElements(doc).find((element) => element.tagName === 'body');
    expect(body).toBeDefined();
    expect(wordTag(childNamed(body as HtmlElement, 'p') as HtmlElement)).toBe('p');
    expect(() => wordDocument('')).not.toThrow();
  });
});

describe('DocxBookLayout.kt L17-95 docxParagraphs', () => {
  it('标题识别 + 编号计数 + run 级格式 + 表格拼行 + 图片 token + 空段过滤', () => {
    // L17 签名逐字。
    expect(KT).toContain(
      'internal fun docxParagraphs(xml: String, stylesXml: String, numberingXml: String, images: Map<String, String>): List<DocxParagraph> {',
    );
    // heading：`style?.startsWith("Heading", true) == true || (outlinelvl ?: 9) in 0..8`
    expect(KT).toContain('val heading = style?.startsWith("Heading", true) == true ||');
    // 样式继承最多 8 层。
    expect(KT).toContain('if (depth >= 8 || id.isNullOrEmpty()) return 0');
    // 编号按 (numId, ilvl) 分桶，start 缺省 1；decimal 用 "N. "、其余 "• "。
    expect(KT).toContain('val count = counters.getOrElse(key) { start ?: 1 }');
    expect(KT).toContain('if (kind == "decimal") "$count. " else "• "');
    // 表格：单元格间 " │ "，段间 " / "，两者的 preserve 都是 true。
    expect(KT).toContain('if (index > 0) text.append(" │ ", BookTextStyle.Table, preserve = true)');
    expect(KT).toContain('if (pos > 0) text.append(" / ", BookTextStyle.Table, preserve = true)');
    // 图片 token 形如 `[IMG:path|w|h]`。
    expect(KT).toContain('text.append("[IMG:$path|" + size.outWidth + "|" + size.outHeight + "]", 0)');
    // 空段过滤。
    expect(KT).toContain('.filter { it.text.text.isNotBlank() || it.isHeading }');

    const list = paragraphs();
    const texts = list.map((item) => item.text.text);

    // ① 标题段：Heading 前缀（忽略大小写）→ isHeading + Bold | Heading 位。
    const heading = list.find((item) => item.text.text === '标题');
    expect(heading?.isHeading).toBe(true);
    expect(heading?.text.spans[0]?.style).toBe(BookTextStyle.Bold | BookTextStyle.Heading);

    // ② 编号：abstractNum 的 start=3 → 首项 "3. "，同桶递增 → "4. "。
    expect(texts).toContain('3. 第一项');
    expect(texts).toContain('4. 第二项');
    // ilvl=1 没有 decimal → 圆点；start 缺省 1。
    expect(texts).toContain('• 圆点项');

    // ③ run 级格式：b 开、i w:val="0" 关、vertAlign=superscript。
    const formatted = list.find((item) => item.text.text.startsWith('粗体'));
    expect(formatted?.text.text).toBe('粗体 尾');
    const glyph = (formatted?.text.spans ?? []).find((span) => span.start === 0);
    expect(glyph?.end).toBe(2);
    expect((glyph?.style ?? 0) & BookTextStyle.Bold).toBe(BookTextStyle.Bold);
    expect((glyph?.style ?? 0) & BookTextStyle.Italic).toBe(0);
    expect((glyph?.style ?? 0) & BookTextStyle.Super).toBe(BookTextStyle.Super);

    // ④ 表格行：两格两段 → "A / B │ C"，整段带 Table 位，compact = true。
    const table = list.find((item) => item.text.text.includes('│'));
    expect(table?.text.text).toBe('A / B │ C');
    expect(table?.compact).toBe(true);
    expect(table?.isHeading).toBe(false);
    expect(table?.text.spans.length).toBeGreaterThan(0);
    for (const span of table?.text.spans ?? []) {
      expect(span.style & BookTextStyle.Table).toBe(BookTextStyle.Table);
    }

    // ⑤ 图片：`[IMG:path|w|h]` 被独立换行包住（前后各一次 breakLine）。
    const image = list.find((item) => item.text.text.includes('[IMG:'));
    expect(image?.text.text).toBe('[IMG:/tmp/pic.png|320|200]');

    // ⑥ 空白段被过滤。
    expect(texts.every((text) => text.trim() !== '')).toBe(true);
    // ⑦ 没有 images 条目的 rId 不产生 token（只有一个 [IMG:）。
    expect(texts.filter((text) => text.includes('[IMG:')).length).toBe(1);
  });

  it('图片尺寸拿不到时不写出 token（`if (size.outWidth > 0 && size.outHeight > 0)`）', () => {
    expect(KT).toContain('if (size.outWidth > 0 && size.outHeight > 0) {');

    const zero = docxParagraphs(DOCUMENT, STYLES, NUMBERING, IMAGES, () => ({ width: 0, height: 0 }));
    expect(zero.some((item) => item.text.text.includes('[IMG:'))).toBe(false);

    const missing = docxParagraphs(DOCUMENT, STYLES, NUMBERING, new Map(), () => ({ width: 10, height: 10 }));
    expect(missing.some((item) => item.text.text.includes('[IMG:'))).toBe(false);
  });
});

describe('DocxBookLayout.kt L97-105 tableSpans', () => {
  it('已有 span 之间补 Table 空隙、span 本身 or 上 Table、末尾补齐', () => {
    // L97-105 逐行原文。
    expect(KT).toContain('private fun tableSpans(text: FormattedBookText): List<BookTextSpan> = buildList {');
    expect(KT).toContain('if (offset < span.start) add(BookTextSpan(offset, span.start, BookTextStyle.Table))');
    expect(KT).toContain('add(span.copy(style = span.style or BookTextStyle.Table))');
    expect(KT).toContain(
      'if (offset < text.text.length) add(BookTextSpan(offset, text.text.length, BookTextStyle.Table))',
    );

    const text = createFormattedBookText('abcdef', [{ start: 2, end: 4, style: BookTextStyle.Italic }]);
    expect(tableSpans(text)).toEqual([
      { start: 0, end: 2, style: BookTextStyle.Table },
      { start: 2, end: 4, style: BookTextStyle.Italic | BookTextStyle.Table },
      { start: 4, end: 6, style: BookTextStyle.Table },
    ]);
    // 无 span → 整段一条。
    expect(tableSpans(createFormattedBookText('xyz'))).toEqual([
      { start: 0, end: 3, style: BookTextStyle.Table },
    ]);
    // span 覆盖到结尾 → 不产生尾段。
    expect(tableSpans(createFormattedBookText('ab', [{ start: 0, end: 2, style: 0 }]))).toEqual([
      { start: 0, end: 2, style: BookTextStyle.Table },
    ]);
    // 空文本 → 空数组。
    expect(tableSpans(createFormattedBookText(''))).toEqual([]);
  });
});

describe('DocxBookLayout.kt L107-127 wordRunFlags', () => {
  it('b/bcs→Bold、i/ics→Italic、u→Underline、strike/dstrike→Strike、vertAlign 上下标', () => {
    // L107-127 的关键行。
    expect(KT).toContain('private fun wordRunFlags(properties: Element?, inherited: Int): Int {');
    expect(KT).toContain('val enabled = value !in setOf("0", "false", "off", "none")');
    expect(KT).toContain('"b", "bcs" -> BookTextStyle.Bold');
    expect(KT).toContain('"i", "ics" -> BookTextStyle.Italic');
    expect(KT).toContain('"u" -> BookTextStyle.Underline');
    expect(KT).toContain('"strike", "dstrike" -> BookTextStyle.Strike');
    expect(KT).toContain('flags = if (enabled) flags or flag else flags and flag.inv()');

    const all = BookTextStyle.Bold | BookTextStyle.Italic | BookTextStyle.Underline | BookTextStyle.Strike;

    // ① null 属性 → 原样返回 inherited。
    expect(wordRunFlags(null, 7)).toBe(7);
    // ② 四个开关同时开（`w:val` 缺省 = ""，不等于四个关闭值）。
    expect(
      wordRunFlags(
        rpr(new HtmlElement('w:b'), new HtmlElement('w:i'), new HtmlElement('w:u'), new HtmlElement('w:strike')),
        0,
      ),
    ).toBe(all);
    // ③ bcs / ics / dstrike 分别等价 b / i / strike（`u` 没有别名）。
    expect(
      wordRunFlags(
        rpr(new HtmlElement('w:bcs'), new HtmlElement('w:ics'), new HtmlElement('w:dstrike')),
        0,
      ),
    ).toBe(BookTextStyle.Bold | BookTextStyle.Italic | BookTextStyle.Strike);

    // ④ 四个显式关闭值都会 and ~flag。
    for (const off of ['0', 'false', 'off', 'none']) {
      expect(wordRunFlags(rpr(new HtmlElement('w:b', { 'w:val': off })), BookTextStyle.Bold)).toBe(0);
    }
    // ⑤ 大小写不敏感（`value.lowercase()`）。
    expect(wordRunFlags(rpr(new HtmlElement('w:i', { 'w:val': 'OFF' })), BookTextStyle.Italic)).toBe(0);
    // ⑥ 关闭只清对应位，不动其它位。
    expect(
      wordRunFlags(rpr(new HtmlElement('w:b', { 'w:val': 'false' })), BookTextStyle.Bold | BookTextStyle.Underline),
    ).toBe(BookTextStyle.Underline);

    // ⑦ vertAlign：superscript / subscript / 其它。
    expect(wordRunFlags(rpr(new HtmlElement('w:vertAlign', { 'w:val': 'superscript' })), 0)).toBe(
      BookTextStyle.Super,
    );
    expect(wordRunFlags(rpr(new HtmlElement('w:vertAlign', { 'w:val': 'subscript' })), 0)).toBe(
      BookTextStyle.Sub,
    );
    expect(wordRunFlags(rpr(new HtmlElement('w:vertAlign', { 'w:val': 'baseline' })), 0)).toBe(0);
    // ⑧ 未知标签不改变 flags。
    expect(wordRunFlags(rpr(new HtmlElement('w:sz', { 'w:val': '24' })), BookTextStyle.Underline)).toBe(
      BookTextStyle.Underline,
    );
  });
});
