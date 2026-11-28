import { Capacitor, registerPlugin } from '@capacitor/core';
import type { BookRepository } from '@core/library/bookRepository';
import type { BookRow } from '@core/library/bookTypes';

/**
 * `ReaderDocuments.renderPdf` 的返回形状，逐字对齐 Swift
 * （`ReaderDocumentsPlugin.swift:424-425`）。
 *
 * `title` / `author` 是 `string`，**不是** `string | null`：原生在没有元数据时 resolve 空串
 * （`attributes[...] as? String ?? ""`）。这里曾按可空声明，于是「原生给了空串」被写成
 * 「可能是 null」——两种缺失语义混在一起，调用方无法区分。现在按原样声明，
 * 空串的回落（用文件名当标题）留在下面的 `||` 里，属于**明确的**展示取舍。
 */
interface PdfDocuments {
  renderPdf(options: { path: string }): Promise<{ pages: string[]; title: string; author: string }>;
}
export async function importPdfBook(path: string, fileName: string, repo: Pick<BookRepository, 'insertBookWithChapters'>, track: (pages: string[]) => void = () => {}): Promise<BookRow> {
  if (!Capacitor.isNativePlatform()) throw new Error('PDF 逐页渲染请在 iOS 应用中导入。');
  const result = await registerPlugin<PdfDocuments>('ReaderDocuments').renderPdf({ path });
  track(result.pages);
  if (!result.pages.length) throw new Error('PDF 没有可阅读的页面');
  return repo.insertBookWithChapters({ title: result.title || fileName.replace(/\.pdf$/i, ''), author: result.author || '未知作者',
    filePath: path.slice(0, path.lastIndexOf('/')) + '/pdf-pages', coverUri: result.pages[0]!, category: '默认',
    currentChapterIndex: 0, scrollOffset: 0, isFinished: 0, totalChapters: result.pages.length,
    contentType: 'COMIC', addedTime: Date.now(), lastReadTime: 0, sourceId: null, comicId: null },
  result.pages.map((content, index) => ({ bookId: 0, chapterOrder: index, title: `第 ${index + 1} 页`, content, startCharIndex: 0, endCharIndex: 0 })));
}
