import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWebMockPlatform } from '@platform/web-mock';
import { installLibraryContentServices } from '@platform/libraryContentServices';
import { BookRepository } from '@core/library/bookRepository';
import { openAppDatabase } from '@core/db/openDatabase';
import { ComicSource } from '@core/source/comicSource';
import { SourceManager } from '@core/source/sourceManager';
import { SourceResult } from '@core/source/sourceResult';
import { ParseError } from '@core/source/sourceException';
import { createSourceCapabilities } from '@core/source/sourceCapabilities';
import { createSearchBook } from '@core/source/searchBook';
import { createComicChapter } from '@core/source/comicChapter';
import { JsImageProcessor } from '@core/source/js/jsImageProcessor';
import type { LibraryRuntime } from '@core/library/libraryRuntime';
import type { HttpResponse } from '@platform/interfaces';

/**
 * Android 1.6.9 `ComicLocalImporter.kt:221-223`:
 *   `bytes = JsImageProcessor.transform(fetchUrl, bytes, imageScope) ?: bytes`
 *
 * A valid, already-downloaded page must survive a null transform result. The real
 * `JsImageProcessor.transform` contract already answers `null` for "no transform" and
 * for "the transform failed" (Kotlin `catch { null }`), so the assembled platform hook
 * must pass that `null` through to the importer's `?? bytes` instead of raising.
 */

/** A real, decodable JPEG page (480×720) — the raw bytes a source would serve. */
const pageBytes = new Uint8Array(readFileSync(resolve('tests/port/comic/fixtures/comic/baseline.jpg')));
const PAGE_URL = 'https://images.example/1.png';
const book = createSearchBook({ id: 'work', sourceId: 'transform-source', title: '变换回退验收', author: '作者', format: 'comic' });
const chapter = createComicChapter({ id: 'chapter', title: '第一话' });

class Source extends ComicSource {
  id = book.sourceId; name = '变换回退源';
  capabilities = createSourceCapabilities({ supportComic: true, supportDownload: true });
  async search() { return SourceResult.Success([book]); }
  async getDetail() { return SourceResult.Success(book); }
  async getDownloadInfo() { return SourceResult.Error(new ParseError('使用章节下载')); }
  async login() { return SourceResult.Success(true); }
  async logout() {}
  async isLoggedIn() { return true; }
  async getChapters() { return SourceResult.Success([chapter]); }
  async getChapterImages() { return SourceResult.Success([PAGE_URL]); }
}

async function assembled(body: Uint8Array) {
  const platform = createWebMockPlatform();
  await openAppDatabase({ db: platform.db });
  const repository = new BookRepository(platform.db);
  const sourceManager = new SourceManager();
  await sourceManager.registerSource(new Source());
  const runtime: Pick<LibraryRuntime, 'sourceManager' | 'comicDownloads' | 'shareHelper'> =
    { sourceManager, comicDownloads: null, shareHelper: null };
  await installLibraryContentServices(platform, runtime, repository, vi.fn(async () => {}));
  platform.http.request = vi.fn(async (request): Promise<HttpResponse> =>
    ({ status: 200, url: request.url, headers: {}, body }));
  return { platform, repository, downloads: runtime.comicDownloads! };
}

async function run(platformState: Awaited<ReturnType<typeof assembled>>) {
  const { downloads } = platformState;
  downloads.start(book, chapter, new Source());
  await downloads.whenIdle();
  await vi.waitFor(() => expect([...downloads.tasks().values()][0]?.status).toBe('SUCCESS'));
  await downloads.flush();
  const stored = (await platformState.repository.getAllBooks())[0]!;
  const pages = await platformState.repository.listChapters(stored.id!);
  return { tasks: [...downloads.tasks().values()], stored, pages };
}

afterEach(() => { JsImageProcessor.clear(); vi.restoreAllMocks(); });

describe('assembled comic importer keeps downloaded bytes when the image transform fails', () => {
  it('stores the original page when a registered transform returns null', async () => {
    const engine = vi.fn(async () => null);
    JsImageProcessor.register(PAGE_URL, { transformImageBlocking: engine }, 'modifyImage()', null);
    const state = await assembled(pageBytes);
    const { tasks, pages } = await run(state);
    expect(engine).toHaveBeenCalledOnce();
    expect(tasks[0]).toMatchObject({ status: 'SUCCESS', error: null });
    expect(pages).toHaveLength(1);
    expect(await state.platform.fs.readFile(pages[0]!.content)).toEqual(pageBytes);
  });

  it('stores the original page when the transform engine throws', async () => {
    const engine = vi.fn(async () => { throw new Error('js engine crashed'); });
    JsImageProcessor.register(PAGE_URL, { transformImageBlocking: engine }, 'modifyImage()', null);
    const state = await assembled(pageBytes);
    const { tasks, pages } = await run(state);
    expect(engine).toHaveBeenCalledOnce();
    expect(tasks[0]).toMatchObject({ status: 'SUCCESS', error: null });
    expect(await state.platform.fs.readFile(pages[0]!.content)).toEqual(pageBytes);
  });

  it('still fails the page when the downloaded bytes are not a decodable image', async () => {
    const garbage = new TextEncoder().encode('<html>not an image</html>');
    const state = await assembled(garbage);
    const { downloads } = state;
    downloads.start(book, chapter, new Source());
    await downloads.whenIdle();
    await vi.waitFor(() => expect([...downloads.tasks().values()][0]?.status).toBe('FAILED'));
    // Image validation is untouched: the undecodable page fails, is retried once, and the
    // chapter reports the aggregate failure exactly like Android.
    expect([...downloads.tasks().values()][0]?.error)
      .toBe('第 1/1 页多次重试后仍下载失败，请检查网络后重试');
    expect(await state.repository.getAllBooks()).toEqual([]);
  });

  it('still rejects a page URL outside the source transport boundary', async () => {
    const state = await assembled(pageBytes);
    const network = vi.mocked(state.platform.http.request);
    network.mockClear();
    class PrivateSource extends Source {
      override async getChapterImages() { return SourceResult.Success(['http://127.0.0.1/page.jpg']); }
    }
    const { downloads } = state;
    downloads.start(book, chapter, new PrivateSource());
    await downloads.whenIdle();
    // The blocked URL costs the same 3-attempt backoff the importer already applies.
    await vi.waitFor(() => expect([...downloads.tasks().values()][0]?.status).toBe('FAILED'), { timeout: 15_000 });
    expect(network).not.toHaveBeenCalled();
    expect(await state.repository.getAllBooks()).toEqual([]);
  });
});
