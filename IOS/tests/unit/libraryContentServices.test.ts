import { describe, expect, it, vi } from 'vitest';
import { encode } from 'fast-png';
import { unzipSync } from 'fflate';
import { createWebMockPlatform } from '@platform/web-mock';
import { installLibraryContentServices } from '@platform/libraryContentServices';
import { writeComicZip } from '@platform/bookSharing';
import { BookRepository } from '@core/library/bookRepository';
import { openAppDatabase } from '@core/db/openDatabase';
import { ComicSource } from '@core/source/comicSource';
import { SourceManager } from '@core/source/sourceManager';
import { SourceResult } from '@core/source/sourceResult';
import { ParseError } from '@core/source/sourceException';
import { createSourceCapabilities } from '@core/source/sourceCapabilities';
import { createSearchBook } from '@core/source/searchBook';
import { createComicChapter } from '@core/source/comicChapter';
import type { LibraryRuntime } from '@core/library/libraryRuntime';
import type { HttpResponse } from '@platform/interfaces';
import { DownloadTaskRepository } from '@core/download/downloadTaskRepository';
import { comicDownloadTaskId } from '@core/library/libraryComicDownload';

const image = encode({ width: 2, height: 2, channels: 4, depth: 8, data: new Uint8Array(16).fill(255) });
const book = createSearchBook({ id: 'work', sourceId: 'real-download', title: '离线验收', author: '作者', format: 'comic' });
const chapter = createComicChapter({ id: 'chapter', title: '第一话' });
class Source extends ComicSource {
  id = book.sourceId; name = '下载验收源';
  capabilities = createSourceCapabilities({ supportComic: true, supportDownload: true });
  async search() { return SourceResult.Success([book]); }
  async getDetail() { return SourceResult.Success(book); }
  async getDownloadInfo() { return SourceResult.Error(new ParseError('使用章节下载')); }
  async login() { return SourceResult.Success(true); }
  async logout() {}
  async isLoggedIn() { return true; }
  async getChapters() { return SourceResult.Success([chapter]); }
  async getChapterImages() { return SourceResult.Success(['https://images.example/1.png', 'https://images.example/2.png']); }
  override async getChapterImageHeaders() { return { 'https://images.example/1.png': { Referer: 'https://source.example/' } }; }
}
async function fixture(prepare?: (platform: ReturnType<typeof createWebMockPlatform>) => Promise<void>) {
  const platform = createWebMockPlatform(); await openAppDatabase({ db: platform.db });
  await prepare?.(platform);
  const repository = new BookRepository(platform.db); const source = new Source();
  const sourceManager = new SourceManager(); await sourceManager.registerSource(source);
  const runtime: Pick<LibraryRuntime, 'sourceManager' | 'comicDownloads' | 'shareHelper'> = { sourceManager, comicDownloads: null, shareHelper: null };
  const reload = vi.fn(async () => {});
  await installLibraryContentServices(platform, runtime, repository, reload);
  return { platform, repository, runtime, source, reload };
}
function response(url: string): HttpResponse { return { status: 200, url, headers: {}, body: image }; }

describe('production comic downloads and file sharing', () => {
  it('downloads real page bytes, commits a readable shelf book, and preserves source headers', async () => {
    const { platform, runtime, repository, source, reload } = await fixture();
    const network = vi.fn(async (request) => response(request.url)); platform.http.request = network;
    const downloads = runtime.comicDownloads!; downloads.start(book, chapter, source);
    await downloads.whenIdle();
    await vi.waitFor(() => expect([...downloads.tasks().values()][0]?.status).toBe('SUCCESS'));
    await downloads.flush();
    const stored = (await repository.getAllBooks())[0]!;
    expect(stored.contentType).toBe('COMIC'); expect(stored.sourceId).toBe(source.id);
    const pages = await repository.listChapters(stored.id!); expect(pages).toHaveLength(2);
    expect(await platform.fs.readFile(pages[0]!.content)).toEqual(image);
    expect(network.mock.calls.find(([request]) => request.url.endsWith('/1.png'))?.[0].headers?.['Referer']).toBe('https://source.example/');
    expect(reload).toHaveBeenCalled();
    const row = await new DownloadTaskRepository(platform.db).getTask(comicDownloadTaskId(book, chapter.id));
    expect(row).toMatchObject({ format: 'comic', status: 'COMPLETED', progress: 1, filePath: stored.filePath });
    expect(JSON.parse(row!.downloadUrl)).toMatchObject({ status: 'SUCCESS', chapter: { id: chapter.id } });
    expect(await platform.fs.exists('comic_download_tasks.json')).toBe(false);
    downloads.cancel(chapter.id, book);
    await downloads.whenIdle();
    expect(await new DownloadTaskRepository(platform.db).getTask(comicDownloadTaskId(book, chapter.id))).toBeNull();
    expect(await repository.getAllBooks()).toEqual([stored]);
    expect(await platform.fs.readFile(pages[0]!.content)).toEqual(image);
  });

  it('reopens a paused task and reuses completed pages without accepting a late book commit', async () => {
    const { platform, runtime, repository, source, reload } = await fixture();
    const pending: Array<() => void> = [];
    platform.http.request = (request) => request.url.endsWith('/1.png') ? Promise.resolve(response(request.url))
      : new Promise((resolve) => pending.push(() => resolve(response(request.url))));
    const downloads = runtime.comicDownloads!; downloads.start(book, chapter, source); await downloads.whenIdle();
    await vi.waitFor(() => expect(pending).toHaveLength(1));
    await vi.waitFor(() => expect([...downloads.tasks().values()][0]?.progress).toBe(0.5));
    downloads.pause(chapter.id, book); await downloads.whenIdle();
    expect([...downloads.tasks().values()][0]?.status).toBe('PAUSED');
    for (const resolve of pending) resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(await repository.getAllBooks()).toEqual([]);
    const reopened = { ...runtime, comicDownloads: null } as Pick<LibraryRuntime, 'sourceManager' | 'comicDownloads' | 'shareHelper'>;
    await installLibraryContentServices(platform, reopened, repository, reload);
    const restored = reopened.comicDownloads!;
    expect([...restored.tasks().values()][0]).toMatchObject({ status: 'PAUSED', progress: 0.5 });
    const network = vi.fn(async (request) => response(request.url)); platform.http.request = network;
    restored.start(book, chapter, source); await restored.whenIdle();
    await vi.waitFor(() => expect([...restored.tasks().values()][0]?.status).toBe('SUCCESS'));
    await restored.flush();
    expect(network.mock.calls.map(([request]) => request.url)).toEqual(['https://images.example/2.png']);
    expect(await repository.getAllBooks()).toHaveLength(1);
  });

  it('migrates the legacy file once and keeps novel rows and cancelled state across another reopen', async () => {
    const legacyPath = 'comic_download_tasks.json';
    const alreadyMigrated = { ...chapter, id: 'existing', title: '已迁移章节' };
    const existingId = comicDownloadTaskId(book, alreadyMigrated.id);
    const { platform, repository, runtime, reload } = await fixture(async (platform) => {
      await platform.fs.writeFile(legacyPath, new TextEncoder().encode(JSON.stringify([
        { book, chapter, status: 'PAUSED', progress: 0.25, error: '' },
        { book, chapter: alreadyMigrated, status: 'PAUSED', progress: 0.1, error: '' },
      ])));
      const originalDelete = platform.fs.delete.bind(platform.fs);
      platform.fs.delete = (path) => path === legacyPath ? Promise.reject(new Error('simulated interrupted cleanup')) : originalDelete(path);
      const stored = new DownloadTaskRepository(platform.db);
      await stored.insertTask({
        id: 'novel:other', sourceId: 'novel-source', title: '另一部书', author: '', coverUrl: null,
        downloadUrl: 'https://books.example/example.epub', format: 'epub', status: 'PAUSED',
        downloadedBytes: 48, totalBytes: 96, filePath: 'downloads/other.epub', errorMessage: null, updatedAt: 1,
      });
      await stored.insertTask({
        id: existingId, sourceId: book.sourceId, title: book.title, author: book.author, coverUrl: book.cover,
        downloadUrl: JSON.stringify({ book, chapter: alreadyMigrated, status: 'PAUSED', progress: 0.9, error: '' }),
        format: 'comic', status: 'PAUSED', progress: 0.9, downloadedBytes: 0, totalBytes: 0,
        filePath: 'comics_existing', errorMessage: null, updatedAt: 2,
      });
    });
    const tasks = new DownloadTaskRepository(platform.db);
    expect(await platform.fs.exists(legacyPath)).toBe(true);
    expect(await tasks.getTask(comicDownloadTaskId(book, chapter.id))).toMatchObject({ format: 'comic', status: 'PAUSED', progress: 0.25 });
    runtime.comicDownloads!.cancel(chapter.id, book);
    await runtime.comicDownloads!.whenIdle();
    await runtime.comicDownloads!.flush();
    await installLibraryContentServices(platform, runtime, repository, reload);
    expect([...runtime.comicDownloads!.tasks().keys()]).toEqual([existingId]);
    expect(await tasks.getTask(existingId)).toMatchObject({ format: 'comic', progress: 0.9 });
    expect(await tasks.getTask('novel:other')).toMatchObject({ downloadedBytes: 48 });
  });

  it('streams a valid CBZ with exact page contents instead of sharing only titles', async () => {
    const { platform } = await fixture();
    await platform.fs.writeFile('pages/1.png', image); await platform.fs.writeFile('pages/2.png', image);
    await writeComicZip(platform.fs, [{ name: '001.png', path: 'pages/1.png' }, { name: '002.png', path: 'pages/2.png' }], 'share_temp/chapter.cbz');
    const contents = unzipSync(await platform.fs.readFile('share_temp/chapter.cbz'));
    expect(Object.keys(contents)).toEqual(['001.png', '002.png']); expect(contents['002.png']).toEqual(image);
  });
});
