/**
 * `data/CredentialVault.kt`（111 行）的移植 —— 需要登录的书源账号密码「密码箱」。
 *
 * Kotlin 用 `EncryptedSharedPreferences`（Android Keystore 主密钥 + AES256）落盘，
 * 明文不进 SharedPreferences；Web/iOS 侧的等价物是**平台安全存储**（`SecureStore`），
 * iOS 由 Capacitor 落到 Keychain。三条设计约束逐条照搬：
 *
 *   1. 只存**凭据本身**，不存会话 cookie（那是 `JsCookieJar` 的职责）；
 *   2. 按设计**不进入** `.ciallo` 备份与设备互传（与账号 Cookie、隐私 PIN 同保密级），
 *      换设备要重新录入 —— 所以这里**没有** export/import；
 *   3. 上限 `MAX_SOURCES = 64`（Kotlin L32），超了拒绝新增但允许覆盖已有 key。
 *
 * 与 Kotlin 的差异（平台等价的必要偏离，均在此声明）：
 *   · `SharedPreferences.all` 没有 Web 等价物（`SecureStore` 只能按键 get/set），
 *     所以额外维护一份**索引**（`credential_vault.index`：sourceId 列表）。
 *     索引本身也只是 id，不含密码；即使索引泄露也不泄露凭据。
 *   · Kotlin 的 `testPrefs` 注入点 → 这里的 `SecureStore` 参数注入（同一个意图）。
 *   · `decode` 末尾的 `.takeIf { username.isNotBlank() }` 是 Kotlin 的「字段缺损即视为
 *     无效记录」语义，这里逐字保留 —— 少了它，一条被截断的记录会以空账号的形态出现在列表里。
 */

/** 密码箱里的一条账号：书源 + 账号 + 密码（Kotlin L10-16 `data class VaultCredential`）。 */
export interface VaultCredential {
  readonly sourceId: string;
  readonly sourceName: string;
  readonly username: string;
  readonly password: string;
  readonly updatedAt: number;
}

/** `SecureStore` 的最小形状（`@platform/interfaces` 的同名端口子集）。 */
export interface VaultStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

/** Kotlin L30-32 的三个常量，逐字。 */
export const VAULT_PREFS_NAME = 'credential_vault';
export const VAULT_KEY_PREFIX = 'cred:';
export const VAULT_MAX_SOURCES = 64;

/** Kotlin 的非健 `SharedPreferences.all` 替代：单独维护的 id 索引键。 */
const VAULT_INDEX_KEY = 'credential_vault.index';

/** Kotlin L15 `updatedAt: Long = System.currentTimeMillis()` 的注入点。 */
export type VaultClock = () => number;

function keyOf(sourceId: string): string {
  return `${VAULT_KEY_PREFIX}${sourceId}`;
}

/** Kotlin L91-97 `encode(c)` —— 字段名与顺序逐字一致，便于与 Android 备份对拍。 */
export function encodeVaultCredential(c: VaultCredential): string {
  return JSON.stringify({
    sourceId: c.sourceId,
    sourceName: c.sourceName,
    username: c.username,
    password: c.password,
    updatedAt: c.updatedAt,
  });
}

/**
 * Kotlin L99-110 `decode(raw)`。
 *
 * 三个「视为无效」的点必须都在：
 *   · JSON 解析失败 → `runCatching` 的 null；
 *   · `sourceId` 空 → `return@runCatching null`；
 *   · 末尾 `takeIf { username.isNotBlank() }` → 账号空也算无效。
 */
export function decodeVaultCredential(raw: string): VaultCredential | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const o = parsed as Record<string, unknown>;
  const str = (value: unknown, fallback = ''): string => (typeof value === 'string' ? value : fallback);
  const sourceId = str(o['sourceId']);
  if (sourceId.trim() === '') return null;
  const credential: VaultCredential = {
    sourceId,
    // Kotlin `optString("sourceName", sourceId)`：缺字段时**回退到 sourceId**。
    sourceName: str(o['sourceName'], sourceId) === '' ? sourceId : str(o['sourceName'], sourceId),
    username: str(o['username']),
    password: str(o['password']),
    // Kotlin `optLong("updatedAt", 0L)`：非数字回落 0（不是 NaN）。
    updatedAt: typeof o['updatedAt'] === 'number' && Number.isFinite(o['updatedAt']) ? o['updatedAt'] : 0,
  };
  return credential.username.trim() === '' ? null : credential;
}

/** Kotlin `object CredentialVault` 的实例形态（构造时注入 store 与时钟）。 */
export class CredentialVault {
  private readonly store: VaultStore;
  private readonly now: VaultClock;

  constructor(store: VaultStore, now: VaultClock = () => Date.now()) {
    this.store = store;
    this.now = now;
  }

  /** Kotlin L89 `isAvailable(context)` —— 安全存储是否可用（iOS 上是 Keychain 可写）。 */
  async isAvailable(): Promise<boolean> {
    try {
      await this.store.set(`${VAULT_PREFS_NAME}.probe`, '1');
      await this.store.remove(`${VAULT_PREFS_NAME}.probe`);
      return true;
    } catch {
      return false;
    }
  }

  private async index(): Promise<string[]> {
    const raw = await this.store.get(VAULT_INDEX_KEY);
    if (raw === null) return [];
    try {
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
    } catch {
      return [];
    }
  }

  private async writeIndex(ids: readonly string[]): Promise<void> {
    // 去重 + 稳定顺序，避免索引随调用顺序抖动。
    await this.store.set(VAULT_INDEX_KEY, JSON.stringify([...new Set(ids)]));
  }

  /** Kotlin L55-64 `save(context, credential)`。 */
  async save(credential: Omit<VaultCredential, 'updatedAt'> & { readonly updatedAt?: number }): Promise<boolean> {
    if (credential.sourceId.trim() === '' || credential.username.trim() === '' || credential.password.trim() === '') {
      return false;
    }
    if (!(await this.isAvailable())) return false;
    const ids = await this.index();
    const exists = ids.includes(credential.sourceId);
    // Kotlin L60：已满且是**新增**才拒绝；覆盖已有 key 永远允许。
    if (ids.length >= VAULT_MAX_SOURCES && !exists) return false;
    const full: VaultCredential = {
      sourceId: credential.sourceId,
      sourceName: credential.sourceName,
      username: credential.username,
      password: credential.password,
      updatedAt: credential.updatedAt ?? this.now(),
    };
    try {
      await this.store.set(keyOf(full.sourceId), encodeVaultCredential(full));
      if (!exists) await this.writeIndex([...ids, full.sourceId]);
      return true;
    } catch {
      return false;
    }
  }

  /** Kotlin L66-70 `get(context, sourceId)`。 */
  async get(sourceId: string): Promise<VaultCredential | null> {
    if (sourceId.trim() === '') return null;
    if (!(await this.isAvailable())) return null;
    try {
      const raw = await this.store.get(keyOf(sourceId));
      return raw === null ? null : decodeVaultCredential(raw);
    } catch {
      return null;
    }
  }

  /** Kotlin L72-80 `list(context)` —— 按 `updatedAt` 倒序。 */
  async list(): Promise<VaultCredential[]> {
    if (!(await this.isAvailable())) return [];
    try {
      const ids = await this.index();
      const out: VaultCredential[] = [];
      for (const id of ids) {
        const raw = await this.store.get(keyOf(id));
        if (raw === null) continue;
        const decoded = decodeVaultCredential(raw);
        if (decoded !== null) out.push(decoded);
      }
      return out.sort((a, b) => b.updatedAt - a.updatedAt);
    } catch {
      return [];
    }
  }

  /** Kotlin L82-86 `delete(context, sourceId)`。 */
  async delete(sourceId: string): Promise<boolean> {
    if (sourceId.trim() === '') return false;
    if (!(await this.isAvailable())) return false;
    try {
      await this.store.remove(keyOf(sourceId));
      await this.writeIndex((await this.index()).filter((id) => id !== sourceId));
      return true;
    } catch {
      return false;
    }
  }
}
