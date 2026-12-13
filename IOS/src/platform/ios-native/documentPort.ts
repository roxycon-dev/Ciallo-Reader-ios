import type { DocumentPort } from '@platform/interfaces';
import { nonThenablePlugin } from './pluginProxy';
import { base64ToBytes, bytesToBase64 } from './capacitorHttpClient';
import { readBookBytes } from './openedBook';

/**
 * `ReaderDocuments` 普通文件和批量书籍选择接口。
 *
 * 参数名逐字取自 Swift：
 *   · `pickFile` 读 `accept` / `multiple` / `allowPartial` / `bookHandles`。
 *     书架导入只返回 id、大小和元数据；逐本分块读取并释放。其他入口仍返回 data。
 *   · `saveFile` 只读 `fileName` / `data`（`:460-462`），resolve 空。
 *
 * ⚠️ `saveFile` 曾经多送一个 `mime` 字段 —— Swift 从不读它，`DocumentPort.saveFile`
 * 的 `mime` 是 **Android `CreateDocument(mime)` 的端口语义**，不是原生契约的一部分。
 * 多送的字段不会被桥拒绝，但它让「TS 声明 = 原生读取」这句话变成假的，所以这里不再发。
 */
interface ReaderDocumentsPlugin {
  pickFile(options: { accept: string; multiple: boolean; allowPartial?: boolean; bookHandles?: boolean }): Promise<{
    files: Array<{ name: string; mime: string; data?: string; error?: string; id?: string; size?: number }>;
  }>;
  readOpenedBook(options: { id: string; offset: number }): Promise<{ data: string }>;
  releaseOpenedBook(options: { id: string }): Promise<void>;
  saveFile(options: { fileName: string; data: string }): Promise<void>;
}

export function createNativeDocumentPort(): DocumentPort {
  let plugin: Promise<ReaderDocumentsPlugin> | null = null;
  const getPlugin = (): Promise<ReaderDocumentsPlugin> => {
    plugin ??= import('@capacitor/core').then(({ registerPlugin }) =>
      nonThenablePlugin(registerPlugin<ReaderDocumentsPlugin>('ReaderDocuments')),
    );
    return plugin;
  };
  return {
    async pickBookFiles(accept) {
      const native = await getPlugin();
      const { files } = await native.pickFile({ accept, multiple: true, allowPartial: true, bookHandles: true });
      return files.map(({ name, mime, data, error, id, size }) => {
        let released = false;
        const release = async () => {
          if (released) return;
          released = true;
          if (id) await native.releaseOpenedBook({ id }).catch(() => { /* native expiry is the backstop */ });
        };
        return {
          name, release,
          async read() {
            if (released) throw new Error('临时图书已释放');
            try {
              if (error) throw new Error(error);
              if (id) return { name, mime, bytes: await readBookBytes(native, id, size ?? 0) };
              // Older shells return the ordinary picker payload.
              if (data !== undefined) return { name, mime, bytes: base64ToBytes(data) };
              throw new Error('无法读取文件');
            } finally { await release(); }
          },
        };
      });
    },
    async pickFile(options) {
      const { files } = await (
        await getPlugin()
      ).pickFile({
        accept: options.accept ?? '*/*',
        multiple: options.multiple ?? false,
        ...(options.allowPartial ? { allowPartial: true } : {}),
      });
      return files.map(({ name, mime, data, error }) => {
        if (data !== undefined) return { name, mime, bytes: base64ToBytes(data) };
        const readError = error || '无法读取文件';
        if (!options.allowPartial) throw new Error(readError);
        return { name, mime, bytes: new Uint8Array(), readError };
      });
    },
    async saveFile({ fileName, bytes }) {
      // `mime` 留在端口签名里（Android `CreateDocument(mime)`），但不进桥：Swift 的
      // `saveFile` 只读 `fileName` / `data`，多送的字段只会让契约看起来比实际更宽。
      await (await getPlugin()).saveFile({ fileName, data: bytesToBase64(bytes) });
    },
  };
}
