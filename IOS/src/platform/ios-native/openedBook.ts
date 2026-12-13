import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type { PickedFile } from '@platform/interfaces';
import { base64ToBytes } from './capacitorHttpClient';
import { nonThenablePlugin } from './pluginProxy';

interface OpenedBookNative {
  claimOpenedBook(): Promise<{ file: { id: string; name: string; size: number } | null }>;
  readOpenedBook(options: { id: string; offset: number }): Promise<{ data: string }>;
  releaseOpenedBook(options: { id: string }): Promise<void>;
  addListener(event: 'bookFileOpened', handler: () => void): Promise<PluginListenerHandle>;
}

const MAX_BYTES = 200 * 1024 * 1024;
const CHUNK_BYTES = 512 * 1024;

/** Both Files-app opens and in-app book picks return opaque, process-private IDs. */
export async function readBookBytes(
  native: Pick<OpenedBookNative, 'readOpenedBook'>, id: string, size: number,
): Promise<Uint8Array> {
  if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_BYTES)
    throw new Error('文件为空或超过 200 MB');
  const bytes = new Uint8Array(size);
  for (let offset = 0; offset < size;) {
    const { data } = await native.readOpenedBook({ id, offset });
    const chunk = base64ToBytes(data);
    if (chunk.length === 0 || chunk.length > Math.min(CHUNK_BYTES, size - offset))
      throw new Error('图书内容未完整读取');
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

export async function consumeOpenedBook(
  native: OpenedBookNative,
  receive: (file: PickedFile) => Promise<void>,
): Promise<void> {
  const { file } = await native.claimOpenedBook();
  if (file === null) return;
  const { id, name, size } = file;
  try {
    if (typeof name !== 'string' || /[\0/\\]/u.test(name) || !/\.(?:txt|epub|pdf)$/iu.test(name))
      throw new Error('仅支持从文件 App 打开 TXT、EPUB 或 PDF');
    const bytes = await readBookBytes(native, id, size);
    const mime = /\.txt$/iu.test(name) ? 'text/plain' : /\.pdf$/iu.test(name) ? 'application/pdf' : 'application/epub+zip';
    await receive({ name, mime, bytes });
  } finally {
    await native.releaseOpenedBook({ id });
  }
}

export async function listenForOpenedBook(
  receive: (file: PickedFile) => Promise<void>,
  onError: (message: string) => void,
  native: OpenedBookNative = nonThenablePlugin(registerPlugin<OpenedBookNative>('ReaderDocuments')),
): Promise<() => void> {
  let disposed = false;
  const check = () => {
    if (disposed) return;
    void consumeOpenedBook(native, receive).catch((error: unknown) => {
      if (!disposed) onError(error instanceof Error ? error.message : '无法从文件 App 导入图书');
    });
  };
  // Subscribe before checking cold-start state. The native serial queue claims
  // each ID once, including when an event and the initial check race each other.
  const handle = await native.addListener('bookFileOpened', check);
  check();
  return () => { disposed = true; void handle.remove(); };
}
