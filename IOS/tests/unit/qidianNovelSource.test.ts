import { describe, expect, it, vi } from 'vitest';
import { resolveComicSource } from '@core/comic/comicChapters';
import { QidianNovelSource } from '@core/source/impl/qidianNovelSource';
import { isNovelSource } from '@core/source/sourceCapabilities';
import { SourceManager } from '@core/source/sourceManager';
import type { HttpClient } from '@platform/interfaces';
import { registerAppBuiltinSources } from '@platform/sourceAssembly';

const id = '1047363518';
const title = '黑西游：冒名星君';
const base = 'https://m.qidian.com/';
const first = '875575002';
const paid = '945511653';

function page(pageData: unknown) {
  return '<script id="vite-plugin-ssr_pageContext" type="application/json">' +
    JSON.stringify({ pageContext: { pageProps: { pageData } } }) + '</script>';
}

function client(content: (url: URL) => string, redirect?: string): HttpClient {
  return { request: vi.fn(async (request) => ({
    url: redirect ?? request.url, status: 200, headers: { 'content-type': 'text/html;charset=utf-8' },
    body: new TextEncoder().encode(content(new URL(request.url))),
  })) };
}

function fixture(url: URL) {
  switch (url.pathname) {
    case '/search/': {
      if (url.searchParams.get('kw') !== title) throw new Error('Wrong query');
      const record = { bid: Number(id), bName: title, bAuth: '过水看娇', imgUrl: '//img.example/book.png', lastChapterName: '收费章节' };
      return page({ bookInfo: { records: [record, record] } });
    }
    case '/book/' + id + '/':
      return '<meta property="og:novel:book_name" content="' + title + '">' +
        '<meta property="og:novel:latest_chapter_name" content="收费章节">' +
        '<meta property="og:novel:update_time" content="2026-12-06 18:27:57">' +
        page({ bookInfo: { bookId: id, showWordsCnt: '267.35万' } });
    case '/book/' + id + '/catalog/':
      return page({ bookId: Number(id), chapterTotalCnt: 4, vs: [
        { vN: '正文卷', cs: [{ id: Number(first), sS: 1, cN: '开篇' }] },
        { vN: '第二卷', cs: [
          { id: paid, sS: 0, cN: '收费章节' }, { id: 33, cN: '未知权限' }, { id: 44, sS: '1', cN: '后记' },
        ] },
      ] });
    case '/chapter/' + id + '/' + first + '/':
      return page({ bookInfo: { bookId: id }, chapterInfo: { chapterId: Number(first), price: 0 } }) +
        '<div id="c-' + first + '"><p>第一段。</p><p>第二段。</p></div>';
    case '/chapter/' + id + '/' + paid + '/':
      return page({ chapterInfo: { chapterId: paid, price: 15, isBuy: 1 } }) +
        '<div id="c-' + paid + '"><p>订阅预览。</p></div>';
    default: throw new Error('Unexpected request');
  }
}

describe('Qidian public chapter integration', () => {
  it('registers in the app manager, resolves the online catalog and reads only public text', async () => {
    const manager = new SourceManager();
    const http = client(fixture);
    await registerAppBuiltinSources(manager, http);
    expect(http.request).not.toHaveBeenCalled();
    const source = manager.getSource('qidian');
    if (!(source instanceof QidianNovelSource)) throw new Error('Missing Qidian source');
    expect(isNovelSource(source)).toBe(true);
    expect(source.capabilities).toMatchObject({ supportOnlineText: true, supportDownload: false });
    expect(await source.search(title)).toMatchObject({ kind: 'success', data: [
      { id, title, author: '过水看娇', cover: 'https://img.example/book.png', novelInfo: { latestChapter: null } },
    ] });
    expect(await source.getDetail(id)).toMatchObject({ kind: 'success', data: {
      title, novelInfo: { latestChapter: null, updatedAt: '2026-12-06 18:27:57', wordCount: '267.35万' },
    } });
    const resolver = await resolveComicSource('qidian');
    expect(resolver?.supportOnlineText).toBe(true);
    const chapters = await resolver?.getChapters(id);
    expect(chapters).toMatchObject([
      { id: id + '/' + first, title: '开篇', volume: '正文卷', order: 0, external: false },
      { id: id + '/44', title: '后记', order: 1, external: false },
    ]);
    expect(await source.getChapterText(chapters![0]!.id)).toEqual({ kind: 'success', data: '第一段。\n\n第二段。' });
    expect((await source.getChapterText(id + '/' + paid)).kind).toBe('error');
    expect((await source.getDownloadInfo()).kind).toBe('error');
  });

  it('turns shared links into a canonical book detail without opening the paid chapter', async () => {
    const http = client(fixture);
    const source = new QidianNovelSource({ client: http });
    for (const url of ['https://book.qidian.com/info/' + id + '/', base + 'chapter/' + id + '/' + paid + '/']) {
      expect(await source.search(url)).toMatchObject({ kind: 'success', data: [{ id, title }] });
    }
    expect(http.request).toHaveBeenCalledTimes(2);
    expect(http.request).toHaveBeenCalledWith(expect.objectContaining({ url: await source.getShareUrl(id) }));
  });

  it.each([
    { bookId: 1, chapterTotalCnt: 0, vs: [] },
    { bookId: id, chapterTotalCnt: 1, vs: [] },
    { bookId: id, chapterTotalCnt: 2, vs: [{ cs: [{ id: first }, { id: first }] }] },
  ])('rejects a mismatched, partial or duplicate catalog', async (data) => {
    const source = new QidianNovelSource({ client: client(() => page(data)) });
    expect((await source.getChapters(id)).kind).toBe('error');
  });

  it.each([
    { chapterId: first }, { chapterId: first, price: null }, { chapterId: first, price: false },
    { chapterId: first, price: '' }, { chapterId: paid, price: 0 },
  ])('fails closed on unverified price or wrong chapter', async (chapterInfo) => {
    const source = new QidianNovelSource({ client: client(() => page({ chapterInfo }) +
      '<div id="c-' + first + '"><p>预览。</p></div>') });
    expect((await source.getChapterText(id + '/' + first)).kind).toBe('error');
  });

  it('rejects invalid IDs before sending and propagates cancellation', async () => {
    const http = client(fixture);
    const source = new QidianNovelSource({ client: http });
    expect((await source.getChapterText('1/2/../../../')).kind).toBe('error');
    expect((await source.search('https://m.qidian.com@other.example/book/1/')).kind).toBe('error');
    const controller = new AbortController();
    controller.abort();
    await expect(source.search(title, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(http.request).not.toHaveBeenCalled();
  });

  it('rejects off-site redirects and challenge or malformed pages', async () => {
    for (const http of [client(fixture, 'https://other.example/'), client(() => '<title>Access denied</title>'),
      client(() => '<script id="vite-plugin-ssr_pageContext">{</script>')]) {
      expect((await new QidianNovelSource({ client: http }).search(title)).kind).toBe('error');
    }
  });
});
