/**
 * 书源排序的**落盘 + 管理器行为**（Android 1.6.9 的 `SourceManager` / `SourceOrdering` /
 * `SharedPreferencesSourceStorage` 三件套）。
 *
 * 为什么单开一个文件：`sourceContractPin.test.ts` 只钉住「不排序时保持注册序」，
 * `sourceOrderingParity.test.ts` 只钉住 `applyTo` 三条分支的纯函数语义，
 * `sourceStorageSharedPreferences.test.ts` 只钉住书源定义文件那一套。
 * 三者都不覆盖下面这些**只有走真实调用链才看得出**的行为：
 *
 *   · `sort_default` → `sort_custom` 的旧键迁移，以及保存时顺手清掉旧键；
 *   · `saveCustomOrder` 的 `distinct().filter(sourcesMap::containsKey)` 清洗；
 *   · `recordSourceLoad` 的三点 EWMA、1..120000 钳制与**实例身份**校验；
 *   · 重排后 `allSources` 与 `availableSources` 的顺序必须互为子序列，
 *     且**合法的选中源不能被换掉**。
 */
import { describe, expect, it } from 'vitest';

import { BookSource } from '@core/source/bookSource';
import { createSourceCapabilities } from '@core/source/sourceCapabilities';
import { SourceResult } from '@core/source/sourceResult';
import { SourceManager } from '@core/source/sourceManager';
import type { SourceStorage } from '@core/source/sourceManager';
import {
  SORT_CUSTOM_KEY,
  SORT_DEFAULT_KEY,
  SORT_MODE_KEY,
  SORT_SPEED_KEY,
} from '@core/source/storage/sourceStorage';
import type { SourcePrefsPort, SourcePrefsValue } from '@core/source/storage/sourceStorage';
import type { SourceConfigFilePort } from '@core/source/storage/sourceStorage';
import { SharedPreferencesSourceStorage } from '@core/source/storage/sharedPreferencesSourceStorage';
import { createSourceOrdering } from '@core/source/sourceOrdering';
import type { SourceOrdering } from '@core/source/sourceOrdering';

class StubSource extends BookSource {
  readonly capabilities = createSourceCapabilities({});

  constructor(
    readonly id: string,
    readonly name = `源-${id}`,
  ) {
    super();
  }

  async search(): Promise<SourceResult<never[]>> {
    return SourceResult.Success([]);
  }

  async getDetail(): Promise<SourceResult<never>> {
    throw new Error('unused');
  }

  async getDownloadInfo(): Promise<SourceResult<never>> {
    throw new Error('unused');
  }

  async login(): Promise<SourceResult<boolean>> {
    return SourceResult.Success(true);
  }

  async logout(): Promise<void> {}

  async isLoggedIn(): Promise<boolean> {
    return true;
  }
}

/** `SharedPreferences` 替身：`edit()` 入队、`commit()` 才落盘，与 Android 一致。 */
class FakePrefs implements SourcePrefsPort {
  readonly store = new Map<string, SourcePrefsValue>();
  commits = 0;
  private readonly pending = new Map<string, SourcePrefsValue | null>();

  all(): Readonly<Record<string, SourcePrefsValue>> {
    return Object.fromEntries(this.store.entries());
  }

  async getString(key: string, fallback: string | null): Promise<string | null> {
    const value = this.store.get(key);
    return typeof value === 'string' ? value : fallback;
  }

  async getStringSet(key: string): Promise<ReadonlySet<string>> {
    const value = this.store.get(key);
    return value instanceof Set ? new Set(value) : new Set<string>();
  }

  async putBoolean(key: string, value: boolean): Promise<void> {
    this.pending.set(key, value);
  }

  async putString(key: string, value: string): Promise<void> {
    this.pending.set(key, value);
  }

  async putStringSet(key: string, values: ReadonlySet<string>): Promise<void> {
    this.pending.set(key, new Set(values));
  }

  remove(key: string): void {
    this.pending.set(key, null);
  }

  async commit(): Promise<boolean> {
    this.commits += 1;
    for (const [key, value] of this.pending) {
      if (value === null) this.store.delete(key);
      else this.store.set(key, value);
    }
    this.pending.clear();
    return true;
  }
}

/** 只实现 `SourceStorage` 九个方法（定义文件相关的不参与排序用例）。 */
class MemoryStorage implements SourceStorage {
  states: Record<string, boolean> = {};
  activeId: string | null = null;
  ordering: SourceOrdering = createSourceOrdering();
  orderingWrites: SourceOrdering[] = [];

  async getSourceOrdering(): Promise<SourceOrdering> {
    return this.ordering;
  }

  async saveSourceOrdering(ordering: SourceOrdering): Promise<void> {
    this.ordering = ordering;
    this.orderingWrites.push(ordering);
  }

  async saveSourceState(id: string, enabled: boolean): Promise<void> {
    this.states[id] = enabled;
  }

  async getSourceStates(): Promise<Record<string, boolean>> {
    return { ...this.states };
  }

  async saveActiveSourceId(id: string): Promise<void> {
    this.activeId = id;
  }

  async getActiveSourceId(): Promise<string | null> {
    return this.activeId;
  }

  async saveCustomSourceJson(): Promise<void> {}

  async getCustomSourceJsons(): Promise<Record<string, string>> {
    return {};
  }

  async removeCustomSourceJson(): Promise<void> {}
}

const ids = (sources: readonly { id: string }[]): string[] => sources.map((source) => source.id);

/** 排序用例不落定义文件，只需要一个合法的 `SourceConfigFilePort` 让构造器过得去。 */
const UNUSED_FILES: SourceConfigFilePort = {
  filesDir: () => '/files',
  mkdirs: () => undefined,
  exists: () => false,
  writeText: () => undefined,
  readText: () => null,
  length: () => 0,
  delete: () => undefined,
  rename: () => undefined,
};

/** 三个源按 a / b / c 注册（`DEFAULT` 模式下这就是它们在任何流里的顺序）。 */
async function managerWithThree(storage: SourceStorage | null = null): Promise<SourceManager> {
  const manager = new SourceManager(storage);
  for (const id of ['a', 'b', 'c']) await manager.registerSource(new StubSource(id));
  return manager;
}

describe('SharedPreferencesSourceStorage — 三个排序键', () => {
  it('一次 commit 写完 mode / custom / speed，并清掉旧的 sort_default', async () => {
    const prefs = new FakePrefs();
    prefs.store.set(SORT_DEFAULT_KEY, JSON.stringify(['c', 'b', 'a']));
    const storage = new SharedPreferencesSourceStorage({ prefs, files: UNUSED_FILES });

    await storage.saveSourceOrdering(
      createSourceOrdering({ mode: 'CUSTOM', customIds: ['b', 'a'], speedMillis: { a: 120 } }),
    );

    // 三个键都按 Kotlin 的字面量落盘；`sort_default` 在同一次 commit 里被清掉。
    expect([...prefs.store.keys()].sort()).toEqual([SORT_CUSTOM_KEY, SORT_MODE_KEY, SORT_SPEED_KEY].sort());
    expect(prefs.store.get(SORT_MODE_KEY)).toBe('CUSTOM');
    expect(prefs.store.get(SORT_CUSTOM_KEY)).toBe('["b","a"]');
    expect(prefs.store.get(SORT_SPEED_KEY)).toBe('{"a":120}');
    expect(await storage.getSourceOrdering()).toEqual(
      createSourceOrdering({ mode: 'CUSTOM', customIds: ['b', 'a'], speedMillis: { a: 120 } }),
    );
  });

  it('sort_custom 为空时回落到旧键 sort_default（L30 的迁移分支）', async () => {
    const prefs = new FakePrefs();
    prefs.store.set(SORT_MODE_KEY, 'CUSTOM');
    prefs.store.set(SORT_CUSTOM_KEY, '[]');
    prefs.store.set(SORT_DEFAULT_KEY, JSON.stringify(['c', 'a', 'b']));

    const storage = new SharedPreferencesSourceStorage({
      prefs,
      files: UNUSED_FILES,
    });
    expect([...(await storage.getSourceOrdering()).customIds]).toEqual(['c', 'a', 'b']);
  });

  it('四道容错：未知模式回落 DEFAULT、负数速度被过滤、坏 JSON 不抛', async () => {
    const prefs = new FakePrefs();
    prefs.store.set(SORT_MODE_KEY, 'SOMETHING_ELSE');
    prefs.store.set(SORT_CUSTOM_KEY, 'not json');
    prefs.store.set(SORT_SPEED_KEY, JSON.stringify({ fast: 40, broken: -1, slow: 900 }));

    const storage = new SharedPreferencesSourceStorage({ prefs, files: UNUSED_FILES });
    const ordering = await storage.getSourceOrdering();

    expect(ordering.mode).toBe('DEFAULT');
    expect([...ordering.customIds]).toEqual([]);
    // Kotlin `filterValues { it >= 0 }` —— 只丢负数那一条，其余保留
    expect(ordering.speedMillis).toEqual({ fast: 40, slow: 900 });
  });

  it('速度表里只要有一个非数值，整张表作废（getLong 抛错被 runCatching 吞掉）', async () => {
    const prefs = new FakePrefs();
    prefs.store.set(SORT_SPEED_KEY, JSON.stringify({ good: 40, bad: 'abc' }));

    const storage = new SharedPreferencesSourceStorage({ prefs, files: UNUSED_FILES });
    expect((await storage.getSourceOrdering()).speedMillis).toEqual({});
  });
});

describe('SourceManager — setSortMode / saveCustomOrder', () => {
  it('CUSTOM 顺序同时作用于 allSources 与 availableSources，并保留选中的源', async () => {
    const storage = new MemoryStorage();
    const manager = await managerWithThree(storage);
    await manager.setActiveSource('b');
    await manager.setSourceEnabled('a', false);

    await manager.setSortMode('CUSTOM');
    await manager.saveCustomOrder(['c', 'b', 'a']);

    expect(ids(manager.allSources.value)).toEqual(['c', 'b', 'a']);
    // availableSources 是 allSources 的子序列（同一套顺序，只是去掉停用项）
    expect(ids(manager.availableSources.value)).toEqual(['c', 'b']);
    // 选中的 b 仍然合法 ⇒ 不得被换成第一个
    expect(manager.activeSource.value?.id).toBe('b');
    expect(storage.ordering.mode).toBe('CUSTOM');
    expect([...storage.ordering.customIds]).toEqual(['c', 'b', 'a']);
  });

  it('saveCustomOrder 去掉重复项与已删除/未知 id，且不动 mode', async () => {
    const storage = new MemoryStorage();
    const manager = await managerWithThree(storage);
    await manager.setSortMode('SPEED');

    await manager.saveCustomOrder(['c', 'c', 'ghost', 'a', 'b']);

    expect([...manager.ordering.value.customIds]).toEqual(['c', 'a', 'b']);
    // Kotlin 只 copy(customIds = …)，模式保持 SPEED
    expect(manager.ordering.value.mode).toBe('SPEED');
    expect(manager.ordering.value.customIds).toHaveLength(3);
  });

  it('CUSTOM 里没列到的源按原序接在末尾，停用的源不进入 availableSources', async () => {
    const manager = await managerWithThree();
    await manager.setSourceEnabled('c', false);
    await manager.setSortMode('CUSTOM');
    await manager.saveCustomOrder(['b']);

    expect(ids(manager.allSources.value)).toEqual(['b', 'a', 'c']);
    expect(ids(manager.availableSources.value)).toEqual(['b', 'a']);
  });

  it('恢复持久化的排序（含 SPEED 测速表）在注册前就生效', async () => {
    const storage = new MemoryStorage();
    storage.ordering = createSourceOrdering({
      mode: 'SPEED',
      customIds: ['c', 'b', 'a'],
      speedMillis: { a: 800, c: 20 },
    });
    const manager = new SourceManager(storage);
    await manager.initialize();
    for (const id of ['a', 'b', 'c']) await manager.registerSource(new StubSource(id));

    // c(20) < a(800) < b(未测速 → MAX)
    expect(ids(manager.allSources.value)).toEqual(['c', 'a', 'b']);
    expect(ids(manager.availableSources.value)).toEqual(['c', 'a', 'b']);
  });

  it('重排把选中源挤出可用列表时才落回第一个（否则保留）', async () => {
    const manager = await managerWithThree();
    await manager.setActiveSource('c');
    await manager.setSourceEnabled('c', false);

    await manager.setSortMode('CUSTOM');
    await manager.saveCustomOrder(['a', 'b', 'c']);

    expect(manager.activeSource.value?.id).toBe('a');
  });
});

describe('SourceManager — recordSourceLoad 的 EWMA 与钳制', () => {
  it('首样本直接采用，后续是 (prev * 3 + sample) / 4 向零截断', async () => {
    const storage = new MemoryStorage();
    const source = new StubSource('a');
    const manager = new SourceManager(storage);
    await manager.registerSource(source);

    await manager.recordSourceLoad(source, 500);
    expect(manager.ordering.value.speedMillis.a).toBe(500);

    // (500*3 + 100) / 4 = 400
    await manager.recordSourceLoad(source, 100);
    expect(manager.ordering.value.speedMillis.a).toBe(400);

    // (400*3 + 1) / 4 = 300.25 → 300（Kotlin Long 除法截断）
    await manager.recordSourceLoad(source, 1);
    expect(manager.ordering.value.speedMillis.a).toBe(300);
  });

  it('样本钳在 1..120000；0 当 1、超长当 120000', async () => {
    const manager = new SourceManager();
    const fast = new StubSource('fast');
    const slow = new StubSource('slow');
    await manager.registerSource(fast);
    await manager.registerSource(slow);

    await manager.recordSourceLoad(fast, 0);
    await manager.recordSourceLoad(slow, 10 * 60_000);

    expect(manager.ordering.value.speedMillis.fast).toBe(1);
    expect(manager.ordering.value.speedMillis.slow).toBe(120_000);
  });

  it('实例被换掉之后，旧实例的耗时样本被丢弃（引用比较，不是 id 比较）', async () => {
    const manager = new SourceManager();
    const stale = new StubSource('a');
    await manager.registerSource(stale);
    await manager.recordSourceLoad(stale, 900);
    expect(manager.ordering.value.speedMillis.a).toBe(900);

    // 同 id 的**新实例**重新注册（JS 源热更新走的就是这条路）
    await manager.registerSource(new StubSource('a'));
    await manager.recordSourceLoad(stale, 10);

    expect(manager.ordering.value.speedMillis.a).toBe(900);
  });

  it('同一毫秒的重复样本不会触发第二次落盘（data class 判等）', async () => {
    const storage = new MemoryStorage();
    const source = new StubSource('a');
    const manager = new SourceManager(storage);
    await manager.registerSource(source);

    await manager.recordSourceLoad(source, 500);
    await manager.recordSourceLoad(source, 500);
    // 500 → (500*3+500)/4 = 500 ⇒ 与当前值相同，updateOrdering 直接 return
    expect(storage.orderingWrites).toHaveLength(1);
  });

  it('SPEED 模式按真实测速重排两个流，未测速的排在后面', async () => {
    const manager = await managerWithThree();
    const [a, b] = manager.allSources.value;
    expect(a?.id).toBe('a');
    expect(b?.id).toBe('b');

    await manager.setSortMode('SPEED');
    await manager.recordSourceLoad(b!, 30);
    await manager.recordSourceLoad(a!, 300);

    expect(ids(manager.allSources.value)).toEqual(['b', 'a', 'c']);
    expect(ids(manager.availableSources.value)).toEqual(['b', 'a', 'c']);
  });

  it('CRUD 之后排序仍在:新注册的源按 CUSTOM 末尾接入，删掉源不留幽灵 id', async () => {
    const manager = await managerWithThree();
    await manager.setSortMode('CUSTOM');
    await manager.saveCustomOrder(['c', 'b', 'a']);

    const late = new StubSource('d');
    await manager.registerSource(late);
    expect(ids(manager.allSources.value)).toEqual(['c', 'b', 'a', 'd']);

    await manager.unregisterSource('b');
    expect(ids(manager.allSources.value)).toEqual(['c', 'a', 'd']);
    expect(ids(manager.availableSources.value)).toEqual(['c', 'a', 'd']);
    // customIds 里仍留着 'b'（Kotlin 也不清理），但 applyTo 对它无副作用
    expect([...manager.ordering.value.customIds]).toEqual(['c', 'b', 'a']);
  });
});
