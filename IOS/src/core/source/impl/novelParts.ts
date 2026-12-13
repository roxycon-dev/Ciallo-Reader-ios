import { HtmlElement, HtmlTextNode } from '../zlibrary/parser/htmlDocument';
import { ParseError } from '../sourceException';

export type NovelPart = { kind: 'text'; value: string; isHeading?: boolean } | { kind: 'image'; url: string };
export function hasMissingNovelContent(text: string): boolean {
  return ['内容加载失败', '內容加載失敗', '本章节内容正在手打中', '本章暂无正文', '章节内容缺失', '本章尚未翻译', '本章中文译文尚未齐全', '内容还在处理中', '內容還在處理中', '内容正在处理中', '內容正在處理中',
    '内容正在获取中', '內容正在獲取中', '内容加载中', '內容加載中'].some((marker) => text.includes(marker));
}
export function validateNovelParts(parts: NovelPart[]): void {
  if (!parts.length) throw new ParseError('源站章节为空');
  for (const part of parts) {
    if (part.kind !== 'text') continue;
    // A preview can contain real paragraphs before the access prompt. Reject the
    // whole chapter, including when restored from a checkpoint, without retrying.
    if (/^\s*(?:本章已(?:锁定|鎖定)|(?:请|請)?(?:先)?(?:订阅|訂閱|购买|購買)本章)/m.test(part.value)) {
      throw new ParseError('此章含非公开正文，未保存试读片段');
    }
    if (hasMissingNovelContent(part.value)) throw new ParseError('章节内容缺失，未保存该章');
    if ([...part.value].some((c) => c === '\uFFFD' || c === '\u0000' || /[\uE000-\uF8FF]/u.test(c) || c.codePointAt(0)! < 32 && !/\s/u.test(c))) {
      throw new ParseError('正文包含乱码或加密字形，未保存损坏文本');
    }
  }
}
/** Keep inline text, block boundaries and images in their original reading order. */
export function extractNovelParts(root: HtmlElement, baseUrl: string, huaben = false): NovelPart[] {
  const parts: NovelPart[] = []; let line = '', inHeading = false;
  const flush = (): void => {
    if (line.trim()) parts.push({ kind: 'text', value: line.trim(), ...(inHeading && { isHeading: true }) });
    line = '';
  };
  const block = new Set(['p', 'div', 'section', 'article', 'blockquote', 'li', 'ul', 'ol', 'table', 'tr']);
  const walk = (node: HtmlElement | { kind: string }): void => {
    if (node instanceof HtmlTextNode) { line += node.data; return; }
    if (!(node instanceof HtmlElement)) return;
    if (['script', 'style', 'noscript', 'ins', 'iframe'].includes(node.tagName) || node.id() === 'ad' || huaben && node.classNames().some((c) => ['avatar', 'num', 'passage-cosplay-preview'].includes(c))) return;
    if (['canvas', 'svg', 'video', 'audio'].includes(node.tagName)) throw new ParseError('章节包含尚不支持的正文格式，未生成残缺下载');
    if (node.tagName === 'br') { flush(); return; }
    if (node.tagName === 'img') {
      flush(); const raw = ['data-original', 'data-src', 'src'].map((key) => node.attr(key)).find(Boolean);
      let url: URL; try { if (!raw) throw new Error(); url = new URL(raw, baseUrl); } catch { throw new ParseError('插图地址不可用'); }
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new ParseError('插图地址不可用');
      parts.push({ kind: 'image', url: url.toString() }); return;
    }
    const heading = /^h[1-6]$/.test(node.tagName);
    const boundary = heading || block.has(node.tagName);
    const previous = inHeading;
    if (boundary) flush();
    if (heading) inHeading = true;
    for (const child of node.childNodes) walk(child);
    if (boundary) flush();
    inHeading = previous;
  };
  walk(root); flush(); validateNovelParts(parts); return parts;
}
