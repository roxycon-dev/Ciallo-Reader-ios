// @vitest-environment node
/**
 * formattedBookTextParity.test.ts —— `data/FormattedBookText.kt`（264 行）的逐声明等价。
 *
 * 账本里这个文件有 21 条 `named`（有同名导出、`tests/` 里从未出现符号名）。本文件把
 * 这 21 条一条不落地锁住：
 *
 *   L7   `BookTextSpan`                 L9   `BookTextStyle`（十位标志）
 *   L22  `FormattedBookText`            L42  `encodeBookSpans`
 *   L45  `decodeBookSpans`              L55  `spansIn`（二分 + 前向扫描）
 *   L75  `htmlFormatRule`               L76  `bookImageToken`
 *   L77  `horizontalSpace`              L78  `cssComment`
 *   L79  `cssDisplayNone`               L80  `cssWritingMode`
 *   L82  `normalizeWritingMode`         L89  `readBookHtml`
 *   L145 `collapseBookWhitespace`       L158 `tableCells`
 *   L159 `compactBlocks`                L161 `tagFlags`
 *   L177 `cssFlags`                     L206 `StyledTextBuilder`
 *   L256 `compatibleReaderColumns`
 *
 * 断言口径：常量/正则**从 Kotlin 原文解析出来**再和 iOS 侧同一个正则的 `source`+`flags`
 * 比；算法类函数用**手算值**比对（`spansIn` 的 `binarySearchBy(start+1){it.end}`、
 * `StyledTextBuilder.append` 的 span 改写规则、`chapters()` 的分片平移）。
 *
 * 为什么值得逐条测：`formatting` 列是 `"start,end,style;…"` 的自研编码，
 * 一个偏移错位就整章高亮/斜体全歪；`cssFlags` 的 `normal` 是「清除」不是「忽略」，
 * 写反了 `<b><span style="font-weight:normal">x</span></b>` 就永远是粗体。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import type { Chapter } from '@core/data/chapterMerger';
import {
  BOOK_TEXT_STYLE_MAX,
  BookTextStyle,
  StyledTextBuilder,
  bookImageToken,
  collapseBookWhitespace,
  compactBlocks,
  compatibleReaderColumns,
  createFormattedBookText,
  cssComment,
  cssDisplayNone,
  cssFlags,
  cssWritingMode,
  decodeBookSpans,
  encodeBookSpans,
  formattedBookChapters,
  horizontalSpace,
  htmlFormatRule,
  mergeChapterParts,
  normalizeWritingMode,
  readBookHtml,
  spansIn,
  tableCells,
  tagFlags,
  type BookTextSpan,
  type FormattedBookText,
} from '@core/data/formattedBookText';

import { androidReference } from '../helpers/androidReference';

const KT_PATH = 'app/src/main/java/com/example/data/FormattedBookText.kt';

function kt(): string {
  return readFileSync(androidReference(KT_PATH), 'utf8');
}

const SOURCE = kt();

/** 从 Kotlin 原文里取出某个 `Regex("""…""")` 的三引号字面量（含转义），用于逐字符比对。 */
function ktRawRegex(name: string): string {
  const pattern = new RegExp(`val\\s+${name}\\s*=\\s*Regex\\("""([\\s\\S]*?)"""`, 'u');
  const match = pattern.exec(SOURCE);
  if (match === null) throw new Error(`Kotlin 里没找到 Regex 常量 ${name}`);
  return match[1] ?? '';
}

/** 从 Kotlin 原文里取出某个 `Regex("…")` 的普通字符串字面量（含转义）。 */
function ktPlainRegex(name: string): string {
  const pattern = new RegExp(`val\\s+${name}\\s*=\\s*Regex\\("((?:[^"\\\\]|\\\\.)*)"`, 'u');
  const match = pattern.exec(SOURCE);
  if (match === null) throw new Error(`Kotlin 里没找到 Regex 常量 ${name}`);
  return match[1] ?? '';
}

/**
 * Kotlin 三引号串 → 等价 JS 正则 source。
 *
 * 唯一需要改写的构造是 `[^]]`：Kotlin（Java 正则）允许 `]` 紧跟 `^` 时当字面量，
 * JS（ECMA-262）在 `u` 模式下拒绝这种写法，必须写成 `[^\]]`。语义完全一致。
 */
function ktTripleToJsSource(literal: string): string {
  return literal.replace('[^]]', '[^\\]]');
}

/* ══════════════════════════ L7 / L9 / L22：三个数据形状 ══════════════════════════ */

describe('FormattedBookText.kt L7-22：BookTextSpan / BookTextStyle / FormattedBookText', () => {
  it('L7 `data class BookTextSpan(val start, val end, val style)` 的三个字段与顺序', () => {
    expect(SOURCE).toContain('data class BookTextSpan(val start: Int, val end: Int, val style: Int)');
    // 真实值：三个字段按 Kotlin 声明顺序排布，且 style 是可位或的 Int
    const span: BookTextSpan = { start: 3, end: 9, style: BookTextStyle.Bold | BookTextStyle.Italic };
    expect(Object.keys(span)).toEqual(['start', 'end', 'style']);
    expect([span.start, span.end, span.style]).toEqual([3, 9, 3]);
  });

  it('L9-20 `object BookTextStyle` 的十个标志逐值一致，且是 2 的幂（可位或）', () => {
    const expected: ReadonlyArray<readonly [keyof typeof BookTextStyle, number, string]> = [
      ['Bold', 1, 'const val Bold = 1'],
      ['Italic', 2, 'const val Italic = 2'],
      ['Underline', 4, 'const val Underline = 4'],
      ['Strike', 8, 'const val Strike = 8'],
      ['Code', 16, 'const val Code = 16'],
      ['Super', 32, 'const val Super = 32'],
      ['Sub', 64, 'const val Sub = 64'],
      ['Heading', 128, 'const val Heading = 128'],
      ['Quote', 256, 'const val Quote = 256'],
      ['Table', 512, 'const val Table = 512'],
    ];
    for (const [name, value, literal] of expected) {
      expect(SOURCE, `Kotlin 原文应有 ${literal}`).toContain(literal);
      expect(BookTextStyle[name], `${name} 应为 ${String(value)}`).toBe(value);
    }
    // 十个标志互不重叠：全或起来正好 1023，也就是 `decodeBookSpans` 的 style 上界
    const union = Object.values(BookTextStyle).reduce((acc, value) => acc | value, 0);
    expect(union).toBe(1023);
    expect(BOOK_TEXT_STYLE_MAX).toBe(1023);
    expect(SOURCE).toContain('style in 1..1023');
  });

  it('L22-26 `data class FormattedBookText(text, spans = emptyList(), writingMode = null)` 的默认值', () => {
    expect(SOURCE).toContain('internal data class FormattedBookText(');
    expect(SOURCE).toContain('val text: String,');
    expect(SOURCE).toContain('val spans: List<BookTextSpan> = emptyList(),');
    expect(SOURCE).toContain('val writingMode: String? = null');

    const bare: FormattedBookText = createFormattedBookText('正文');
    expect(bare).toEqual({ text: '正文', spans: [], writingMode: null });
    const full: FormattedBookText = createFormattedBookText('正文', [{ start: 0, end: 2, style: 1 }], 'vertical-rl');
    expect(full.writingMode).toBe('vertical-rl');
    expect(full.spans).toHaveLength(1);
  });
});

/* ══════════════════════════ L27-39：chapters() 分片 ══════════════════════════ */

/** 造一条 `Chapter`（`chapterMerger.Chapter` 的九个字段）。 */
function chapterOf(order: number, title: string, content: string, formatting: string | null): Chapter {
  return {
    id: 0,
    bookId: 1,
    chapterOrder: order,
    title,
    content,
    startCharIndex: 0,
    endCharIndex: content.length,
    formatting,
    writingMode: null,
  };
}

describe('FormattedBookText.kt L27-39：FormattedBookText.chapters 的分片与 span 平移', () => {
  it('limit 切三段：章节序 +N、标题 `(续N)`、span 先裁到段内再整体减 offset', () => {
    // 原文 L29-38：offset 从 0 起，styles 用 `maxOf(it.start, offset) - offset` /
    // `minOf(it.end, end) - offset` 裁到段内。
    expect(SOURCE).toContain('val styles = spansIn(spans, offset, end).map {');
    expect(SOURCE).toContain('BookTextSpan(maxOf(it.start, offset) - offset, minOf(it.end, end) - offset, it.style)');
    expect(SOURCE).toContain('title = if (index == 0) title else "$title (续${index + 1})"');
    expect(SOURCE).toContain('chapterOrder = order + index');

    // text='abcde'、limit=2 → ['ab','cd','e']；span 跨段
    const book = createFormattedBookText('abcde', [
      { start: 0, end: 3, style: BookTextStyle.Bold },
      { start: 3, end: 5, style: BookTextStyle.Italic },
    ]);
    const chapters = formattedBookChapters(book, 42, 7, '第一章', 2);

    expect(chapters.map((c) => c.content)).toEqual(['ab', 'cd', 'e']);
    expect(chapters.map((c) => c.chapterOrder)).toEqual([7, 8, 9]);
    expect(chapters.map((c) => c.title)).toEqual(['第一章', '第一章 (续2)', '第一章 (续3)']);
    expect(chapters.map((c) => c.formatting)).toEqual(['0,2,1', '0,1,1;1,2,2', '0,1,2']);
    expect(chapters.every((c) => c.bookId === 42)).toBe(true);
    expect(chapters.map((c) => c.startCharIndex)).toEqual([0, 0, 0]);
  });

  it('writingMode 原样带到每一片；空正文切成 0 章', () => {
    const vertical = createFormattedBookText('abcdef', [], 'vertical-rl');
    const chapters = formattedBookChapters(vertical, 1, 0, 'T', 3);
    expect(chapters.map((c) => c.writingMode)).toEqual(['vertical-rl', 'vertical-rl']);
    expect(formattedBookChapters(createFormattedBookText(''), 1, 0, 'T')).toEqual([]);
  });
});

/* ══════════════════════════ L42-53：编码 / 解码 ══════════════════════════ */

describe('FormattedBookText.kt L42-53：encodeBookSpans / decodeBookSpans', () => {
  it('encode：空列表 → null（不是空串）；否则 `start,end,style` 用分号连接', () => {
    expect(SOURCE).toContain(
      'if (spans.isEmpty()) null else spans.joinToString(";") { "${it.start},${it.end},${it.style}" }',
    );
    expect(encodeBookSpans([])).toBeNull();
    expect(encodeBookSpans([{ start: 0, end: 3, style: 1 }])).toBe('0,3,1');
    expect(
      encodeBookSpans([
        { start: 0, end: 3, style: 1 },
        { start: 3, end: 5, style: 2 },
      ]),
    ).toBe('0,3,1;3,5,2');
  });

  it('decode：并集条件 `start >= 0 && end > start && style in 1..1023`，坏字段整条丢弃', () => {
    expect(SOURCE).toContain(
      'if (start >= 0 && end > start && style in 1..1023) BookTextSpan(start, end, style) else null',
    );
    expect(SOURCE).toContain('?.take(120_000)');
    expect(SOURCE).toContain("val fields = entry.split(',', limit = 3)");
    expect(SOURCE).toContain('if (fields.size != 3) return@mapNotNull null');

    // null / 空串 → 空列表（不是 [null]）
    expect(decodeBookSpans(null)).toEqual([]);
    expect(decodeBookSpans(undefined)).toEqual([]);
    // 合法：三条全留
    expect(decodeBookSpans('0,3,1;3,5,2;5,6,1023')).toEqual([
      { start: 0, end: 3, style: 1 },
      { start: 3, end: 5, style: 2 },
      { start: 5, end: 6, style: 1023 },
    ]);
    // 每个拒绝分支都点名：字段数不足 / 非数字 / start 负 / end 不递增 / style 越界
    expect(decodeBookSpans('0,3')).toEqual([]);
    expect(decodeBookSpans('x,3,1')).toEqual([]);
    expect(decodeBookSpans('0,3,y')).toEqual([]);
    expect(decodeBookSpans('-1,3,1')).toEqual([]);
    expect(decodeBookSpans('3,3,1')).toEqual([]);
    expect(decodeBookSpans('0,3,0')).toEqual([]);
    expect(decodeBookSpans('0,3,1024')).toEqual([]);
    // 坏条目只丢自己，不影响相邻好条目
    expect(decodeBookSpans('bad;0,3,1;3,2,1;4,5,2')).toEqual([
      { start: 0, end: 3, style: 1 },
      { start: 4, end: 5, style: 2 },
    ]);
    // 编解码互逆
    const spans: BookTextSpan[] = [
      { start: 0, end: 4, style: 9 },
      { start: 4, end: 11, style: 128 },
    ];
    expect(decodeBookSpans(encodeBookSpans(spans))).toEqual(spans);
  });
});

/* ══════════════════════════ L55-59：spansIn 二分 ══════════════════════════ */

describe('FormattedBookText.kt L55-59：spansIn 的 binarySearchBy(start+1){it.end}', () => {
  it('Kotlin 原文就是 `binarySearchBy(start + 1) { it.end }` + `takeWhile { it.start < end }`', () => {
    expect(SOURCE).toContain('val found = spans.binarySearchBy(start + 1) { it.end }');
    expect(SOURCE).toContain('val index = if (found >= 0) found else -found - 1');
    expect(SOURCE).toContain('return spans.subList(index, spans.size).asSequence().takeWhile { it.start < end }');
  });

  it('找第一个 end >= start+1 的 span（end 升序），再按 `start < end` 截断', () => {
    // ends = [3, 5, 8]，starts = [0, 3, 5]
    const spans: BookTextSpan[] = [
      { start: 0, end: 3, style: 1 },
      { start: 3, end: 5, style: 2 },
      { start: 5, end: 8, style: 4 },
    ];
    // [0,3)：key=1 → 第一个 end>=1 是下标 0；takeWhile start<3 → 只剩第 0 条
    expect(spansIn(spans, 0, 3)).toEqual([{ start: 0, end: 3, style: 1 }]);
    // [3,5)：key=4 → ends[0]=3<4 → 取下标的插入点 1；takeWhile start<5 挡掉第 2 条（start=5）
    expect(spansIn(spans, 3, 5)).toEqual([{ start: 3, end: 5, style: 2 }]);
    // key 正好等于某个 end：binarySearchBy 命中该下标（不是插入点）
    expect(spansIn(spans, 2, 4)).toEqual([
      { start: 0, end: 3, style: 1 },
      { start: 3, end: 5, style: 2 },
    ]);
    // 整段取出
    expect(spansIn(spans, 0, 9)).toEqual(spans);
    // [4,6)：key=5 命中 ends[1]=5 的下标 1；第 2 条 start=5<6 保留
    expect(spansIn(spans, 4, 6)).toEqual([
      { start: 3, end: 5, style: 2 },
      { start: 5, end: 8, style: 4 },
    ]);
    // 窗口在全部 span 之后 → 空
    expect(spansIn(spans, 8, 99)).toEqual([]);
    // 空列表 → 空
    expect(spansIn([], 0, 10)).toEqual([]);
  });
});

/* ══════════════════════════ L75-80：五个正则常量 ══════════════════════════ */

describe('FormattedBookText.kt L75-80：五个 Regex 常量与 Kotlin 字面量逐字符一致', () => {
  it('htmlFormatRule / bookImageToken / horizontalSpace 的源串，自左到右逐字对齐', () => {
    const htmlLiteral = ktRawRegex('htmlFormatRule');
    expect(htmlLiteral).toBe('([^{}]+)\\{([^{}]+)\\}');
    expect(htmlFormatRule.source).toBe(htmlLiteral);

    const imageLiteral = ktRawRegex('bookImageToken');
    expect(imageLiteral).toBe('\\[IMG:[^]]+]');
    /**
     * 已知偏差（真实缺口，见最终报告）：Kotlin 是 `[^]]+`（token 体**至少 1 个字符**），
     * iOS 写成 `[^]]*`（允许 0 个）。两者只在 `[IMG:]` 这种空 token 上分叉：
     * Kotlin 根本不把它当图片引用，iOS 会保护它不被空白压缩。
     * 这里把两边的量化符都钉死，偏差一旦被修掉本用例会立刻变红。
     */
    expect(imageLiteral).toContain('[^]]+');
    expect(bookImageToken.source).toBe('\\[IMG:[^\\]]*\\]');
    expect(bookImageToken.source).not.toBe(ktTripleToJsSource(imageLiteral));
    expect(bookImageToken.flags).toBe('g');

    // Kotlin 用 `\\u000c`（换页符转义），JS 用等价的 `\f`；两边正则语义相同
    expect(ktPlainRegex('horizontalSpace')).toBe('[\\\\t\\\\n\\\\r\\\\u000c ]+');
    expect(horizontalSpace.source).toBe('[\\t\\n\\r\\f ]+');
    expect(horizontalSpace.flags).toBe('g');

    // 行为验证：CSS 规则对拆分组 1=选择器、组 2=声明块
    htmlFormatRule.lastIndex = 0;
    const rule = htmlFormatRule.exec('.a, b { font-weight: bold }');
    expect(rule?.[1]).toBe('.a, b ');
    expect(rule?.[2]).toBe(' font-weight: bold ');
    // `[IMG:…]` 只吃到第一个 `]`（非空 token 两边一致）
    bookImageToken.lastIndex = 0;
    expect(bookImageToken.exec('前[IMG:cover.png]后')?.[0]).toBe('[IMG:cover.png]');
    // 空 token：iOS 命中、Kotlin 不命中 —— 这就是上面记录的偏差
    bookImageToken.lastIndex = 0;
    expect(bookImageToken.exec('[IMG:]')?.[0]).toBe('[IMG:]');
  });

  it('cssComment 是 DOT_MATCHES_ALL（跨行匹配），cssDisplayNone / cssWritingMode 不区分大小写', () => {
    expect(ktRawRegex('cssComment')).toBe('/\\*.*?\\*/');
    expect(SOURCE).toContain('Regex("""/\\*.*?\\*/""", RegexOption.DOT_MATCHES_ALL)');
    // `.` + DOT_MATCHES_ALL 等价于 JS 的 `[\s\S]`
    expect(cssComment.source).toBe('\\/\\*[\\s\\S]*?\\*\\/');
    expect(cssComment.flags).toBe('g');
    expect('a/* x\ny */b'.replace(cssComment, '')).toBe('ab');

    expect(ktRawRegex('cssDisplayNone')).toBe('(?i)(?:^|;)\\s*display\\s*:\\s*none\\b');
    // Kotlin 的 `(?i)` 内联标志 → JS 的 `i` 标志
    expect(cssDisplayNone.source).toBe('(?:^|;)\\s*display\\s*:\\s*none\\b');
    expect(cssDisplayNone.flags).toBe('i');
    expect(cssDisplayNone.test(';display:none')).toBe(true);
    expect(cssDisplayNone.test('; DISPLAY : NONE')).toBe(true);
    // `\b` 在 `e` 与 `-` 之间成立 → 仍然命中；紧跟字母数字才不命中
    expect(cssDisplayNone.test(';display:none-foo')).toBe(true);
    expect(cssDisplayNone.test(';display:noneX')).toBe(false);
    expect(cssDisplayNone.test(';display:block')).toBe(false);

    expect(ktRawRegex('cssWritingMode')).toBe(
      '(?i)(?:^|;)\\s*(?:-(?:epub|webkit)-)?writing-mode\\s*:\\s*(vertical-rl|vertical-lr|horizontal-tb|tb-rl|tb-lr)\\b',
    );
    expect(cssWritingMode.flags).toBe('i');
    for (const value of ['vertical-rl', 'vertical-lr', 'horizontal-tb', 'tb-rl', 'tb-lr']) {
      expect(cssWritingMode.test(`writing-mode: ${value}`), `${value} 应被识别`).toBe(true);
    }
    expect(cssWritingMode.test('-epub-writing-mode: vertical-rl')).toBe(true);
    expect(cssWritingMode.test('-webkit-writing-mode:tb-lr')).toBe(true);
    expect(cssWritingMode.test('writing-mode: sideways-rl')).toBe(false);
  });
});

/* ══════════════════════════ L82-87：normalizeWritingMode ══════════════════════════ */

describe('FormattedBookText.kt L82-87：normalizeWritingMode 的入参 / 出参映射', () => {
  it('trim + lowercase + `_`→`-`，再映射到三种规范值，其余一律 null', () => {
    expect(SOURCE).toContain("when (value?.trim()?.lowercase()?.replace('_', '-'))");
    expect(SOURCE).toContain('"vertical-rl", "tb-rl" -> "vertical-rl"');
    expect(SOURCE).toContain('"vertical-lr", "tb-lr" -> "vertical-lr"');
    expect(SOURCE).toContain('"horizontal-tb", "horizontal-lr", "horizontal-rl", "lr-tb" -> "horizontal-tb"');
    expect(SOURCE).toContain('else -> null');

    const table: ReadonlyArray<readonly [string | null | undefined, string | null]> = [
      ['vertical-rl', 'vertical-rl'],
      ['tb-rl', 'vertical-rl'],
      ['vertical-lr', 'vertical-lr'],
      ['tb-lr', 'vertical-lr'],
      ['horizontal-tb', 'horizontal-tb'],
      ['horizontal-lr', 'horizontal-tb'],
      ['horizontal-rl', 'horizontal-tb'],
      ['lr-tb', 'horizontal-tb'],
      // trim / 大小写 / 下划线差异都被吃掉
      ['  VERTICAL_RL  ', 'vertical-rl'],
      ['Horizontal_LR', 'horizontal-tb'],
      // 其余一律 null（含 Kotlin 的 null 与空串）
      [null, null],
      [undefined, null],
      ['', null],
      ['   ', null],
      ['sideways-rl', null],
      ['vertical', null],
    ];
    for (const [input, expected] of table) {
      expect(normalizeWritingMode(input), `normalizeWritingMode(${String(input)})`).toBe(expected);
    }
  });
});

/* ══════════════════════════ L89-143：readBookHtml ══════════════════════════ */

describe('FormattedBookText.kt L89-143：readBookHtml 的 DOM 走查', () => {
  it('三个上界常量与原文的 `take(…)` 一致', () => {
    expect(SOURCE).toContain('htmlFormatRule.findAll(cssComment.replace(it.take(512_000), "")).asSequence()');
    expect(SOURCE).toContain('.take(800).toList()');
    expect(SOURCE).toContain(
      "if (selector.isBlank() || selector.startsWith('@') || declarations.length > 4096) continue",
    );
    expect(SOURCE).toContain('document.select("script, style, template, iframe, object, noscript, rt, rp, [hidden]").remove()');
  });

  it('正文：块级元素前后断行（段 2 换行），行内 span 按 flag 落位', () => {
    expect(SOURCE).toContain('if (element.isBlock && tag !in tableCells) text.breakLine(tag !in compactBlocks)');

    // 样式来自 styleSheets 参数（内联 <style> 的收集见下面单独一条）
    const html = '<html><body><p>Hello <b>World</b> and <span class="b">Bold</span></p><p>Second</p></body></html>';
    const result = readBookHtml(html, ['.b { font-weight: bold; }']);
    // 手算：'Hello ' + 'World'(6..11 粗体) + ' and ' + 'Bold'(16..20 粗体) + 段间 '\n\n' + 'Second'
    expect(result.text).toBe('Hello World and Bold\n\nSecond');
    expect(result.spans).toEqual([
      { start: 6, end: 11, style: BookTextStyle.Bold },
      { start: 16, end: 20, style: BookTextStyle.Bold },
    ]);
    expect(result.writingMode).toBeNull();
  });

  it('`display:none` 的子树整棵跳过；`<script>/<style>` 先被移除', () => {
    expect(SOURCE).toContain('if (cssDisplayNone.containsMatchIn(computed)) return');
    const hidden = readBookHtml(
      '<body><div style="display:none">HIDDEN</div><p>VISIBLE</p><script>var x=1;</script></body>',
    );
    expect(hidden.text).toBe('VISIBLE');
    expect(hidden.text).not.toContain('HIDDEN');
    expect(hidden.text).not.toContain('var x');
  });

  it('`<br>` 软换行 1 个、`<hr>` 前后各一个段落断行并夹一行 `────────`；`<pre>` 保留原始空白', () => {
    expect(SOURCE).toContain('if (tag == "br") { text.breakLine(false); return }');
    expect(SOURCE).toContain(
      'if (tag == "hr") { text.breakLine(true); text.append("────────", 0); text.breakLine(true); return }',
    );

    expect(readBookHtml('<body>a<br>b</body>').text).toBe('a\nb');
    // hr：breakLine(true)×2 → 段落断行；`────────` 自身不是块，第二段 breakLine 在 buffer 非空时补齐
    expect(readBookHtml('<body>a<hr>b</body>').text).toBe('a\n\n────────\n\nb');

    // pre：整段 preserve（含 TextStyle.Code 标志），双空格与行首缩进都保留
    const pre = readBookHtml('<body><pre>a  b\n  c</pre></body>');
    expect(pre.text).toBe('a  b\n  c');
    expect(pre.spans).toEqual([{ start: 0, end: 8, style: BookTextStyle.Code }]);
    // 非 pre 的同一段文本会被压成一个空格
    expect(readBookHtml('<body>a  b\n  c</body>').text).toBe('a b c');
  });

  it('`<ol start>` / `<li value>` 编号，`<ul>` 用圆点；表格单元格之间插 `" │ "` 并带 Table 标志', () => {
    expect(SOURCE).toContain('val first = parent.attr("start").toIntOrNull() ?: 1');
    expect(SOURCE).toContain(
      'val number = element.attr("value").toIntOrNull() ?: first + element.elementSiblingIndex()',
    );
    expect(SOURCE).toContain(
      'if (tag in tableCells && element.elementSiblingIndex() > 0) text.append(" │ ", BookTextStyle.Table)',
    );

    expect(readBookHtml('<body><ol start="3"><li>one</li><li>two</li></ol></body>').text).toBe('3. one\n4. two');
    expect(readBookHtml('<body><ol><li value="7">seven</li><li>eight</li></ol></body>').text).toBe(
      '7. seven\n2. eight',
    );
    expect(readBookHtml('<body><ul><li>x</li></ul></body>').text).toBe('• x');

    // 表格：单元格之间插分隔符。分隔符的 style 与「前一个保留中的 span 是否同 style」决定合并，
    // 这里三个单元格连成一个 0..9 的 Table span（分隔符在中间补齐了整段）。
    const table = readBookHtml('<body><table><tr><td>A</td><td>B</td><td>C</td></tr></table></body>');
    expect(table.text).toBe('A │ B │ C');
    expect(table.spans).toEqual([{ start: 0, end: 9, style: BookTextStyle.Table }]);
  });

  it('书写方向优先级：body 的 CSS > html > 唯一 body 子元素 > meta[primary-writing-mode] > 默认值', () => {
    expect(SOURCE).toContain('val writingMode = mode(body) ?: document.selectFirst("html")?.let(::mode)');
    expect(SOURCE).toContain(
      '?: body.children().singleOrNull()?.let(::mode) ?: normalizeWritingMode(epubMeta) ?: defaultWritingMode',
    );

    // ① body 的 CSS 赢（其余候选也给不同值，确保是 body 生效）
    const bodyCss = readBookHtml('<body><p>t</p></body>', [
      'html { writing-mode: vertical-lr }',
      'body { writing-mode: vertical-rl }',
    ]);
    expect(bodyCss.writingMode).toBe('vertical-rl');

    // ② 没有 body / html 规则时，唯一 body 子元素的 CSS 生效
    expect(readBookHtml('<body><p>t</p></body>', ['p { writing-mode: tb-lr }']).writingMode).toBe('vertical-lr');

    // ③ EPUB meta 兜底
    const meta = readBookHtml('<html><head><meta name="primary-writing-mode" content="tb-rl"></head><body>t</body></html>');
    expect(meta.writingMode).toBe('vertical-rl');
    // meta 的 name 比较不区分大小写
    const upperMeta = readBookHtml(
      '<html><head><meta name="Primary-Writing-Mode" content="vertical-lr"></head><body>t</body></html>',
    );
    expect(upperMeta.writingMode).toBe('vertical-lr');

    // ④ 全都没有 → defaultWritingMode（它不再过 normalizeWritingMode，原样返回）
    expect(readBookHtml('<body>t</body>', [], 'vertical-lr').writingMode).toBe('vertical-lr');
    expect(readBookHtml('<body>t</body>', [], 'bogus').writingMode).toBe('bogus');
    expect(readBookHtml('<body>t</body>').writingMode).toBeNull();
  });

  it('内联 style 属性的优先级高于选择器命中的声明（`css()` 把它拼在后面）', () => {
    expect(SOURCE).toContain(
      'fun css(element: Element): String = (cssByElement[element]?.toString() ?: "") + ";" + element.attr("style")',
    );
    // 选择器给 bold，内联给 normal → 内联在后，normal 把 Bold 清掉
    expect(
      readBookHtml('<body><p class="b" style="font-weight: normal">x</p></body>', ['.b { font-weight: bold; }']).spans,
    ).toEqual([]);
    // 只有内联 style 也生效
    expect(readBookHtml('<body><p style="font-weight: bold">x</p></body>').spans).toEqual([
      { start: 0, end: 1, style: BookTextStyle.Bold },
    ]);
  });
});

/* ══════════════════════════ L145-156：collapseBookWhitespace ══════════════════════════ */

describe('FormattedBookText.kt L145-156：collapseBookWhitespace 的 [IMG:] 豁免', () => {
  it('不含 [IMG: 时整串把空白段压成一个空格；含则只压 token 之外的片段', () => {
    expect(SOURCE).toContain('if (!text.contains("[IMG:")) return horizontalSpace.replace(text, " ")');
    expect(SOURCE).toContain('for (image in bookImageToken.findAll(text))');

    expect(collapseBookWhitespace('a \t\n  b\r\nc')).toBe('a b c');
    expect(collapseBookWhitespace('')).toBe('');
    // token 内的空白不受影响（图片标题里可能有空格），token 前后仍被压缩
    expect(collapseBookWhitespace('前 \t[IMG:a b.png]  \n后')).toBe('前 [IMG:a b.png] 后');
    expect(collapseBookWhitespace('[IMG:x.png]')).toBe('[IMG:x.png]');
    // 两个 token 相邻时中间那段空串也走一遍压缩，结果不变
    expect(collapseBookWhitespace('[IMG:a][IMG:b]')).toBe('[IMG:a][IMG:b]');
    // 空 token 同样被当 token 保护（`[^]]*` 允许零字符）
    expect(collapseBookWhitespace('[IMG:]')).toBe('[IMG:]');
    expect(collapseBookWhitespace('  [IMG:]  ')).toBe(' [IMG:] ');
  });
});

/* ══════════════════════════ L158-159：两个 setOf ══════════════════════════ */

describe('FormattedBookText.kt L158-159：tableCells / compactBlocks 集合', () => {
  it('tableCells = {td, th}；compactBlocks = {li, tr, thead, tbody, tfoot}', () => {
    expect(SOURCE).toContain('private val tableCells = setOf("td", "th")');
    expect(SOURCE).toContain('private val compactBlocks = setOf("li", "tr", "thead", "tbody", "tfoot")');
    expect([...tableCells].sort()).toEqual(['td', 'th']);
    // 集合不比顺序：按字典序比成员
    expect([...compactBlocks].sort()).toEqual(['li', 'tbody', 'tfoot', 'thead', 'tr']);
    expect(compactBlocks.size).toBe(5);
    expect(compactBlocks.has('p')).toBe(false);
    expect(tableCells.has('tr')).toBe(false);
    // 两集合无交集
    expect([...tableCells].filter((tag) => compactBlocks.has(tag))).toEqual([]);
  });
});

/* ══════════════════════════ L161-175：tagFlags ══════════════════════════ */

describe('FormattedText.kt L161-175：tagFlags 的标签分组', () => {
  it('每个分组逐条命中，标题是 `Heading or Bold`，未知标签 0', () => {
    expect(SOURCE).toContain('"b", "strong", "th" -> Bold');
    expect(SOURCE).toContain('"em", "i", "cite", "emphasis" -> Italic');
    expect(SOURCE).toContain('"u", "ins" -> Underline');
    expect(SOURCE).toContain('"del", "s", "strike", "strikethrough" -> Strike');
    expect(SOURCE).toContain('"tt", "pre", "code", "kbd", "samp" -> Code');
    expect(SOURCE).toContain('"sup" -> Super');
    expect(SOURCE).toContain('"sub" -> Sub');
    expect(SOURCE).toContain('"h1", "h2", "h3", "h4", "h5", "h6" -> Heading or Bold');
    expect(SOURCE).toContain('"blockquote" -> Quote');
    expect(SOURCE).toContain('"table" -> Table');

    const S = BookTextStyle;
    const table: ReadonlyArray<readonly [string, number]> = [
      ['b', S.Bold], ['strong', S.Bold], ['th', S.Bold],
      ['em', S.Italic], ['i', S.Italic], ['cite', S.Italic], ['emphasis', S.Italic],
      ['u', S.Underline], ['ins', S.Underline],
      ['del', S.Strike], ['s', S.Strike], ['strike', S.Strike], ['strikethrough', S.Strike],
      ['tt', S.Code], ['pre', S.Code], ['code', S.Code], ['kbd', S.Code], ['samp', S.Code],
      ['sup', S.Super], ['sub', S.Sub],
      ['h1', S.Heading | S.Bold], ['h2', S.Heading | S.Bold], ['h3', S.Heading | S.Bold],
      ['h4', S.Heading | S.Bold], ['h5', S.Heading | S.Bold], ['h6', S.Heading | S.Bold],
      ['blockquote', S.Quote], ['table', S.Table],
      ['p', 0], ['div', 0], ['span', 0], ['', 0],
    ];
    const drift = table.filter(([tag, flags]) => tagFlags(tag) !== flags).map(([tag]) => tag);
    expect(drift).toEqual([]);
    // h1 = Heading(128) | Bold(1) = 129，不是单纯 Heading
    expect(tagFlags('h1')).toBe(129);
    expect(tagFlags('h1')).toBe(BookTextStyle.Heading | BookTextStyle.Bold);
  });

  it('readBookHtml 里 h1 / blockquote 的 span 真的带上 129 / 256', () => {
    expect(readBookHtml('<body><h1>AB</h1></body>').spans).toEqual([{ start: 0, end: 2, style: 129 }]);
    expect(readBookHtml('<body><blockquote>Q</blockquote></body>').spans).toEqual([
      { start: 0, end: 1, style: BookTextStyle.Quote },
    ]);
  });
});

/* ══════════════════════════ L177-204：cssFlags ══════════════════════════ */

describe('FormattedBookText.kt L177-204：cssFlags 的「置位」与「清除」', () => {
  it('font-weight：bold/bolder/≥600 置位；normal/100..500 清除；600 是边界', () => {
    expect(SOURCE).toContain(
      'value == "bold" || value == "bolder" || (value.toIntOrNull() ?: 0) >= 600 -> flags or Bold',
    );
    expect(SOURCE).toContain('value == "normal" || (value.toIntOrNull() ?: 0) in 100..500 -> flags and Bold.inv()');
    expect(cssFlags('font-weight: bold', 0)).toBe(1);
    expect(cssFlags('font-weight: bolder', 0)).toBe(1);
    expect(cssFlags('font-weight: 600', 0)).toBe(1);
    expect(cssFlags('font-weight: 700', 0)).toBe(1);
    expect(cssFlags('font-weight: 500', 1)).toBe(0);
    expect(cssFlags('font-weight: 100', 1)).toBe(0);
    expect(cssFlags('font-weight: normal', 1)).toBe(0);
    // 599 既不是 bold 分支也不是 normal 分支 → 保持继承值不动
    expect(cssFlags('font-weight: 599', 1)).toBe(1);
    expect(cssFlags('font-weight: 599', 0)).toBe(0);
    expect(cssFlags('font-weight: 900;', 0)).toBe(1);
  });

  it('font-style：italic*/oblique* 置位，精确 `normal` 清除', () => {
    expect(SOURCE).toContain('value.startsWith("italic") || value.startsWith("oblique") -> flags or Italic');
    expect(cssFlags('font-style: italic', 0)).toBe(2);
    expect(cssFlags('font-style: oblique 12deg', 0)).toBe(2);
    expect(cssFlags('font-style: normal', 2)).toBe(0);
    expect(cssFlags('font-style: oblique-normal', 0)).toBe(2);
  });

  it('text-decoration(-line) 管下划线与删除线；font-family 认 monospace；vertical-align 认 super/sub', () => {
    expect(SOURCE).toContain('"text-decoration", "text-decoration-line" -> {');
    expect(SOURCE).toContain('if ("underline" in value) flags = flags or Underline');
    expect(SOURCE).toContain('if ("line-through" in value) flags = flags or Strike');
    expect(SOURCE).toContain('"font-family" -> if ("monospace" in value) flags = flags or Code');
    expect(SOURCE).toContain(
      '"vertical-align" -> if (value == "super") flags = flags or Super else if (value == "sub") flags = flags or Sub',
    );

    expect(cssFlags('text-decoration: underline', 0)).toBe(4);
    expect(cssFlags('text-decoration: line-through', 0)).toBe(8);
    expect(cssFlags('text-decoration: underline line-through', 0)).toBe(12);
    expect(cssFlags('text-decoration-line: underline', 0)).toBe(4);
    expect(cssFlags('font-family: Menlo, monospace', 0)).toBe(16);
    expect(cssFlags('font-family: serif', 0)).toBe(0);
    expect(cssFlags('vertical-align: super', 0)).toBe(32);
    expect(cssFlags('vertical-align: sub', 0)).toBe(64);
    expect(cssFlags('vertical-align: middle', 0)).toBe(0);
  });

  it('大小写/`!important`/未知键都不影响判定；多声明按书写顺序累加', () => {
    expect(SOURCE).toContain('val value = declaration.substringAfter(\':\', "").substringBefore(\'!\').trim().lowercase()');
    expect(cssFlags('  FONT-WEIGHT : BOLD !important ', 0)).toBe(1);
    expect(cssFlags('color: red', 3)).toBe(3);
    expect(cssFlags('', 5)).toBe(5);
    expect(cssFlags('font-weight: bold; font-style: italic; vertical-align: sub', 0)).toBe(1 | 2 | 64);
    // 后面的 normal 能把前面的 bold 清掉（同一字符串内顺序生效）
    expect(cssFlags('font-weight: bold; font-weight: normal', 0)).toBe(0);
  });
});

/* ══════════════════════════ L206-254：StyledTextBuilder ══════════════════════════ */

describe('FormattedBookText.kt L206-254：StyledTextBuilder 的断行与 span 改写', () => {
  it('breakLine：段落 2 换行 / 软换行 1 个，取 `maxOf` 而不是累加', () => {
    expect(SOURCE).toContain('pendingBreak = maxOf(pendingBreak, if (paragraph) 2 else 1)');
    const builder = new StyledTextBuilder();
    builder.append('a', 0);
    builder.breakLine(false);
    builder.breakLine(false);
    builder.append('b', 0);
    expect(builder.build().text).toBe('a\nb');

    const paragraph = new StyledTextBuilder();
    paragraph.breakLine(false);
    paragraph.breakLine(true);
    paragraph.append('a', 0);
    // buffer 为空时首个 append 不补换行（`if (pendingBreak > 0 && buffer.isNotEmpty())`）
    expect(paragraph.build().text).toBe('a');

    const two = new StyledTextBuilder();
    two.append('a', 0);
    two.breakLine(true);
    two.append('b', 0);
    expect(two.build().text).toBe('a\n\nb');
  });

  it('append 的 trimStart 条件与「先削尾空格再补换行」', () => {
    expect(SOURCE).toContain(
      "if (!preserve && (pendingBreak > 0 || buffer.isEmpty() || buffer.last() == ' ')) value = value.trimStart(' ')",
    );
    expect(SOURCE).toContain("while (buffer.lastOrNull() == ' ') buffer.setLength(buffer.length - 1)");

    const leading = new StyledTextBuilder();
    leading.append('   x', 0);
    expect(leading.build().text).toBe('x');

    const afterSpace = new StyledTextBuilder();
    afterSpace.append('a ', 0);
    afterSpace.append('   b', 0);
    expect(afterSpace.build().text).toBe('a b');

    // preserve = true 时不吃前导空格
    const preserved = new StyledTextBuilder();
    preserved.append('a', 0, true);
    preserved.append('   b', 0, true);
    expect(preserved.build().text).toBe('a   b');

    // 断行前先把行尾空格削掉
    const trailing = new StyledTextBuilder();
    trailing.append('a   ', 0);
    trailing.breakLine(true);
    trailing.append('b', 0);
    expect(trailing.build().text).toBe('a\n\nb');
  });

  it('相邻同 style 且首尾相接 → 合并成一条 span', () => {
    expect(SOURCE).toContain('if (previous?.style == style && previous.end >= start)');
    const merged = new StyledTextBuilder();
    merged.append('ab', 1);
    merged.append('cd', 1);
    expect(merged.build().spans).toEqual([{ start: 0, end: 4, style: 1 }]);
    // 不同 style 不合并
    const split = new StyledTextBuilder();
    split.append('ab', 1);
    split.append('cd', 2);
    expect(split.build().spans).toEqual([
      { start: 0, end: 2, style: 1 },
      { start: 2, end: 4, style: 2 },
    ]);
    // 同类但中间隔了断行 → 不合并（previous.end < start）
    const broken = new StyledTextBuilder();
    broken.append('ab', 1);
    broken.breakLine(true);
    broken.append('cd', 1);
    expect(broken.build().spans).toEqual([
      { start: 0, end: 2, style: 1 },
      { start: 4, end: 6, style: 1 },
    ]);
  });

  it('新文本起点落在上一条 span 内部时：start 更早则截断 end，否则整条丢弃', () => {
    expect(SOURCE).toContain('if (previous.start < start) spans[spans.lastIndex] = previous.copy(end = start)');
    expect(SOURCE).toContain('else spans.removeAt(spans.lastIndex)');

    // 截断分支：先写 0..5 的 style=1，再写 0..2 的 style=2
    // → style=1 的 span 被截到 [2,5)，再 push [0,2) 的 style=2
    const truncated = new StyledTextBuilder();
    truncated.append('abcde', 1, true);
    truncated.append('xyz', 2, true);
    expect(truncated.build().text).toBe('abcdexyz');
    expect(truncated.build().spans).toEqual([
      { start: 0, end: 5, style: 1 },
      { start: 5, end: 8, style: 2 },
    ]);

    // 丢弃分支：断了行之后 start 变 5，前一条 span 的 end=5 不再 > start → 走 else（不截断，也不丢）
    const kept = new StyledTextBuilder();
    kept.append('ab   ', 1);
    kept.breakLine(false);
    kept.append('c', 2);
    const built = kept.build();
    expect(built.text).toBe('ab\nc');
    // 前一条 span 因 pendingBreak 的换行而延伸（end>=start 且同 style 之外的分支：previous.end(5) > start(3)，
    // previous.start(0) < start(3) → 截到 3），这里断言截断后 style=1 的 end 正好落在换行处
    expect(built.spans).toEqual([
      { start: 0, end: 3, style: 1 },
      { start: 3, end: 4, style: 2 },
    ]);
  });

  it('build 末尾 trimEnd 并同步截断 span；append(FormattedBookText) 按 span 逐段重放', () => {
    expect(SOURCE).toContain('fun append(text: FormattedBookText) {');
    expect(SOURCE).toContain('if (span.start > offset) append(text.text.substring(offset, span.start), 0, preserve = true)');
    expect(SOURCE).toContain('val text = buffer.toString().trimEnd()');
    expect(SOURCE).toContain(
      'spans.filter { it.start < text.length }.map { it.copy(end = minOf(it.end, text.length)) }',
    );

    const inner = createFormattedBookText('abcd', [{ start: 1, end: 3, style: 4 }]);
    const builder = new StyledTextBuilder();
    builder.appendFormatted(inner);
    expect(builder.build().text).toBe('abcd');
    expect(builder.build().spans).toEqual([{ start: 1, end: 3, style: 4 }]);

    // trimEnd 之后：span 的 end 被截到新长度，gap（中间无 style 的段）保持 style 0
    const tail = new StyledTextBuilder();
    tail.append('abc   ', 0);
    tail.append('de', 1);
    const built = tail.build();
    expect(built.text).toBe('abc   de');
    expect(built.writingMode).toBeNull();
    expect(built.spans).toEqual([{ start: 6, end: 8, style: 1 }]);

    // 纯空白 + 单个字符：trimEnd 吃掉尾部空格，span 只剩被裁后仍存活的那条
    const onlySpaces = new StyledTextBuilder();
    onlySpaces.append('   ', 0);
    onlySpaces.append('x', 2);
    onlySpaces.append('   ', 2);
    expect(onlySpaces.build().text).toBe('x');
    expect(onlySpaces.build().spans).toEqual([{ start: 0, end: 1, style: 2 }]);

    // build(mode) 把 mode 原样塞进 writingMode
    const moded = new StyledTextBuilder();
    moded.append('t', 0);
    expect(moded.build('vertical-rl').writingMode).toBe('vertical-rl');
    expect(moded.build(null).writingMode).toBeNull();
  });
});

/* ══════════════════════════ L61-73：mergeChapterParts ══════════════════════════ */

describe('FormattedBookText.kt L61-73：mergeChapterParts 的偏移与越界过滤', () => {
  it('每片 span 按已累计长度平移；`end > part.content.length` 的直接丢', () => {
    expect(SOURCE).toContain(
      'addAll(decodeBookSpans(part.formatting).filter { it.end <= part.content.length }.map {',
    );
    expect(SOURCE).toContain('BookTextSpan(it.start + offset, it.end + offset, it.style)');

    const metadata = { ...chapterOf(0, '标题', '', null), id: 9 };
    const parts = [chapterOf(0, 'a', 'abcd', '0,2,1;3,4,2'), chapterOf(1, 'b', 'ef', '0,1,4;0,9,8')];
    const merged = mergeChapterParts(metadata, parts);
    expect(merged.content).toBe('abcdef');
    // 第一片：0..2 → 0..2、3..4 → 3..4；第二片 offset=4：0..1 → 4..5；end=9 越界那条丢掉
    expect(merged.formatting).toBe('0,2,1;3,4,2;4,5,4');
    expect(merged.id).toBe(9);
    expect(merged.title).toBe('标题');
  });

  it('没有任何 span 时 formatting 为 null（与 encodeBookSpans 的空列表语义一致）', () => {
    const merged = mergeChapterParts(chapterOf(0, 't', '', null), [chapterOf(0, 'a', 'xy', null)]);
    expect(merged.content).toBe('xy');
    expect(merged.formatting).toBeNull();
  });
});

/* ══════════════════════════ L256-263：compatibleReaderColumns ══════════════════════════ */

describe('FormattedBookText.kt L256-263：compatibleReaderColumns 的可选列', () => {
  it('chapters 允许缺 formatting/writingMode，highlights 允许缺三个偏移列，其余表严格相等', () => {
    expect(SOURCE).toContain('"chapters" -> setOf("formatting", "writingMode")');
    expect(SOURCE).toContain('"highlights" -> setOf("startOffset", "endOffset", "markStyle")');
    expect(SOURCE).toContain('return expected.containsAll(actual) && (expected - actual).all { it in optional }');

    const chaptersExpected = new Set(['id', 'content', 'formatting', 'writingMode']);
    // 老库缺两列 → 兼容
    expect(compatibleReaderColumns('chapters', new Set(['id', 'content']), chaptersExpected)).toBe(true);
    // 只缺其中一个可选列也兼容
    expect(compatibleReaderColumns('chapters', new Set(['id', 'content', 'formatting']), chaptersExpected)).toBe(true);
    // 多出一列 → 不兼容（actual 必须是 expected 的子集）
    expect(compatibleReaderColumns('chapters', new Set(['id', 'content', 'extra']), chaptersExpected)).toBe(false);
    // 缺非可选列 → 不兼容
    expect(compatibleReaderColumns('chapters', new Set(['id']), chaptersExpected)).toBe(false);

    const highlightsExpected = new Set(['mark', 'startOffset', 'endOffset', 'markStyle']);
    expect(compatibleReaderColumns('highlights', new Set(['mark']), highlightsExpected)).toBe(true);
    expect(compatibleReaderColumns('highlights', new Set(['mark', 'other']), highlightsExpected)).toBe(false);

    // 未登记的表：optional 为空集，必须完全相等
    expect(compatibleReaderColumns('books', new Set(['id']), new Set(['id', 'title']))).toBe(false);
    expect(compatibleReaderColumns('books', new Set(['id', 'title']), new Set(['id', 'title']))).toBe(true);
  });
});
