import type { DocumentPort } from '@platform/interfaces';
import { nonThenablePlugin } from './pluginProxy';
import { base64ToBytes, bytesToBase64 } from './capacitorHttpClient';

/**
 * `ReaderDocuments` 上本文件真正用到的两个方法（`pluginMethods` 里都已登记）。
 *
 * 参数名逐字取自 Swift：
 *   · `pickFile` 读 `accept` / `multiple` / `allowPartial`
 *     （`ReaderDocumentsPlugin.swift:443`、`:454`、`:501`），resolve
 *     `["files": [[name, mime, data] | [name, mime, error]]]`（`:512-515`、`:543`）；
 *   · `saveFile` 只读 `fileName` / `data`（`:460-462`），resolve 空。
 *
 * ⚠️ `saveFile` 曾经多送一个 `mime` 字段 —— Swift 从不读它，`DocumentPort.saveFile`
 * 的 `mime` 是 **Android `CreateDocument(mime)` 的端口语义**，不是原生契约的一部分。
 * 多送的字段不会被桥拒绝，但它让「TS 声明 = 原生读取」这句话变成假的，所以这里不再发。
 */
interface ReaderDocumentsPlugin {
  pickFile(options: { accept: string; multiple: boolean; allowPartial?: boolean }): Promise<{
    files: Array<{ name: string; mime: string; data?: string; error?: string }>;
  }>;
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
