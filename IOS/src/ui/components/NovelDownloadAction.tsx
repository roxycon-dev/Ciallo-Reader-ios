import { useEffect, useState } from 'react';
import type { SearchBook } from '@core/source/searchBook';
import { getLibraryRuntime } from '@core/library/libraryRuntime';
import { DownloadStateIdle, type DownloadState } from '@core/download/downloadState';
import { generatedNovelSource } from '@core/download/sourceNovelEpub';
import { isWholeBookNovelSource } from '@core/download/downloadRequest';
import { openNovelArchive } from '@core/download/novelArchive';
import type { FileSystemApi } from '@platform/interfaces';
import { originalBookId, taskId } from '@core/download/downloadManager';
import { tr } from '@core/i18n';
import { useAppStore } from '@ui/state/appStore';
import { showToast } from '@ui/toast';

const emptyIds = new Set<string>();

/** The directory can be reopened without a live task; trust the imported EPUB, not queue history. */
export function useNovelDirectory(book: SearchBook | null, fs: FileSystemApi) {
  const runtime = getLibraryRuntime(), vm = runtime?.viewModel;
  const key = book ? taskId(book.sourceId, book.id) : '';
  const source = book && runtime?.sourceManager?.getSource(book.sourceId);
  const supported = !!book && isWholeBookNovelSource(book.sourceId) && generatedNovelSource(source ?? null);
  const [transfer, setTransfer] = useState<{ key: string; state: DownloadState }>({ key: '', state: DownloadStateIdle });
  const [archive, setArchive] = useState({ key: '', ids: emptyIds, missing: 0 });
  useEffect(() => {
    if (!key || !vm) return;
    let cancelled = false, revision = 0;
    const update = (states: Map<string, DownloadState>): void => {
      if (cancelled) return;
      revision++;
      const state = states.get(key) ?? DownloadStateIdle;
      setTransfer((old) => old.key === key && old.state === state ? old : { key, state });
    };
    void vm.downloadStates().then((states) => { if (!revision) update(states); }).catch(() => {});
    const stop = vm.subscribeDownloadStates(update);
    const errors = vm.errorMessageState.subscribe((error) => { if (error) showToast(error); });
    return () => { cancelled = true; stop(); errors(); };
  }, [key, vm]);
  const state = transfer.key === key ? transfer.state : DownloadStateIdle;
  const active = state.kind === 'Pending' || state.kind === 'Downloading' || state.kind === 'Paused';
  const completedPath = state.kind === 'Success' ? state.path : null;
  useEffect(() => {
    if (!book || !supported || !vm || transfer.key !== key || active) return;
    let cancelled = false;
    void (async () => {
      const local = await vm.localNovel(book);
      const value = local?.filePath ? await openNovelArchive(fs, local.filePath, book.sourceId, book.id) : null;
      if (!cancelled) setArchive({ key, ids: value?.ids ?? emptyIds, missing: value?.missingCount ?? 0 });
    })().catch(() => { if (!cancelled) setArchive({ key, ids: emptyIds, missing: 0 }); });
    return () => { cancelled = true; };
  }, [key, book, fs, vm, supported, transfer.key, active, completedPath]);

  const download = (ids: readonly string[]) => {
    if (!supported || !book || !source || !vm) return;
    if (active) { showToast('本书有未完成的下载，请先完成或取消'); return; }
    void (async () => {
      if (source.capabilities.downloadRequiresLogin && !(await source.isLoggedIn())) {
        runtime?.openZLibraryLoginDialog?.(source);
        return;
      }
      vm.startNovelChapters(book, ids);
    })().catch((error: unknown) => showToast(error instanceof Error ? error.message : '无法开始下载'));
  };
  return { state, supported, active, download, downloaded: archive.key === key ? archive.ids : emptyIds,
    missing: archive.key === key ? archive.missing : 0 };
}

/** Directory download uses the novel queue/importer, rather than the image-chapter downloader. */
export function NovelDownloadAction({ book, directory }: { book: SearchBook; directory: ReturnType<typeof useNovelDirectory> }) {
  const { state, downloaded } = directory;
  const runtime = getLibraryRuntime(), vm = runtime?.viewModel;
  const key = taskId(book.sourceId, book.id);
  const start = (): void => {
    if (!vm || !runtime) { showToast('下载服务尚未准备好，请重试'); return; }
    void (async () => {
      if (state.kind === 'Error' && directory.supported) {
        // Retry the persisted task, never silently turn a failed selection into a full download.
        const task = (await vm.allDownloadTasks()).find((row) => row.sourceId === book.sourceId &&
          originalBookId(row.id, row.sourceId) === book.id && row.status === 'FAILED');
        if (task) vm.resumeDownload(key);
        else showToast('请重新选择要下载的章节');
        return;
      }
      const source = runtime.sourceManager?.getSource(book.sourceId);
      if (!source) throw new Error('此作品的书源不可用');
      if (source.capabilities.downloadRequiresLogin && !(await source.isLoggedIn())) { runtime.openZLibraryLoginDialog?.(source); return; }
      vm.startDownloadWithFormat(book, 'epub');
    })().catch((error: unknown) => showToast(error instanceof Error ? error.message : '无法开始下载'));
  };
  const read = (): void => { if (!vm) return; void vm.localNovel(book).then(async (local) => { if (!local) throw new Error('本地小说暂不可用，请重新下载'); await useAppStore.getState().openBook(local.id); useAppStore.getState().setRoute('reader'); }).catch((error: unknown) => showToast(error instanceof Error ? error.message : '打开失败')); };
  const busy = state.kind === 'Downloading' || state.kind === 'Pending';
  const readable = state.kind === 'Success' || (state.kind === 'Idle' && downloaded.size > 0);
  return <div className="cc-novel-download" aria-label="小说下载"><button type="button" className="cc-toolbar__chip" disabled={busy}
    onClick={readable ? read : state.kind === 'Paused' ? () => vm?.resumeDownload(key) : start}>
    {readable ? '已下载 · 阅读' : state.kind === 'Paused' ? tr('继续下载') : state.kind === 'Downloading' ? `下载 ${Math.round(state.progress * 100)}%` : state.kind === 'Pending' ? tr('等待下载…') : state.kind === 'Error' ? tr('重试下载') : tr('整本下载')}
  </button>{state.kind === 'Downloading' && <button onClick={() => vm?.pauseDownload(key)}>{tr('暂停')}</button>}{(busy || state.kind === 'Paused') && <button onClick={() => vm?.cancelDownload(key)}>{tr('取消')}</button>}{state.kind === 'Error' && <span role="alert">{state.message}</span>}</div>;
}
