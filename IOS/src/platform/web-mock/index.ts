import {
  createAppLifecyclePort,
  createClipboardPort,
  createDevicePort,
  createDocumentPort,
  createExternalBrowserPort,
  createHapticsPort,
  createKeyboardPort,
  createMediaPlayerPort,
  createMediaQueryPort,
  createViewportPort,
  createKeyValueStorePort,
  createOffscreenBitmapPort,
  createNetworkPort,
  createOrientationLockPort,
  createScreenAwakePort,
  createShareTextPort,
  createStatusBarPort,
  createBaselineAppInfoPort,
  createStorageStatsPort,
} from '@platform/capabilities';
import { androidVersion as BASELINE_VERSION_NAME } from '../../../tests/reference/android/manifest.json';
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
import { FetchHttpClient } from './fetchHttpClient';
import { InMemorySqliteDatabase } from './inMemoryDb';
import { withExclusiveDatabase } from '@platform/exclusiveDatabase';
import { MemoryFileSystem } from './memoryFileSystem';
import { MemorySecureStore } from './memorySecureStore';
import { MockTtsEngine } from './mockTts';
import { createWebPdfRenderPort } from '@platform/web/webPdfRender';

export { FetchHttpClient, createFetchHttpClient } from './fetchHttpClient';
export { InMemorySqliteDatabase, openSchemaV12 } from './inMemoryDb';
export type { ColumnMeta, IndexMeta, TableMeta } from './inMemoryDb';
export { MemoryFileSystem, createMemoryFileSystem, normalizeFsPath } from './memoryFileSystem';
export { MemorySecureStore, createMemorySecureStore } from './memorySecureStore';
export { MockTtsEngine, createMockTtsEngine } from './mockTts';

export interface WebMockPlatform {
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

export function createWebMockPlatform(): WebMockPlatform {
  return {
    media: createMediaPlayerPort(),
    mediaQuery: createMediaQueryPort(),
    viewport: createViewportPort(),
    keyValue: createKeyValueStorePort(),
    offscreenBitmap: createOffscreenBitmapPort(),
    http: new FetchHttpClient(),
    db: withExclusiveDatabase(new InMemorySqliteDatabase()),
    secure: new MemorySecureStore(),
    fs: new MemoryFileSystem(),
    tts: new MockTtsEngine(),
    // 浏览器与 WKWebView 共用同一套 Web API 实现（见 platform/capabilities.ts）。
    clipboard: createClipboardPort(),
    haptics: createHapticsPort(),
    shareText: createShareTextPort(),
    screenAwake: createScreenAwakePort(),
    statusBars: createStatusBarPort(),
    appLifecycle: createAppLifecyclePort(),
    network: createNetworkPort(),
    keyboard: createKeyboardPort(),
    orientationLock: createOrientationLockPort(),
    externalBrowser: createExternalBrowserPort(),
    device: createDevicePort(),
    storageStats: createStorageStatsPort(),
    documents: createDocumentPort(),
    // Preview marker: no PackageManager here, so report the pinned Android baseline
    // `versionName` (the same metadata `scripts/sync-ios-version.mjs` uses). Native reads
    // CFBundleShortVersionString via `App.getInfo()` instead.
    appInfo: createBaselineAppInfoPort(BASELINE_VERSION_NAME),
    /**
     * PDF 逐页栅格化：Web 侧**显式不可用**（浏览器不暴露 PDF 栅格化 API）。
     * 缺失时交给 `platform/web/webPdfRender.ts` 抛 `PDF_RENDER_UNAVAILABLE`，
     * 不静默返回空页、也不伪造推理。
     */
    pdfRender: createWebPdfRenderPort(),
  };
}
