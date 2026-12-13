import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ImportCancelled } from '@core/data/startupDiagnostics';
import type { DocumentPort, PickedFile } from '@platform/interfaces';
import { createNativeDocumentPort } from '@platform/ios-native/documentPort';
import { pickAndImportBooks } from '@ui/lib/pickAndImportBooks';
import { useBookImport } from '@ui/state/bookImport';

const host = vi.hoisted(() => ({
  pickFile: vi.fn(), readOpenedBook: vi.fn(), releaseOpenedBook: vi.fn(),
  importBook: vi.fn(), loadLibrary: vi.fn(), toast: vi.fn(),
  documents: null as DocumentPort | null,
}));
vi.mock('@capacitor/core', () => ({ registerPlugin: (name: string) => {
  if (name !== 'ReaderDocuments') throw new Error(name);
  return host;
} }));
vi.mock('@platform/index', () => ({ getPlatform: () => ({ documents: host.documents, fs: {} }) }));
vi.mock('@platform/localBookImport', () => ({
  LOCAL_BOOK_ACCEPT: '.epub,.txt,.cbz', importLocalBook: host.importBook,
}));
vi.mock('@ui/state/appStore', () => ({
  getBookRepository: () => ({}), useAppStore: { getState: () => ({ loadLibrary: host.loadLibrary }) },
}));
vi.mock('@ui/toast', () => ({ showToast: host.toast }));

const first = { id: 'first', size: 4, name: 'a.epub', mime: 'application/epub+zip' };
const last = { id: 'last', size: 1, name: 'b.cbz', mime: 'application/vnd.comicbook+zip' };

describe('bookshelf import through the iOS document bridge', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    host.documents = createNativeDocumentPort();
    host.releaseOpenedBook.mockResolvedValue(undefined);
    useBookImport.setState({ report: null, progress: null });
  });

  it('reads one book at a time, with ordered per-book errors, no original paths, and the chosen category', async () => {
    host.pickFile.mockResolvedValue({ files: [first, { name: 'bad.txt', mime: 'text/plain', error: '云端不可用' }, last] });
    const events: string[] = [];
    host.readOpenedBook.mockImplementation(async (request: { id: string; offset: number }) => {
      expect(Object.keys(request).sort()).toEqual(['id', 'offset']);
      events.push(request.id + ':' + request.offset);
      return { data: request.offset === 0 && request.id === 'first' ? 'AP8B' : 'Ag==' };
    });
    host.importBook.mockImplementation(async (file: PickedFile) => { events.push('import:' + file.name); });
    await expect(pickAndImportBooks('课本')).resolves.toBe(true);
    expect(host.pickFile).toHaveBeenCalledExactlyOnceWith({
      accept: '.epub,.txt,.cbz', multiple: true, allowPartial: true, bookHandles: true,
    });
    expect(events).toEqual(['first:0', 'first:3', 'import:a.epub', 'last:0', 'import:b.cbz']);
    expect(host.importBook.mock.calls[0]?.[0]).toEqual({ name: first.name, mime: first.mime, bytes: Uint8Array.of(0, 255, 1, 2) });
    expect(host.importBook.mock.calls[1]?.[3]).toBe('课本');
    expect(host.releaseOpenedBook.mock.calls).toEqual([[{ id: 'first' }], [{ id: 'last' }]]);
    expect(useBookImport.getState().report).toMatchObject({ succeeded: 2, failed: 1, failures: ['bad.txt：云端不可用'] });
    expect(host.loadLibrary).toHaveBeenCalledOnce();
  });

  it('does not reopen a cancelled picker or import an empty selection', async () => {
    host.pickFile.mockResolvedValue({ files: [] });
    await expect(pickAndImportBooks()).resolves.toBe(false);
    expect(host.pickFile).toHaveBeenCalledOnce();
    expect(host.readOpenedBook).not.toHaveBeenCalled();
    expect(host.importBook).not.toHaveBeenCalled();
    expect(host.toast).not.toHaveBeenCalled();
  });

  it('cleans up both claimed and unread items on interruption and permits the next pick', async () => {
    host.pickFile.mockResolvedValueOnce({ files: [first, last] }).mockResolvedValueOnce({ files: [] });
    host.readOpenedBook.mockResolvedValue({ data: 'AQIDBA==' });
    host.importBook.mockRejectedValueOnce(new ImportCancelled());
    await expect(pickAndImportBooks()).rejects.toThrow(ImportCancelled);
    expect(host.releaseOpenedBook.mock.calls).toEqual([[{ id: 'first' }], [{ id: 'last' }]]);
    expect(host.readOpenedBook).toHaveBeenCalledExactlyOnceWith({ id: 'first', offset: 0 });
    expect(useBookImport.getState().progress).toBeNull();
    await expect(pickAndImportBooks()).resolves.toBe(false);
    expect(host.pickFile).toHaveBeenCalledTimes(2);
  });

  it('isolates invalid sizes, truncated reads and excess bytes, then accepts the legacy response', async () => {
    host.pickFile.mockResolvedValue({ files: [
      { ...first, id: 'large', size: 200 * 1024 * 1024 + 1 },
      first, last, { name: 'legacy.txt', mime: 'text/plain', data: 'QQ==' },
    ] });
    host.readOpenedBook.mockResolvedValueOnce({ data: '' }).mockResolvedValueOnce({ data: 'AQI=' });
    await expect(pickAndImportBooks()).resolves.toBe(true);
    expect(host.readOpenedBook).toHaveBeenCalledTimes(2);
    expect(host.releaseOpenedBook.mock.calls).toEqual([[{ id: 'large' }], [{ id: 'first' }], [{ id: 'last' }]]);
    expect(host.importBook).toHaveBeenCalledOnce();
    expect(host.importBook.mock.calls[0]?.[0].bytes).toEqual(Uint8Array.of(65));
    expect(useBookImport.getState().report).toMatchObject({ succeeded: 1, failed: 3 });
  });

  it('preserves the ordinary web picker path when the optional API is absent', async () => {
    const picked = { name: 'web.txt', mime: 'text/plain', bytes: Uint8Array.of(66) };
    host.documents = { pickFile: async () => [picked], saveFile: async () => {} };
    await expect(pickAndImportBooks()).resolves.toBe(true);
    expect(host.importBook.mock.calls[0]?.[0]).toBe(picked);
    expect(host.pickFile).not.toHaveBeenCalled();
  });
});
