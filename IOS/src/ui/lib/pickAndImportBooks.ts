import { getPlatform } from '@platform/index';
import { importLocalBook, LOCAL_BOOK_ACCEPT } from '@platform/localBookImport';
import { importBookBatch } from '@core/data/startupDiagnostics';
import { getBookRepository, useAppStore } from '@ui/state/appStore';
import { useBookImport } from '@ui/state/bookImport';
import { showToast } from '@ui/toast';

let pickerActive = false;

export async function pickAndImportBooks(category?: string): Promise<boolean> {
  if (pickerActive) return false;
  const platform = getPlatform(), repo = getBookRepository();
  if (!repo) throw new Error('书架尚未准备好，请重试');
  pickerActive = true;
  try {
    const files = await platform.documents.pickFile({ accept: LOCAL_BOOK_ACCEPT, multiple: true, allowPartial: true });
    if (!files.length) return false;
    useBookImport.setState({ report: null });
    const report = await importBookBatch(files, (progress) => useBookImport.setState({ progress }), async (file, resolvedName) => {
      resolvedName(file.name);
      await importLocalBook(file, repo, platform.fs, category);
    });
    if (files.length > 1) useBookImport.setState({ report });
    else showToast(report.message(), { durationMs: 4500 });
    if (report.succeeded > 0) await useAppStore.getState().loadLibrary();
    return report.succeeded > 0;
  } finally {
    pickerActive = false;
    useBookImport.setState({ progress: null });
  }
}
