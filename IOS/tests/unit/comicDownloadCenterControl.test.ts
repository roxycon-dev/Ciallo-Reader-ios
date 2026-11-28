/**
 * comicDownloadCenterControl.test.ts —— 下载中心里**漫画行**的暂停/删除控制键。
 *
 * 权威源：`ComicDownloadManager.kt:155-166/167-191`
 *
 * ```kotlin
 * private fun resolve(chapterId:String, book:SearchBook?):String? =
 *     chapterId.takeIf { it in _tasks.value } ?: book?.let { taskId(it,chapterId) }
 *         ?: _tasks.value.entries.singleOrNull { it.value.chapterId==chapterId }?.key
 * fun pause(chapterId:String,book:SearchBook?=null) { … resolve(chapterId,book) ?: return … }
 * fun cancel(chapterId:String,book:SearchBook?=null) { … resolve(chapterId,book) ?: return … }
 * ```
 *
 * `NovelDownloadPanel.kt:170` 的漫画 `TransferRow` 把 `id` 与 `key` 都设成
 * `ComicDownloadManager.taskId(book, chapterId)`，`:233/285` 传的是 **`row.id`**。
 *
 * iOS 的行 `key` 是复合任务标识（`comic:<len>:<sid><len>:<bid><chapterId>`），
 * **不是** `chapterId`。把它当 chapterId 传进 `pause`/`cancel`，
 * `taskId(book, key)` 拼出的 id 谁都不匹配 → 静默空操作：行停在 DOWNLOADING、
 * 删除确认框关掉后行还在、`comics_*` 目录也不清理。
 *
 * 这份测试钉住两件事：
 *   ① 管理器本身的解析契约（`taskKey` 当 chapterId 无效；`(chapterId, book)` 有效）；
 *   ② `DownloadCenter.tsx` 走的是 `(chapterId, book)` 这一对，而不是行的 key。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { ComicDownloadManager, comicDownloadTaskId } from '@core/library/libraryComicDownload';
import { createSearchBook, type SearchBook } from '@core/source/searchBook';

const BOOK: SearchBook = createSearchBook({ id: 'b1', sourceId: 's1', title: 'T', author: 'A', cover: '', format: 'comic' });

function populatedManager(): ComicDownloadManager {
  const rows = [
    {
      book: { id: 'b1', sourceId: 's1', title: 'T', author: 'A', cover: '', format: 'comic' },
      chapter: { id: 'c1', title: 'c1', volume: '', order: 0 },
      status: 'DOWNLOADING',
      progress: 0.2,
      error: '',
    },
  ];
  return new ComicDownloadManager({
    fs: {
      readFile: async () => new TextEncoder().encode(JSON.stringify(rows)),
      writeFile: async () => {},
      exists: async () => true,
      delete: async () => {},
      list: async () => ['comic_download_tasks.json'],
    },
    runner: {
      isActive: async () => false,
      enqueueUniqueWork: async () => {},
      cancelUniqueWork: async () => {},
    },
    bookDao: { getBookByFilePath: async () => null, insertBookWithChapters: async (b) => b },
    withTaskLock: async (_id, block) => await block(),
    // 这份测试只驱动 pause/cancel 的控制键解析，不走过图片导入链路；
    // importer 端口在这里只作为构造参数出现。
    importer: { http: { request: async () => ({ status: 200, headers: {}, body: new Uint8Array(), url: '' }) } } as never,
    resolveSource: async () => null,
    deleteTree: async () => {},
  });
}

describe('ComicDownloadManager.resolve 的控制键契约', () => {
  it('行的复合 key 不是 chapterId：pause(key, null) 是空操作', async () => {
    const manager = populatedManager();
    await manager.initialize();
    await manager.whenIdle();
    const key = comicDownloadTaskId(BOOK, 'c1');
    expect(manager.tasks().has(key)).toBe(true);

    manager.pause(key, null);
    await manager.whenIdle();
    // 这正是修复前 DownloadCenter 传的东西：行原样停在 DOWNLOADING。
    expect(manager.tasks().get(key)?.status).toBe('DOWNLOADING');
  });

  it('(chapterId, book) 是有效控制键：pause 落到 PAUSED', async () => {
    const manager = populatedManager();
    await manager.initialize();
    await manager.whenIdle();
    const key = comicDownloadTaskId(BOOK, 'c1');

    manager.pause('c1', BOOK);
    await manager.whenIdle();
    expect(manager.tasks().get(key)?.status).toBe('PAUSED');
  });

  it('(chapterId, book) 的 cancel 真正移除任务行', async () => {
    const manager = populatedManager();
    await manager.initialize();
    await manager.whenIdle();
    const key = comicDownloadTaskId(BOOK, 'c1');

    manager.cancel('c1', BOOK);
    await manager.whenIdle();
    expect(manager.tasks().has(key)).toBe(false);
  });
});

describe('DownloadCenter 的漫画控制接线', () => {
  const UI = readFileSync('src/ui/components/library/DownloadCenter.tsx', 'utf8');

  it('暂停/删除走 (chapterId, book) 这一对，不再把行 key 当 chapterId', () => {
    // 修复前的两处调用（把 key 传进只收 chapterId 的入口）必须消失。
    expect(UI).not.toContain('vm.pauseComicChapter(row.key)');
    expect(UI).not.toContain('vm.cancelComicChapter(row.key)');
    // 漫画行改用 runtime 上的管理器 + 该行自己的 task（带 book）。
    expect(UI).toContain('runtime.comicDownloads?.pause(task.chapterId, task.book)');
    expect(UI).toContain('runtime.comicDownloads?.cancel(task.chapterId, task.book)');
  });

  it('小说行仍走原生的 pause/cancel（不受漫画修复影响）', () => {
    expect(UI).toContain('vm.pauseDownload(row.id)');
    expect(UI).toContain('vm.cancelDownload(row.id)');
  });
});
