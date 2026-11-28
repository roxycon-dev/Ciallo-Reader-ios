/**
 * `ReaderDictionaryStore.kt` L338 的 `Jsoup.parse(text).wholeText().trim()` → 本文件。
 *
 * jsoup 的 `Element.wholeText()` 只收集 **TextNode** 的原始数据（不插块级空格、
 * 不做空白归一、跳过 `<script>`/`<style>` 的 DataNode），所以不能直接用
 * `Element.text()`（后者会归一空白并在块边界插空格）。StarDict 的 `g`/`h`/`x`
 * 字段是 HTML 片段，取纯文本时必须保持这个差异。
 */
import {
  HtmlDataNode,
  HtmlElement,
  HtmlTextNode,
  parseHtmlDocument,
  type HtmlChildNode,
} from '@core/source/zlibrary/parser/htmlDocument';

/** `Element.wholeText()`。 */
export function wholeText(root: HtmlElement): string {
  let acc = '';
  const walk = (node: HtmlElement | HtmlChildNode): void => {
    if (node instanceof HtmlTextNode) {
      acc += node.data;
      return;
    }
    if (node instanceof HtmlElement) {
      for (const child of node.childNodes) walk(child);
      return;
    }
    // HtmlDataNode / HtmlCommentNode / HtmlDoctypeNode 都不贡献文本
    void HtmlDataNode;
  };
  walk(root);
  return acc;
}

/** `Jsoup.parse(html).wholeText().trim()`。 */
export function decodeMobiTextHtml(html: string): string {
  if (html.trim() === '') return '';
  return wholeText(parseHtmlDocument(html)).trim();
}
