import { getPlatform } from '@platform/index';
import type { PendingBookFile, PickedFile } from '@platform/interfaces';
import { importLocalBook, LOCAL_BOOK_ACCEPT } from '@platform/localBookImport';
import { importBookBatch } from '@core/data/startupDiagnostics';
import { getBookRepository, useAppStore } from '@ui/state/appStore';
import { useBookImport } from '@ui/state/bookImport';
import { showToast } from '@ui/toast';

let pickerActive = false;

/** A system-opened file is already selected. Do not present a second picker. */
export async function importOpenedBook(file: PickedFile): Promise<void> {
  const repo = getBookRepository();
  if (!repo) throw new Error('书架尚未准备好，请重试');
  await importLocalBook(file, repo, getPlatform().fs);
  await useAppStore.getState().loadLibrary();
  const state = useAppStore.getState();
  if (state.route === 'main') state.setTab('bookshelf');
  showToast('图书已导入书架');
}

export async function pickAndImportBooks(category?: string): Promise<boolean> {
  if (pickerActive) return false;
  const platform = getPlatform(), repo = getBookRepository();
  if (!repo) throw new Error('书架尚未准备好，请重试');
  pickerActive = true;
  let pending: PendingBookFile[] | undefined;
  try {
    pending = await platform.documents.pickBookFiles?.(LOCAL_BOOK_ACCEPT);
    const files: Array<PendingBookFile | PickedFile> = pending ??
      await platform.documents.pickFile({ accept: LOCAL_BOOK_ACCEPT, multiple: true, allowPartial: true });
    if (!files.length) return false;
    useBookImport.setState({ report: null });
    const report = await importBookBatch(files, (progress) => useBookImport.setState({ progress }), async (file, resolvedName) => {
      resolvedName(file.name);
      await importLocalBook('read' in file ? await file.read() : file, repo, platform.fs, category);
    });
    if (files.length > 1) useBookImport.setState({ report });
    else showToast(report.message(), { durationMs: 4500 });
    if (report.succeeded > 0) await useAppStore.getState().loadLibrary();
    return report.succeeded > 0;
  } finally {
    // Includes unread selections if the import loop was interrupted.
    for (const file of pending ?? []) await file.release().catch(() => {});
    pickerActive = false;
    useBookImport.setState({ progress: null });
  }
}
