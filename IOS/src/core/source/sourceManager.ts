/**
 * Android source: `com.example.source.SourceManager.kt`
 *
 * kotlinx.coroutines.flow.StateFlow/MutableStateFlow → lightweight observable
 * StateFlow below; Mutex/AtomicBoolean → AsyncMutex + sync flag (JS is
 * single-threaded); SourceStorage (storage/SourceStorage.kt) and
 * SourceImporter (importer/SourceImporter.kt) are injected dependencies so
 * core stays pure TypeScript.
 */

import type { BookSource } from './bookSource';
import type { SourceConfig } from './sourceConfig';
import { SourceResult } from './sourceResult';
import type { SourceResult as SourceResultType } from './sourceResult';
import {
  applySourceOrdering,
  clampSourceSpeedSample,
  createSourceOrdering,
  nextSourceSpeedMillis,
  sanitizeSourceOrderIds,
  sourceOrderingEquals,
} from './sourceOrdering';
import type { SourceOrdering, SourceSortMode } from './sourceOrdering';

export type { SourceOrdering, SourceSortMode } from './sourceOrdering';

/**
 * Kotlin `storage/SourceStorage.kt` — persistence port (platform implements).
 *
 * In Kotlin, `getSourceOrdering` / `saveSourceOrdering` ship **default bodies** on the
 * interface (`= SourceOrdering()` / `{}`), so a storage that predates 1.6.8 stays valid.
 * TS interfaces have no default bodies, hence optional members + the `?.` calls below —
 * an omitted ordering pair behaves exactly like Kotlin's no-op defaults.
 */
export interface SourceStorage {
  /** Kotlin `SourceStorage.kt:6` — default `SourceOrdering()`. */
  getSourceOrdering?(): Promise<SourceOrdering>;
  /** Kotlin `SourceStorage.kt:7` — default no-op. */
  saveSourceOrdering?(ordering: SourceOrdering): Promise<void>;
  saveSourceState(sourceId: string, enabled: boolean): Promise<void>;
  getSourceStates(knownIds?: readonly string[]): Promise<Record<string, boolean>>;
  saveActiveSourceId(sourceId: string): Promise<void>;
  getActiveSourceId(): Promise<string | null>;
  saveCustomSourceJson(sourceId: string, jsonContent: string): Promise<void>;
  getCustomSourceJsons(): Promise<Record<string, string>>;
  removeCustomSourceJson(sourceId: string): Promise<void>;
}

/** Kotlin `SourceImporter.importFromJsonString` — injected so core stays pure. */
export interface CustomSourceImporter {
  importFromJsonString(jsonStr: string): SourceResultType<BookSource>;
}

/** kotlinx StateFlow — get `value`, `subscribe` for change notifications. */
export interface StateFlow<T> {
  readonly value: T;
  subscribe(listener: (value: T) => void): () => void;
}

export interface MutableStateFlow<T> extends StateFlow<T> {
  value: T;
  update(updater: (prev: T) => T): void;
}

export function createStateFlow<T>(initial: T): MutableStateFlow<T> {
  let current = initial;
  const listeners = new Set<(value: T) => void>();
  const notify = (next: T): void => {
    for (const listener of [...listeners]) listener(next);
  };
  return {
    get value(): T {
      return current;
    },
    set value(next: T) {
      current = next;
      notify(next);
    },
    update(updater: (prev: T) => T): void {
      current = updater(current);
      notify(current);
    },
    subscribe(listener: (value: T) => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** kotlinx.sync.Mutex — serializes async critical sections. */
class AsyncMutex {
  private tail: Promise<unknown> = Promise.resolve();

  async withLock<T>(fn: () => Promise<T> | T): Promise<T> {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const previous = this.tail;
    this.tail = previous.then(() => gate);
    await previous;
    try {
      return await fn();
    } finally {
      release();
    }
  }
}

export class SourceManager {
  private readonly sourcesMap = new Map<string, BookSource>();
  private readonly enabledStatesMap = new Map<string, boolean>();
  private readonly customJsonsMap = new Map<string, string>();

  private readonly _allSources = createStateFlow<BookSource[]>([]);
  readonly allSources: StateFlow<BookSource[]> = this._allSources;

  private readonly _enabledStates = createStateFlow<Map<string, boolean>>(new Map());
  readonly enabledStates: StateFlow<Map<string, boolean>> = this._enabledStates;

  private readonly _availableSources = createStateFlow<BookSource[]>([]);
  readonly availableSources: StateFlow<BookSource[]> = this._availableSources;

  private readonly _activeSource = createStateFlow<BookSource | null>(null);
  readonly activeSource: StateFlow<BookSource | null> = this._activeSource;

  /**
   * Kotlin L31-32 `_ordering` / `ordering`。
   *
   * 与另外四个流一样是**只读快照**语义（`asStateFlow()`）；`value` 换成新对象才会通知，
   * 所以 `updateOrdering` 要先判等（Kotlin L195 `if (next == _ordering.value) return`）。
   */
  private readonly _ordering = createStateFlow<SourceOrdering>(createSourceOrdering());
  readonly ordering: StateFlow<SourceOrdering> = this._ordering;

  private initialized = false;
  private initializing: Promise<void> | null = null;
  private savedActiveId: string | null = null;
  private readonly mutex = new AsyncMutex();
  private readonly storage: SourceStorage | null;
  private readonly importer: CustomSourceImporter | null;

  constructor(storage: SourceStorage | null = null, importer: CustomSourceImporter | null = null) {
    this.storage = storage;
    this.importer = importer;
  }

  /** Hold app source mutations while the private import journal snapshots or
   * restores definition files. The callback uses its own persistence facade;
   * calling manager mutation methods here would wait on this same lease. */
  async withMutationLease<T>(operation: () => Promise<T>): Promise<T> {
    await this.initialize(); return this.mutex.withLock(operation);
  }

  async initialize(): Promise<void> {
    if (this.initialized) return;
    if (this.initializing !== null) return this.initializing;
    const pending = this.mutex.withLock(async () => {
      await this.loadPersistedDataInternal();
      this.initialized = true;
    });
    this.initializing = pending;
    try { await pending; }
    finally { if (this.initializing === pending) this.initializing = null; }
  }

  async loadPersistedData(): Promise<void> {
    await this.initialize();
  }

  /**
   * Kotlin L48-51 `reloadAfterTransfer()` —— 便携导入之后只重读**本地定义**，不联网安装。
   *
   * 注意它与 `loadPersistedData()` 的差别：后者走 `initialize()`，初始化过一次就
   * 直接返回；这条要**真的重跑**一遍 `loadPersistedDataInternal`（拿到新写进来的
   * `custom_source_ids` / 排序 / 启用态）。
   */
  async reloadAfterTransfer(): Promise<void> {
    await this.mutex.withLock(async () => {
      await this.loadPersistedDataInternal();
    });
  }

  private async loadPersistedDataInternal(): Promise<void> {
    const store = this.storage;
    if (!store) return;
    // Kotlin L55 `_ordering.value = store.getSourceOrdering()`; optional ⇒ default SourceOrdering().
    this._ordering.value = (await store.getSourceOrdering?.()) ?? createSourceOrdering();
    const customJsons = await store.getCustomSourceJsons();
    const savedStates = await store.getSourceStates([...this.sourcesMap.keys(), ...Object.keys(customJsons)]);
    for (const [sourceId, enabled] of Object.entries(savedStates)) {
      this.enabledStatesMap.set(sourceId, enabled);
    }
    this._enabledStates.value = new Map(this.enabledStatesMap);

    // Load user-imported custom sources
    const importer = this.importer;
    if (importer) {
      for (const [sourceId, jsonStr] of Object.entries(customJsons)) {
        const result = importer.importFromJsonString(jsonStr);
        if (result.kind === 'success') {
          this.sourcesMap.set(sourceId, result.data);
          this.customJsonsMap.set(sourceId, jsonStr);
        }
      }
    }

    const savedActiveId = await store.getActiveSourceId();
    this.savedActiveId = savedActiveId;
    this.updateFlowsInternal();

    if (
      savedActiveId != null &&
      savedActiveId !== '' &&
      this.sourcesMap.has(savedActiveId) &&
      this.isSourceEnabledInternal(savedActiveId)
    ) {
      this._activeSource.value = this.sourcesMap.get(savedActiveId) ?? null;
      this.savedActiveId = null;
    } else if (this._activeSource.value == null) {
      this._activeSource.value = this._availableSources.value[0] ?? null;
    }
  }

  async registerSource(
    source: BookSource,
    defaultEnabled = true,
    rawJson: string | null = null,
  ): Promise<void> {
    await this.mutex.withLock(async () => {
      if (rawJson != null) await this.storage?.saveCustomSourceJson(source.id, rawJson);
      if (!this.enabledStatesMap.has(source.id)) {
        const stored = await this.storage?.getSourceStates([source.id]);
        this.enabledStatesMap.set(source.id, stored && Object.hasOwn(stored, source.id) ? stored[source.id]! : defaultEnabled);
        this._enabledStates.value = new Map(this.enabledStatesMap);
      }
      this.sourcesMap.set(source.id, source);
      if (rawJson != null) {
        this.customJsonsMap.set(source.id, rawJson);
      }
      // Kotlin L86 `if (_activeSource.value?.id == source.id) _activeSource.value = source`
      // must run **before** `updateFlowsInternal()` (L85 in Kotlin): that method compares the
      // active source by *instance* (`availableList.contains(...)`), so refreshing it first is
      // what keeps a re-registered source selected instead of falling back to the first entry.
      if (this._activeSource.value?.id === source.id) this._activeSource.value = source;
      this.updateFlowsInternal();
      if (this.savedActiveId === source.id && this.isSourceEnabledInternal(source.id)) {
        this.savedActiveId = null;
        await this.setActiveSourceInternal(source.id);
      } else if (this._activeSource.value == null && this.isSourceEnabledInternal(source.id)) {
        if (this.savedActiveId !== null) {
          this._activeSource.value = source;
          return;
        }
        await this.setActiveSourceInternal(source.id);
      }
    });
  }

  async addSource(source: BookSource): Promise<void> {
    await this.registerSource(source, true);
  }

  async registerCustomSource(source: BookSource, rawJson: string | null = null): Promise<void> {
    await this.registerSource(source, true, rawJson);
  }

  async unregisterCustomSource(sourceId: string): Promise<void> {
    await this.unregisterSource(sourceId);
  }

  async unregisterSource(sourceId: string): Promise<void> {
    await this.mutex.withLock(async () => {
      await this.storage?.removeCustomSourceJson(sourceId);
      this.sourcesMap.delete(sourceId);
      this.enabledStatesMap.delete(sourceId);
      this._enabledStates.value = new Map(this.enabledStatesMap);
      this.customJsonsMap.delete(sourceId);
      if (this._activeSource.value?.id === sourceId) {
        this._activeSource.value =
          this._availableSources.value.find((s) => s.id !== sourceId) ?? null;
      }
      this.updateFlowsInternal();
    });
  }

  async removeSource(sourceId: string): Promise<void> {
    await this.unregisterSource(sourceId);
  }

  async setActiveSource(sourceId: string): Promise<void> {
    this.savedActiveId = null;
    await this.mutex.withLock(async () => {
      await this.setActiveSourceInternal(sourceId);
    });
  }

  private async setActiveSourceInternal(sourceId: string): Promise<void> {
    const source = this.sourcesMap.get(sourceId);
    if (source != null && this.isSourceEnabledInternal(sourceId)) {
      await this.storage?.saveActiveSourceId(sourceId);
      this._activeSource.value = source;
    }
  }

  async setSourceEnabled(sourceId: string, enabled: boolean): Promise<void> {
    await this.mutex.withLock(async () => {
      await this.storage?.saveSourceState(sourceId, enabled);
      this.enabledStatesMap.set(sourceId, enabled);
      this._enabledStates.value = new Map(this.enabledStatesMap);
      this.updateFlowsInternal();
      if (!enabled && this._activeSource.value?.id === sourceId) {
        this._activeSource.value = this._availableSources.value[0] ?? null;
        const active = this._activeSource.value;
        if (active != null) {
          await this.setActiveSourceInternal(active.id);
        }
      }
    });
  }

  // ── Kotlin L177-199 — 排序的三个入口 ──────────────────────────────────────────
  //
  // 三个都走 `mutex.withLock`：`updateOrdering` 会写盘并重排两个流，与
  // `registerSource` / `unregisterSource` 并发时必须串行，否则 `customIds` 里可能
  // 留下刚刚被删掉的 id（`saveCustomOrder` 的过滤读的是同一张表）。

  /** Kotlin L177-179 `setSortMode(mode)` —— 只换模式，保留自定义顺序与测速表。 */
  async setSortMode(mode: SourceSortMode): Promise<void> {
    await this.mutex.withLock(async () => {
      await this.updateOrdering({ ...this._ordering.value, mode });
    });
  }

  /**
   * Kotlin L181-184 `saveCustomOrder(ids)`：
   *
   * ```kotlin
   * val ordered = ids.distinct().filter(sourcesMap::containsKey)
   * updateOrdering(_ordering.value.copy(customIds = ordered))
   * ```
   *
   * 注意**不**顺手把 `mode` 改成 CUSTOM —— 面板是先 `setSortMode(CUSTOM)` 再
   * `saveCustomOrder(...)`，两步合成一次持久化；顺序本身与当前模式无关。
   */
  async saveCustomOrder(ids: readonly string[]): Promise<void> {
    await this.mutex.withLock(async () => {
      const ordered = sanitizeSourceOrderIds(ids, (id) => this.sourcesMap.has(id));
      await this.updateOrdering({ ...this._ordering.value, customIds: ordered });
    });
  }

  /**
   * Kotlin L186-192 `recordSourceLoad(source, elapsedMillis)`：
   *
   * ```kotlin
   * if (sourcesMap[source.id] !== source) return@withLock      // 身份校验，不是 id 校验
   * val sample = elapsedMillis.coerceIn(1, 120_000)
   * val estimate = current.speedMillis[source.id]?.let { (it * 3 + sample) / 4 } ?: sample
   * updateOrdering(current.copy(speedMillis = current.speedMillis + (source.id to estimate)))
   * ```
   *
   * `!==` 是**引用**比较：书源实例被 `registerSource` 换掉之后，旧实例迟到的耗时样本
   * 必须丢弃，否则刚注册完就带着上一版的测速权重参与排序。
   */
  async recordSourceLoad(source: BookSource, elapsedMillis: number): Promise<void> {
    await this.mutex.withLock(async () => {
      if (this.sourcesMap.get(source.id) !== source) return;
      const current = this._ordering.value;
      const sample = clampSourceSpeedSample(elapsedMillis);
      const estimate = nextSourceSpeedMillis(current.speedMillis[source.id], sample);
      await this.updateOrdering({
        ...current,
        speedMillis: { ...current.speedMillis, [source.id]: estimate },
      });
    });
  }

  /**
   * Kotlin L194-199 `updateOrdering(next)`。
   *
   * 三个动作的顺序不能换：先落盘（失败就不改内存），再换 `_ordering`，最后重排两个流。
   * 判等用 `sourceOrderingEquals` 复刻 `data class` 的 `equals` —— 没有变化时
   * **不写盘也不通知订阅者**（`recordSourceLoad` 会把同一毫秒的重复样本吃掉）。
   */
  private async updateOrdering(next: SourceOrdering): Promise<void> {
    if (sourceOrderingEquals(next, this._ordering.value)) return;
    await this.storage?.saveSourceOrdering?.(next);
    this._ordering.value = next;
    this.updateFlowsInternal();
  }

  getSource(id: string): BookSource | null {
    return this.sourcesMap.get(id) ?? null;
  }

  isSourceEnabled(id: string): boolean {
    return this.enabledStatesMap.get(id) ?? true;
  }

  private isSourceEnabledInternal(id: string): boolean {
    return this.enabledStatesMap.get(id) ?? true;
  }

  /**
   * Kotlin: `(src is JsonBookSource && src.config.isCustom) || customJsonsMap.containsKey(...)`.
   * Structural check on `config.isCustom` replaces `instanceof JsonBookSource`.
   */
  isCustomSource(sourceId: string): boolean {
    const src = this.sourcesMap.get(sourceId) as { config?: SourceConfig } | undefined;
    return src?.config?.isCustom === true || this.customJsonsMap.has(sourceId);
  }

  /**
   * Kotlin L201-211。
   *
   * `allSources` **按当前排序模式排过**（`_ordering.value.applyTo(sourcesMap.values)`），
   * 不再是朴素的注册序；`availableSources` 是在这个结果上再按启用态过滤 ——
   * 顺序必须与 `allSources` 的子序列一致，源管理页与搜索下拉才不会是两套顺序。
   *
   * 选中源的三条规则按原样保留：不在可用列表里就落回第一个；为空就取第一个；
   * **合法就绝不替换**（重排时不能把用户选中的源换掉）。
   */
  private updateFlowsInternal(): void {
    const allList = applySourceOrdering(this._ordering.value, [...this.sourcesMap.values()]);
    this._allSources.value = allList;
    const availableList = allList.filter((s) => this.isSourceEnabledInternal(s.id));
    this._availableSources.value = availableList;
    if (this._activeSource.value != null && !availableList.includes(this._activeSource.value)) {
      this._activeSource.value = availableList[0] ?? null;
    } else if (this._activeSource.value == null && availableList.length > 0) {
      this._activeSource.value = availableList[0] ?? null;
    }
  }
}

/** Re-export for call-site parity with Kotlin `SourceResult.Success/Error` usage in managers. */
export { SourceResult };
