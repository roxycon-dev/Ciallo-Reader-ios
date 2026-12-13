import type { SecureStore } from '@platform/interfaces';
import { changePin, disable, enableWithPin, PIN_MAX_FAILURES, PIN_RETRY_AFTER_MS, verifyPin, type PinStore } from './pinKdf';

const RECORD_KEY = 'privacy.pin.v1';
interface PinRecord { salt: string | null; hash: string | null; kdf: 0 | 1; failures: number; retryAfter: number; enabled: boolean }
export interface PrivacyState { loaded: boolean; enabled: boolean; hasPin: boolean; failures: number; retryAfter: number; favoritesUnlocked: boolean; unlockedCategoryIds: readonly number[] }
const empty = (): PinRecord => ({ salt: null, hash: null, kdf: 1, failures: 0, retryAfter: 0, enabled: false });

/** A synchronized PIN record; publish changes only after the secure store commits. */
export class PrivacyService {
  private record: PinRecord | null = null;
  private state: PrivacyState = { loaded: false, enabled: false, hasPin: false, failures: 0, retryAfter: 0, favoritesUnlocked: false, unlockedCategoryIds: [] };
  private favoritesUnlocked = false;
  private lockEpoch = 0;
  private readonly unlockedCategories = new Set<number>();
  private tail: Promise<unknown> = Promise.resolve();
  private readonly listeners = new Set<() => void>();
  constructor(private readonly secure: SecureStore, private readonly now: () => number = Date.now) {}
  subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  getSnapshot = (): PrivacyState => this.state;
  canAccessCategory(category: { id: number; isProtected: boolean }): boolean { return this.state.loaded && (!this.state.enabled || !category.isProtected || this.state.unlockedCategoryIds.includes(category.id)); }
  private publish(record: PinRecord): void {
    this.record = record;
    if (!record.enabled) { this.favoritesUnlocked = false; this.unlockedCategories.clear(); }
    this.state = { loaded: true, enabled: record.enabled, hasPin: !!record.salt && !!record.hash, failures: record.failures, retryAfter: record.retryAfter, favoritesUnlocked: this.favoritesUnlocked, unlockedCategoryIds: [...this.unlockedCategories] };
    for (const listener of this.listeners) listener();
  }
  private async load(): Promise<PinRecord> {
    if (this.record) return this.record;
    const raw = await this.secure.get(RECORD_KEY); if (raw === null) { const record = empty(); this.publish(record); return record; }
    let value: unknown; try { value = JSON.parse(raw); } catch { throw new Error('隐私密码记录损坏，未解除保护'); }
    if (!value || typeof value !== 'object') throw new Error('隐私密码记录损坏，未解除保护');
    const row = value as Partial<PinRecord>;
    if (typeof row.enabled !== 'boolean' || ![0, 1].includes(row.kdf ?? -1) || !Number.isSafeInteger(row.failures) || row.failures! < 0 || !Number.isSafeInteger(row.retryAfter) || row.retryAfter! < 0
      || (row.salt !== null && (typeof row.salt !== 'string' || !/^[a-f0-9]{32}$/i.test(row.salt))) || (row.hash !== null && (typeof row.hash !== 'string' || !/^[a-f0-9]{64}$/i.test(row.hash))) || row.enabled && (!row.salt || !row.hash)) throw new Error('隐私密码记录损坏，未解除保护');
    const record = row as PinRecord; this.publish(record); return record;
  }
  private serial<T>(operation: () => Promise<T>): Promise<T> {
    const task = this.tail.catch(() => {}).then(operation); this.tail = task.catch(() => {}); return task;
  }
  ready(): Promise<PrivacyState> { return this.serial(async () => { await this.load(); return this.state; }); }
  private run<T>(
    operation: (store: PinStore) => Promise<T>,
    afterCommit?: (result: T) => Promise<T>,
  ): Promise<T> {
    return this.serial(async () => {
      const old = await this.load(), next = { ...old };
      const store: PinStore = {
        getSalt: () => next.salt, getHash: () => next.hash, getKdfVersion: () => next.kdf, getFailures: () => next.failures, getRetryAfterMs: () => next.retryAfter,
        setPin(salt, hash, kdf) { next.salt = salt; next.hash = hash; next.kdf = kdf; },
        recordFailure: () => { next.failures++; next.retryAfter = next.failures >= PIN_MAX_FAILURES ? this.now() + PIN_RETRY_AFTER_MS : 0; return next.failures; },
        clearFailures() { next.failures = 0; next.retryAfter = 0; },
        setEnabled(enabled) { next.enabled = enabled; }, isEnabled: () => next.enabled, hasPin: () => !!next.salt && !!next.hash,
      };
      const result = await operation(store);
      if (JSON.stringify(next) !== JSON.stringify(old)) { await this.secure.set(RECORD_KEY, JSON.stringify(next)); this.publish(next); }
      return afterCommit ? afterCommit(result) : result;
    });
  }
  async verify(pin: string): Promise<boolean> { const epoch = this.lockEpoch; const ok = await this.run((store) => verifyPin(pin, { store, now: this.now })); return ok && epoch === this.lockEpoch; }
  /**
   * 会话解锁（分类 / 收藏）的 PIN 校验。
   *
   * Android `MainViewModel.unlockCategory` L1089-1093：
   *
   *   if (!_privacyModeEnabled.value) return false                     // L1090 先看总开关
   *   if (!withContext(...) { privacy.verifyPin(pin) }) return false    // L1091
   *   _unlockedCategoryIds.value = _unlockedCategoryIds.value + categoryId
   *
   * 关键点是**顺序**：总开关关闭时连 `verifyPin` 都不会跑。所以这里不能用
   * `this.verify()`（它不看 enabled），否则「隐私模式关闭 + 连输错 PIN」会累计
   * `pin_failures`，重新开启后第一次验证就直接吃 30s 冷却 —— Kotlin 不会。
   * 校验与 `enabled` 读取放在同一个串行任务里，`lock()`（切后台）仍由 epoch 兜住。
   */
  private verifyForSessionUnlock(pin: string): Promise<boolean> {
    return this.run((store) => (store.isEnabled() ? verifyPin(pin, { store, now: this.now }) : Promise.resolve(false)));
  }
  async unlockCategory(id: number, pin: string): Promise<boolean> {
    if (!Number.isSafeInteger(id)) return false;
    const epoch = this.lockEpoch;
    const ok = await this.verifyForSessionUnlock(pin);
    if (!ok || epoch !== this.lockEpoch || !this.record) return false;
    this.unlockedCategories.add(id);
    this.publish(this.record);
    return true;
  }
  async unlockFavorites(pin: string): Promise<boolean> {
    const epoch = this.lockEpoch;
    const ok = await this.verifyForSessionUnlock(pin);
    if (!ok || epoch !== this.lockEpoch || !this.record) return false;
    this.favoritesUnlocked = true;
    this.publish(this.record);
    return true;
  }
  /**
   * 分类保护开关落库 + 会话解锁记录的核对（Android `MainViewModel.setCategoryProtected`
   * L1077-1086：隐私模式关闭时直接早退；否则先持久化，成功后把该分类从
   * `unlockedCategoryIds` 里摘掉）。
   *
   *   if (!_privacyModeEnabled.value) return                    // L1078
   *   repository.setCategoryProtected(categoryId, isProtected)  // L1080
   *   if (!isProtected) _unlockedCategoryIds.value -= categoryId // L1081-1084
   *
   * Kotlin 的 `_privacyModeEnabled` 是构造期就从 SharedPreferences 水合好的
   * StateFlow（L354），所以这里的早退判据必须落在 `load()` **之后** —— 否则
   * 首次调用（`state.loaded === false`）会被当成「隐私模式关闭」而静默丢弃。
   *
   * 解锁授权的前提是「这个分类此刻受保护」，所以 `persist()` 一旦成功，就只把
   * `categoryId` 这一条一次性授权丢掉：之后同一分类再被加锁时必须重新验证 PIN，
   * 不能继承上一次的解锁。其他分类与收藏授权不碰；`persist()` 抛错时授权保持不变
   * （错误由调用方的既有 toast 通道上报）。写库与授权清理在同一串行任务里，因此
   * 后到的「重新加锁」不会把旧授权又捡回来。
   *
   * `persist` 不得回调本服务（串行队列不可重入）。
   */
  async setCategoryProtected(categoryId: number, persist: () => Promise<void>): Promise<void> {
    if (!Number.isSafeInteger(categoryId)) return;
    await this.serial(async () => {
      const record = await this.load();
      if (!record.enabled) return;
      await persist();
      this.dropCategoryGrant(categoryId);
    });
  }
  /**
   * Android 1.6.15 MainViewModel.removeCategoryProtection：阅读授权不等于解除保护。
   * 在同一串行任务内验证、持久化失败计数，再仅对指定分类执行写入。切后台使
   * 尚未通过验证的请求作废。persist 不得再次调用本服务。
   */
  removeCategoryProtection(
    categoryId: number,
    pin: string,
    persist: (categoryId: number) => Promise<void>,
  ): Promise<boolean> {
    if (!Number.isSafeInteger(categoryId)) return Promise.resolve(false);
    const epoch = this.lockEpoch;
    return this.run(
      (store) => store.isEnabled() && epoch === this.lockEpoch
        ? verifyPin(pin, { store, now: this.now })
        : Promise.resolve(false),
      async (verified) => {
        if (!verified || !this.record?.enabled || epoch !== this.lockEpoch) return false;
        await persist(categoryId);
        this.dropCategoryGrant(categoryId);
        return true;
      },
    );
  }
  /** 分类已被删除：删掉它那一条一次性授权（其余分类、收藏授权不动）。 */
  async revokeCategoryAccess(categoryId: number): Promise<void> {
    if (!Number.isSafeInteger(categoryId)) return;
    await this.serial(async () => { await this.load(); this.dropCategoryGrant(categoryId); });
  }
  private dropCategoryGrant(categoryId: number): void {
    if (!this.record || !this.unlockedCategories.delete(categoryId)) return;
    this.publish(this.record);
  }
  lock(): void { this.lockEpoch++; this.favoritesUnlocked = false; this.unlockedCategories.clear(); if (this.record) this.publish(this.record); }
  enable(pin: string): Promise<boolean> { return this.run((store) => store.isEnabled() ? Promise.resolve(false) : enableWithPin(pin, store)); }
  /**
   * Android `MainViewModel.changePrivacyPin` L1074 只是 `privacy.changePin(oldPin, newPin)`：
   * 改密成功后**不**清 `_unlockedCategoryIds`，也不碰收藏的会话解锁 —— 换密码不是
   * 「上锁」。此前这里额外调了 `lock()`，改完密码当前正在读的受保护分类会立刻被
   * 重新拦回 PIN 层（收藏同理），Kotlin 没有这个行为。
   */
  change(oldPin: string, pin: string): Promise<boolean> { return this.run((store) => changePin(oldPin, pin, store, this.now)); }
  disable(pin: string): Promise<boolean> { return this.run((store) => disable(pin, store, this.now)); }
}
