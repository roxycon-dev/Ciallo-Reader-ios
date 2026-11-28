import { createContext, useEffect, useMemo, useSyncExternalStore } from 'react';
import { tr } from '@core/i18n';
import { TRANSLATION_MODELS, translationFailureFrom, type TranslationFailure } from '@core/mangatranslate/translationFailure';
import { getMangaTranslationRuntime, type MangaTranslationRuntime } from '@platform/ios-native/mangaTranslationRuntime';
import type { MangaModelStatus } from '@platform/ios-native/nativeMangaModels';
import type { ComicBitmap, ComicPageLoaderPort, ComicPageLoaderWindowEntry, ComicReaderConfig, ComicToning } from '@core/comic/comicReaderCore';
import { showToast } from '@ui/toast';
import { UNSUPPORTED_TRANSLATION_BRIDGE, type TranslationBridge } from '@ui/components/comic/sheets/ComicSettingsTranslationTab';

export type ReaderTranslationStatus =
  | { kind: 'busy'; text: string }
  | { kind: 'failure'; failure: TranslationFailure }
  | { kind: 'notice'; text: string };

type TranslationWindow = {
  entries: readonly ComicPageLoaderWindowEntry[];
  config: ComicReaderConfig;
  tone: ComicToning;
};

const modelUnavailable: MangaModelStatus = { kind: 'idle' };

export class ReaderTranslationSession {
  private signature = '';
  private next: TranslationWindow | null = null;
  private active: { key: string; controller: AbortController; status: ReaderTranslationStatus } | null = null;
  private readonly done = new Set<string>();
  private readonly outcomes = new Map<string, ReaderTranslationStatus>();
  private readonly translated = new Map<string, ComicBitmap>();
  private readonly listeners = new Set<() => void>();
  private readonly pageListeners = new Map<string, Set<(bitmap: ComicBitmap | null) => void>>();
  private visibleStatus: ReaderTranslationStatus | null = null;
  private worker: Promise<void> | null = null;
  private clearing: Promise<void> | null = null;
  private modelSetupFailed = false;
  readonly bridge: TranslationBridge;

  constructor(
    private readonly loader: ComicPageLoaderPort,
    private readonly runtime: MangaTranslationRuntime | null,
    private readonly glossaryScope = 'global',
  ) {
    this.bridge = runtime ? {
      available: true,
      refresh: () => runtime.refresh(),
      modelSnapshot: () => this.modelSnapshot(),
      subscribeModels: (listener) => this.subscribeModels(listener),
      isModelsReady: () => runtime.models.ready,
      ensureDownloaded: (progress) => runtime.models.ensureDownloaded(progress),
      totalCacheBytes: () => runtime.totalCacheBytes,
      clearCache: () => this.clearCache(runtime),
      loadLlmConfig: () => runtime.config,
      testConnection: (engine, config, signal) => runtime.testConnection(engine, config, signal),
      saveLlmConfig: async (config) => { await runtime.saveConfig(config); this.reset(); this.start(); },
      showError: (message) => { void showToast(message, { kind: 'error' }); },
    } : UNSUPPORTED_TRANSLATION_BRIDGE;
  }

  snapshot = () => this.visibleStatus;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };

  modelSnapshot = (): MangaModelStatus => this.runtime?.models.statusSnapshot() ?? modelUnavailable;
  subscribeModels = (listener: () => void): (() => void) =>
    this.runtime?.models.subscribeStatus(listener) ?? (() => {});

  private publish() {
    const visible = this.next?.entries.filter((entry) => entry.visible) ?? [];
    const active = this.active;
    let status: ReaderTranslationStatus | null = null;
    if (active && !active.controller.signal.aborted && visible.some((entry) => entry.cacheKey === active.key)) {
      status = active.status;
    } else {
      for (const entry of visible) {
        const outcome = this.outcomes.get(entry.cacheKey);
        if (!outcome) continue;
        status ??= outcome;
        if (outcome.kind === 'failure') {
          status = outcome;
          break;
        }
      }
    }
    if (status === this.visibleStatus) return;
    this.visibleStatus = status;
    for (const listener of this.listeners) listener();
  }

  get = (key: string) => this.translated.get(key) ?? null;
  subscribePage = (key: string, listener: (bitmap: ComicBitmap | null) => void) => {
    const listeners = this.pageListeners.get(key) ?? new Set();
    listeners.add(listener);
    this.pageListeners.set(key, listeners);
    return () => {
      listeners.delete(listener);
      if (!listeners.size) this.pageListeners.delete(key);
    };
  };

  private remove(key: string) {
    const bitmap = this.translated.get(key);
    if (!bitmap) return;
    this.translated.delete(key);
    for (const listener of this.pageListeners.get(key) ?? []) listener(null);
    URL.revokeObjectURL(bitmap.src);
  }

  private reset() {
    this.active?.controller.abort();
    for (const key of this.translated.keys()) this.remove(key);
    this.done.clear();
    this.outcomes.clear();
    this.publish();
  }

  private clearCache(runtime: MangaTranslationRuntime): Promise<void> {
    if (this.clearing) return this.clearing;
    this.reset();
    const clearing = async () => {
      try {
        await this.worker;
        await runtime.clearCache();
      } finally {
        this.clearing = null;
        this.start();
      }
    };
    this.clearing = clearing();
    return this.clearing;
  }

  configure(config: ComicReaderConfig) {
    const signature = [config.translationEnabled, config.translationEngine, config.translationLang, config.translationTextScale].join('|');
    if (signature === this.signature) return;
    const closeModels = this.next !== null && !config.translationEnabled;
    if (!config.translationEnabled) this.modelSetupFailed = false;
    this.signature = signature;
    this.next = null;
    this.reset();
    if (closeModels) void this.runtime?.models.closeSessions().catch(() => {});
  }

  schedule = (entries: readonly ComicPageLoaderWindowEntry[], config: ComicReaderConfig, tone: ComicToning) => {
    this.configure(config);
    if (!this.runtime || !config.translationEnabled) return;
    const ordered = [...entries].sort((a, b) => Number(b.visible) - Number(a.visible));
    this.next = { entries: ordered, config, tone };
    const keys = new Set(ordered.map((entry) => entry.cacheKey));
    const active = this.active;
    if (active && (!keys.has(active.key) || (
      !ordered.some((entry) => entry.cacheKey === active.key && entry.visible) &&
      ordered.some((entry) => entry.visible && !this.done.has(entry.cacheKey))
    ))) active.controller.abort();
    for (const key of this.translated.keys()) if (!keys.has(key)) this.remove(key);
    for (const key of this.done) {
      if (!keys.has(key)) {
        this.done.delete(key);
        this.outcomes.delete(key);
      }
    }
    this.publish();
    this.start();
  };

  retryVisible = () => {
    for (const entry of this.next?.entries ?? []) {
      if (!entry.visible) continue;
      const key = entry.cacheKey;
      if (this.active?.key === key) this.active.controller.abort();
      this.done.delete(key);
      this.outcomes.delete(key);
      this.remove(key);
    }
    this.publish();
    this.start();
  };

  resumeAfterModelsReady() {
    this.modelSetupFailed = false;
    for (const [key, outcome] of this.outcomes) {
      if (outcome.kind === 'failure' && outcome.failure.code === TRANSLATION_MODELS.code) {
        this.outcomes.delete(key);
        this.done.delete(key);
      }
    }
    this.publish();
    this.start();
  }

  private nextEntry(): ComicPageLoaderWindowEntry | undefined {
    if (this.clearing || this.modelSetupFailed) return undefined;
    return this.next?.entries.find((entry) => !this.done.has(entry.cacheKey));
  }

  private start() {
    const runtime = this.runtime;
    if (this.worker || !runtime || !this.nextEntry()) return;
    this.worker = this.drain(runtime).finally(() => {
      this.worker = null;
      this.start();
    });
  }

  private async drain(runtime: MangaTranslationRuntime) {
    const { next } = this;
    const entry = this.nextEntry();
    if (!next || !entry) return;
    const { config, tone } = next;
    const key = entry.cacheKey;
    const controller = new AbortController();
    const { signal } = controller;
    const active = { key, controller, status: { kind: 'busy', text: tr('等待识别…') } as ReaderTranslationStatus };
    this.active = active;
    this.publish();
    try {
      const bitmap = await this.loader.loadForDisplay({ ...entry, tone });
      if (signal.aborted) return;
      const outcome = await runtime.translateWithStatus(bitmap, config, signal, (text) => {
        if (signal.aborted) return;
        active.status = { kind: 'busy', text };
        this.publish();
      }, this.glossaryScope);
      if (signal.aborted) return;
      this.done.add(key);
      if (outcome.failure) this.outcomes.set(key, { kind: 'failure', failure: outcome.failure });
      else if (outcome.notice) this.outcomes.set(key, { kind: 'notice', text: outcome.notice });
      if (outcome.bitmap) {
        const output = { ...bitmap, src: URL.createObjectURL(outcome.bitmap) };
        this.remove(key);
        this.translated.set(key, output);
        for (const listener of this.pageListeners.get(key) ?? []) listener(output);
      }
    } catch (error) {
      if (signal.aborted) return;
      const failure = translationFailureFrom(error);
      if (failure.code === TRANSLATION_MODELS.code) this.modelSetupFailed = true;
      this.done.add(key);
      this.outcomes.set(key, { kind: 'failure', failure });
    } finally {
      this.active = null;
      this.publish();
    }
  }

  dispose() {
    this.signature = '';
    this.next = null;
    this.modelSetupFailed = false;
    this.reset();
    void this.runtime?.models.closeSessions().catch(() => {});
  }
}

export function useReaderTranslation(loader: ComicPageLoaderPort, config: ComicReaderConfig, glossaryScope: string) {
  const session = useMemo(
    () => new ReaderTranslationSession(loader, getMangaTranslationRuntime(), glossaryScope),
    [loader, glossaryScope],
  );
  const status = useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot);
  const models = useSyncExternalStore(session.subscribeModels, session.modelSnapshot, session.modelSnapshot);
  useEffect(() => { session.configure(config); }, [session, config]);
  useEffect(() => {
    if (models.kind === 'ready') session.resumeAfterModelsReady();
  }, [session, models.kind]);
  useEffect(() => () => session.dispose(), [session]);
  return { session, status, models };
}

export const ReaderTranslationContext = createContext<ReaderTranslationSession | null>(null);
