import { openDownloadCenter } from '@ui/components/library/DownloadCenter';
import { useEffect, useState } from 'react';
import type { SearchBook } from '@core/source/searchBook';
import type { LibraryRuntime } from '@core/library/libraryRuntime';
import type { LibraryLocalBook } from '@core/library/libraryReadingRecords';
import { taskId } from '@core/download/downloadManager';
import { DownloadStateIdle, type DownloadState } from '@core/download/downloadState';
import { tr } from '@core/i18n';
import { NovelDetailSheet } from '@ui/pages/LibraryPage';
import { useAppStore } from '@ui/state/appStore';
import { showToast } from '@ui/toast';

/**
 * `discover/DiscoverNovelDetails.kt`（48 行）的 React 版。
 *
 * 与 Kotlin 的唯一实质差异是 E173 修好之后的**每条路由的口径**：
 *   · 共享桥 `WenkuFlightBridge` 的契约只有 `begin/arrive/reverse/finished/cancel`，
 *     没有 `WenkuVolumeFlightBridge` 那样的 `awaitIdle`，所以「等飞行就绪再切路由」
 *     在这个契约下无法表达 —— 只能保持 Kotlin 的顺序（`begin` → `onRead`）。
 *     飞行真正开画由根层 `<WenkuFlightOverlay>` 负责（`App.tsx:778-791`）。
 *   · Kotlin 的 `close { … }` 是 sheet 内部先收起面板；React 把收起放在调用方的
 *     `onRead`（`onDismiss` + `setRoute('reader')`），所以 `begin` 早一个事件循环。
 *     键（本地书 id）与几何（封面 `boundsInRoot`）都不依赖收起时机，观感无差。
 */
export function DiscoverNovelDetails({ book, runtime, onDismiss }: { book: SearchBook; runtime: LibraryRuntime; onDismiss(): void }) {
  const [detail, setDetail] = useState(book), [loading, setLoading] = useState(true), [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<DownloadState>(DownloadStateIdle), [local, setLocal] = useState<LibraryLocalBook | null>(null);
  const vm = runtime.viewModel, key = taskId(book.sourceId, book.id);
  useEffect(() => {
    let cancelled = false;
    void vm.novelDetail(book).then((result) => {
      if (cancelled) return;
      if (result.kind === 'success') setDetail(result.data); else setError(result.exception.message);
    }).catch((error: unknown) => { if (!cancelled) setError(error instanceof Error ? error.message : tr('详情暂时无法加载')); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [vm, book]);
  useEffect(() => {
    let cancelled = false;
    const update = (states: Map<string, DownloadState>): void => { if (!cancelled) setState(states.get(key) ?? DownloadStateIdle); };
    void vm.downloadStates().then(update);
    const unsubscribe = vm.subscribeDownloadStates(update);
    return () => { cancelled = true; unsubscribe(); };
  }, [vm, key]);
  useEffect(() => {
    let cancelled = false;
    void vm.localNovel(book).then((local) => { if (!cancelled) setLocal(local); });
    return () => { cancelled = true; };
  }, [vm, book, state.kind]);
  /**
   * `DiscoverNovelDetails.kt:46` `flightKey = local?.id?.toString()`。
   *
   * 键取**本地书 id**，不是 taskId、不是 `book.id`、也不是每次渲染新建的对象：
   * 「同一本已下载的书」无论详情刷新多少次都得到同一个键，因此封面矩形登记表
   * （`WenkuFlightSources`）与飞行贴图缓存（`WenkuCoverSnapshots`）里的条目会被
   * 复用而不是重建，刷新不会重放封面飞入（E173 要求的稳定键语义）。
   * 未下载（`local === null`）时键为 `null` —— 与 Kotlin 的 `local?.id` 同分支。
   */
  const flightKey = local === null ? null : String(local.id);
  return <NovelDetailSheet book={detail} sourceName={runtime.sourceManager?.getSource(book.sourceId)?.name ?? ''} loading={loading} error={error}
    state={state} hasLocal={local !== null} onDismiss={onDismiss} onDownload={() => {
      const source = runtime.sourceManager?.getSource(book.sourceId);
      void (async () => {
        if (source?.capabilities.downloadRequiresLogin && !(await source.isLoggedIn())) { runtime.openZLibraryLoginDialog?.(source); return; }
        vm.startDownloadWithFormat(detail, detail.format);
        onDismiss(); openDownloadCenter();
      })().catch((error: unknown) => showToast(error instanceof Error ? error.message : tr('下载失败')));
    }} onRead={() => {
      if (!local) return;
      void useAppStore.getState().openBook(local.id).then(() => { onDismiss(); useAppStore.getState().setRoute('reader'); });
    }} onPause={() => vm.pauseDownload(key)} onResume={() => vm.resumeDownload(key)} onCancel={() => { onDismiss(); openDownloadCenter(); }} flightKey={flightKey} />;
}
