import { describe, expect, it } from 'vitest';
import { decodeBookSpans } from '../../src/core/data/formattedBookText';
import { parseFb2 } from '../../src/core/parser/fb2Parser';
import { splitHtmlIntoChapters } from '../../src/core/parser/mobiParser';

describe('splitHtmlIntoChapters', () => {
  it('按 pagebreak / hr 粗切并以 h1 标题命名', () => {
    const html = '<h1>第一章</h1><p>甲</p><hr /><h1>第二章</h1><p>乙</p>';
    const chapters = splitHtmlIntoChapters(html);
    // Kotlin quirk (MobiParser.kt L842-869): each heading is its OWN segment
    // carrying the title hint, and the body following it becomes a separate
    // hint-less segment titled 第 N 章. One `<h1>+<p>` pair therefore yields
    // TWO chapters on Android — the TS port reproduces that, test follows.
    expect(chapters).toHaveLength(4);
    expect(chapters[0]?.title).toBe('第一章');
    expect(chapters[0]?.content).toContain('第一章');
    expect(chapters[1]?.title).toBe('第 2 章');
    expect(chapters[1]?.content).toContain('甲');
    expect(chapters[2]?.title).toBe('第二章');
    expect(chapters[3]?.title).toBe('第 4 章');
    expect(chapters[3]?.content).toContain('乙');
  });

  it('mbp:pagebreak 也可作为切分点', () => {
    const html = '<p>前</p><mbp:pagebreak/><p>后</p>';
    const chapters = splitHtmlIntoChapters(html);
    expect(chapters).toHaveLength(2);
    expect(chapters[0]?.content).toContain('前');
    expect(chapters[1]?.content).toContain('后');
  });

  it('无标题段落回退为「未命名」默认章节名 第 N 章', () => {
    const chapters = splitHtmlIntoChapters('<p>正文一</p><hr /><p>正文二</p>');
    expect(chapters).toHaveLength(2);
    expect(chapters[0]?.title).toBe('第 1 章');
    expect(chapters[1]?.title).toBe('第 2 章');
    expect(chapters[0]?.content).toContain('正文一');
    expect(chapters[1]?.content).toContain('正文二');
  });

  it('标题标签清理标签与实体', () => {
    const chapters = splitHtmlIntoChapters('<h2>标题 &amp; 副题</h2><p>a &lt;b&gt; c&nbsp;d</p>');
    // Android: the <h2> segment is its own chapter (title from the hint),
    // the <p> segment is the body chapter titled 第 2 章.
    expect(chapters).toHaveLength(2);
    expect(chapters[0]?.title).toBe('标题 & 副题');
    expect(chapters[0]?.content).toContain('标题 & 副题');
    expect(chapters[1]?.title).toBe('第 2 章');
    // `readBookHtml` collapses `[\t\n\r\f ]+` but keeps `&nbsp;` as U+00A0 (jsoup +
    // FormattedBookText.kt:77 `horizontalSpace`), so the separator survives verbatim.
    expect(chapters[1]?.content).toContain('a <b> c\u00a0d');
  });

  it('正文 span / writing-mode 随章节带出', () => {
    // `readBookHtml` looks at body → html → the single body child for the mode, so the
    // wrapper lives inside the segment (fragments are parsed on their own, as on Android).
    const chapters = splitHtmlIntoChapters(
      '<div style="writing-mode: vertical-rl"><p><b>粗</b>体</p></div>',
    );
    expect(chapters).toHaveLength(1);
    expect(chapters[0]?.formatting).not.toBeNull();
    expect(chapters[0]?.writingMode).toBe('vertical-rl');
    expect(decodeBookSpans(chapters[0]?.formatting)).toContainEqual({ start: 0, end: 1, style: 1 });
  });

  it('单章超过 5000 字时按 5000 字拆分为「第 N 部分」', () => {
    const content = '字'.repeat(12_000);
    const chapters = splitHtmlIntoChapters(`<p>${content}</p>`);
    expect(chapters.length).toBe(3);
    expect(chapters[0]?.title).toBe('第 1 部分');
    expect(chapters[1]?.title).toBe('第 2 部分');
    expect(chapters[0]?.content.length).toBe(5_000);
    expect(chapters[2]?.content.length).toBe(2_000);
  });

  it('超大章节按 30000 字拆分并追加 (续N)', () => {
    const content = '字'.repeat(70_000);
    const chapters = splitHtmlIntoChapters(`<h1>超长</h1><p>${content}</p>`);
    // Android: the <h1> segment is a chapter of its own; the 70000-char
    // paragraph is a separate chapter split into 30000/30000/10000 parts.
    expect(chapters.length).toBe(4);
    expect(chapters[0]?.title).toBe('超长');
    expect(chapters[0]?.content).toContain('超长');
    expect(chapters[1]?.title).toBe('第 2 章');
    expect(chapters[2]?.title).toBe('第 2 章 (续2)');
    expect(chapters[3]?.title).toBe('第 2 章 (续3)');
    expect(chapters[1]?.content.length).toBe(30_000);
    expect(chapters[3]?.content.length).toBe(10_000);
  });

  it('空白输入返回空数组', () => {
    expect(splitHtmlIntoChapters('')).toEqual([]);
    expect(splitHtmlIntoChapters('   \n  ')).toEqual([]);
  });
});

describe('parseFb2 富文本', () => {
  const xml = `<?xml version="1.0" encoding="utf-8"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">
<description><title-info><book-title>书名</book-title><author><first-name>甲</first-name></author></title-info></description>
<body>
<section>
<title><p>第一章</p></title>
<p>普通 <emphasis>斜体</emphasis> 结尾</p>
<subtitle>小标题</subtitle>
<v>诗句</v>
<image l:href="#pic1"/>
</section>
<section><title><p>第二章</p></title><p>没有格式</p></section>
</body>
</FictionBook>`;

  it('section 走 StyledTextBuilder + readBookHtml，带出 span 与章节边界', () => {
    const parsed = parseFb2(new TextEncoder().encode(xml), 'x.fb2');
    expect(parsed.chapters).toHaveLength(2);
    expect(parsed.chapters[0]?.title).toBe('第一章');
    expect(parsed.chapters[1]?.title).toBe('第二章');
    const first = parsed.chapters[0];
    expect(first?.content).toContain('普通 斜体 结尾');
    expect(first?.content).toContain('小标题');
    expect(first?.content).toContain('诗句');
    // `emphasis` = Italic(2)，且 title 段落不会重复进入正文
    expect(decodeBookSpans(first?.formatting)).toContainEqual({ start: 3, end: 5, style: 2 });
    expect(first?.content).not.toContain('第一章');
  });

  it('每个 section 只收自己直属的块元素（嵌套 section 不重复）', () => {
    const nested = `<FictionBook><body><section><title><p>外</p></title><p>父段</p>
<section><title><p>内</p></title><p>子段</p></section></section></body></FictionBook>`;
    const parsed = parseFb2(new TextEncoder().encode(nested), 'n.fb2');
    // Android 的 sections 是 body.select("section")（含嵌套），父段只归属于外层 section。
    expect(parsed.chapters.map((c) => c.content)).toEqual(['父段', '子段']);
  });

  it('内嵌图片占位符仍在正文里（保留 <image l:href>）', () => {
    const png =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const withImage = `<FictionBook xmlns:l="http://www.w3.org/1999/xlink"><body><section><title><p>图</p></title><p>前</p>
<image l:href="#pic1"/><p>后</p></section></body>
<binary id="pic1" content-type="image/png">${png}</binary></FictionBook>`;
    const parsed = parseFb2(new TextEncoder().encode(withImage), 'i.fb2');
    expect(parsed.binaryImages).toHaveLength(1);
    expect(parsed.chapters[0]?.content).toContain('[IMG:pic1|1|1]');
    expect(parsed.chapters[0]?.content).toContain('前');
    expect(parsed.chapters[0]?.content).toContain('后');
  });
});
