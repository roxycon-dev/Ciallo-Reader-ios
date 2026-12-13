import { registerPlugin } from '@capacitor/core';
import { NativePdfRender } from './pdfRender';
import { Directory, Filesystem } from '@capacitor/filesystem';
import {
  createMediaPlayerPort,
  createMediaQueryPort,
  createViewportPort,
  createKeyValueStorePort,
  createOffscreenBitmapPort,
} from '@platform/capabilities';
import { createNativeAppLifecyclePort } from './appLifecyclePort';
import { createNativeExternalBrowserPort } from './browserPort';
import { createNativeDevicePort } from './devicePort';
import { createNativeHapticsPort } from './hapticsPort';
import { createNativeKeyboardPort } from './keyboardPort';
import { createNativeNetworkPort } from './networkPort';
import { createNativeOrientationLockPort } from './orientationPort';
import { createNativeStatusBarPort } from './statusBarPort';
import type {
  PdfRenderPort,
  AppInfoPort,
  AppLifecyclePort,
  ClipboardPort,
  DevicePort,
  DocumentPort,
  ExternalBrowserPort,
  FileSystemApi,
  HapticsPort,
  HttpClient,
  KeyboardPort,
  KeyValueStore,
  MediaPlayerPort,
  MediaQueryPort,
  OffscreenBitmapPort,
  ViewportPort,
  NetworkPort,
  OrientationLockPort,
  ScreenAwakePort,
  SecureStore,
  ShareTextPort,
  StatusBarPort,
  SQLiteDatabase,
  StorageStatsPort,
  TtsEngine,
} from '@platform/interfaces';
import { CapacitorHttpClient } from './capacitorHttpClient';
import { CapacitorSqliteDatabase } from './capacitorDb';
import { withExclusiveDatabase } from '@platform/exclusiveDatabase';
import { writeNativeFileAtomic } from './atomicFiles';
import { CapacitorTtsEngine } from './ttsPlugin';
import { KeychainSecureStore } from './secureStore';
import { createNativeDocumentPort } from './documentPort';
import {
  createNativeAppInfoPort,
  createNativeClipboardPort,
  createNativeScreenAwakePort,
  createNativeShareTextPort,
  createNativeStorageStatsPort,
} from './readerDevicePort';

export { CapacitorHttpClient, createCapacitorHttpClient } from './capacitorHttpClient';
export { CapacitorSqliteDatabase, createCapacitorSqliteDatabase } from './capacitorDb';
export { CapacitorTtsEngine, createCapacitorTtsEngine } from './ttsPlugin';
export { createNativeKeyboardPort, IOS_KEYBOARD_RESIZE_MODE } from './keyboardPort';
export { createNativeDevicePort } from './devicePort';
export { createNativeExternalBrowserPort } from './browserPort';
export { createNativeOrientationLockPort } from './orientationPort';

export interface IosNativePlatform {
  media: MediaPlayerPort;
  mediaQuery: MediaQueryPort;
  viewport: ViewportPort;
  keyValue: KeyValueStore;
  offscreenBitmap: OffscreenBitmapPort;
  http: HttpClient;
  db: SQLiteDatabase;
  secure: SecureStore;
  fs: FileSystemApi;
  tts: TtsEngine;
  clipboard: ClipboardPort;
  haptics: HapticsPort;
  shareText: ShareTextPort;
  screenAwake: ScreenAwakePort;
  statusBars: StatusBarPort;
  appLifecycle: AppLifecyclePort;
  network: NetworkPort;
  keyboard: KeyboardPort;
  orientationLock: OrientationLockPort;
  externalBrowser: ExternalBrowserPort;
  device: DevicePort;
  storageStats: StorageStatsPort;
  documents: DocumentPort;
  appInfo: AppInfoPort;
  /** PDF 逐页栅格化（`comicParser` 的 `deps.pdf`）。 */
  pdfRender: PdfRenderPort;
}

interface BoundedDocumentReads {
  readRange(options: { path: string; offset: number; length: number }): Promise<{ data: string }>;
  digest(options: { path: string }): Promise<{ sha256: string }>;
}
let fileReads: BoundedDocumentReads | undefined;
function boundedDocumentReads(): BoundedDocumentReads {
  return fileReads ??= registerPlugin<BoundedDocumentReads>('ReaderDocuments');
}

class FilesystemApiAdapter implements FileSystemApi {
  async readRange(path: string, offset: number, length: number): Promise<Uint8Array> {
    return base64ToBytes((await boundedDocumentReads().readRange({ path: normalizeFsPath(path), offset, length })).data);
  }
  async sha256(path: string): Promise<Uint8Array> {
    const { sha256 } = await boundedDocumentReads().digest({ path: normalizeFsPath(path) });
    if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error('无效的文件摘要');
    return Uint8Array.from(sha256.match(/../g)!, (part) => Number.parseInt(part, 16));
  }
  async size(path: string): Promise<number> { const result = await Filesystem.stat({ path: normalizeFsPath(path), directory: Directory.Data }); if (result.type !== 'file') throw new Error('下载路径不是普通文件'); return result.size; }

  /**
   * `File.lastModified()` / `COLUMN_LAST_MODIFIED` — epoch **ms**, from the same
   * `Filesystem.stat` round-trip as `size`/`kind`.
   *
   * `StatResult.mtime` is documented as "Time of last modification in milliseconds"
   * (`@capacitor/filesystem` ≥ 7.1; this project pins 8.x). Nothing is derived from
   * the file name, so DST / timezone changes cannot shift the value. Throws when the
   * path is missing so callers fall back explicitly instead of trusting a `0`.
   */
  async lastModified(path: string): Promise<number> {
    const result = await Filesystem.stat({ path: normalizeFsPath(path), directory: Directory.Data });
    if (typeof result.mtime !== 'number' || !Number.isFinite(result.mtime)) {
      throw new Error(`文件系统未提供修改时间：${normalizeFsPath(path)}`);
    }
    return result.mtime;
  }
  async move(from: string, to: string): Promise<void> { await Filesystem.rename({ from: normalizeFsPath(from), to: normalizeFsPath(to), directory: Directory.Data, toDirectory: Directory.Data }); }
  async copyFile(from: string, to: string): Promise<void> {
    const source = normalizeFsPath(from), destination = normalizeFsPath(to);
    if (!source || !destination || source === destination) throw new Error('文件复制路径无效');
    const size = await this.size(source); // Reject directories before invoking Filesystem.copy.
    const slash = destination.lastIndexOf('/');
    if (slash > 0) {
      const parent = destination.slice(0, slash);
      if (!(await this.exists(parent))) {
        await Filesystem.mkdir({ path: parent, directory: Directory.Data, recursive: true });
      }
    }
    await Filesystem.copy({ from: source, to: destination, directory: Directory.Data, toDirectory: Directory.Data });
    if (await this.size(destination) !== size) throw new Error('文件复制不完整');
  }
  async writeFileAtomic(path: string, data: Uint8Array): Promise<void> { await writeNativeFileAtomic(normalizeFsPath(path), data); }
  async readFile(path: string): Promise<Uint8Array> {
    const normalized = normalizeFsPath(path);
    const res = await Filesystem.readFile({ path: normalized, directory: Directory.Data });
    if (typeof res.data !== 'string') {
      throw new Error(`unexpected blob read for ${normalized}`);
    }
    return base64ToBytes(res.data);
  }

  async writeFile(path: string, data: Uint8Array): Promise<void> {
    const normalized = normalizeFsPath(path);
    await Filesystem.writeFile({
      path: normalized,
      data: bytesToBase64(data),
      directory: Directory.Data,
      recursive: true,
    });
  }

  async appendFile(path: string, data: Uint8Array): Promise<void> {
    await Filesystem.appendFile({ path: normalizeFsPath(path), data: bytesToBase64(data), directory: Directory.Data });
  }

  async exists(path: string): Promise<boolean> {
    const normalized = normalizeFsPath(path);
    try {
      await Filesystem.stat({ path: normalized, directory: Directory.Data });
      return true;
    } catch {
      return false;
    }
  }

  async delete(path: string): Promise<void> {
    const normalized = normalizeFsPath(path);
    try {
      await Filesystem.deleteFile({ path: normalized, directory: Directory.Data });
    } catch {
      // missing files are not an error for delete
    }
  }

  async list(dir: string): Promise<string[]> {
    const normalized = normalizeFsPath(dir);
    try {
      const res = await Filesystem.readdir({ path: normalized, directory: Directory.Data });
      return res.files.map((f) => f.name).sort();
    } catch {
      return [];
    }
  }

  /**
   * `File.isFile` / `File.isDirectory` / missing, in one `stat` round-trip.
   *
   * Consumed by the async BookRepository FS port (`core/library/bookRepositoryDisk.ts`).
   * Without it that adapter can only probe with `size` / `list`, which cannot tell an
   * empty directory apart from a path that does not exist.
   */
  async kind(path: string): Promise<'file' | 'directory' | 'none'> {
    try {
      const result = await Filesystem.stat({ path: normalizeFsPath(path), directory: Directory.Data });
      return result.type === 'directory' ? 'directory' : 'file';
    } catch {
      return 'none';
    }
  }

  /**
   * `File.deleteRecursively()` for directories — `FileSystemApi.delete` is file-only
   * (`Filesystem.deleteFile`), so the recursive comic / cover directories need `rmdir`.
   */
  async removeDirectory(path: string): Promise<void> {
    try {
      await Filesystem.rmdir({ path: normalizeFsPath(path), directory: Directory.Data, recursive: true });
    } catch {
      // missing directories are not an error for delete
    }
  }
}

export function createIosNativePlatform(): IosNativePlatform {
  return {
    media: createMediaPlayerPort(),
    mediaQuery: createMediaQueryPort(),
    viewport: createViewportPort(),
    keyValue: createKeyValueStorePort(),
    offscreenBitmap: createOffscreenBitmapPort(),
    http: new CapacitorHttpClient(),
    db: withExclusiveDatabase(new CapacitorSqliteDatabase()),
    secure: new KeychainSecureStore(),
    fs: new FilesystemApiAdapter(),
    tts: new CapacitorTtsEngine(),
    // WKWebView 与浏览器共用同一套 Web API 实现（见 platform/capabilities.ts）。
    clipboard: createNativeClipboardPort(),
    haptics: createNativeHapticsPort(),
    shareText: createNativeShareTextPort(),
    screenAwake: createNativeScreenAwakePort(),
    statusBars: createNativeStatusBarPort(),
    appLifecycle: createNativeAppLifecyclePort(),
    network: createNativeNetworkPort(),
    keyboard: createNativeKeyboardPort(),
    orientationLock: createNativeOrientationLockPort(),
    externalBrowser: createNativeExternalBrowserPort(),
    device: createNativeDevicePort(),
    storageStats: createNativeStorageStatsPort(),
    documents: createNativeDocumentPort(),
    appInfo: createNativeAppInfoPort(),
    /**
     * PDF 逐页栅格化：`ReaderDocuments.renderPdf`（PDFKit，与 `importPdfBook` 同一条原生路径）。
     * 逐值对齐 `ComicParser.kt:52-70`（页数上限 10000 / scale 公式 / JPEG q85）。
     * 注意：桥里**没有** `ReaderPdf` 插件（`ReaderBridgeViewController.swift:6-18` 只注册 11 个类），
     * 所以这里绝不能指向一个不存在的 jsName —— 见 `pdfRender.ts` 文件头的说明。
     */
    pdfRender: new NativePdfRender(),
  };
}

function normalizeFsPath(path: string): string {
  const unified = path.replace(/\\/g, '/');
  const parts: string[] = [];
  for (const seg of unified.split('/')) {
    if (seg === '' || seg === '.') {
      continue;
    }
    if (seg === '..') {
      parts.pop();
      continue;
    }
    parts.push(seg);
  }
  return parts.join('/');
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}
