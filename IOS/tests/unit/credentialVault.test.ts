import { describe, expect, it } from 'vitest';
import {
  CredentialVault,
  decodeVaultCredential,
  encodeVaultCredential,
  VAULT_KEY_PREFIX,
  VAULT_MAX_SOURCES,
  VAULT_PREFS_NAME,
  type VaultCredential,
  type VaultStore,
} from '@core/data/credentialVault';

/**
 * `data/CredentialVault.kt`（111 行）的移植门禁。
 *
 * 这个类守的是**账号密码**，所以断言分成三类：
 *   ① 编码/解码逐字段等价（含 Kotlin 的三个「视为无效」判据）；
 *   ② 上限与「覆盖已有 key 永远允许」（Kotlin L60 的短路条件）；
 *   ③ 不进入备份 / 设备互传 —— 用「类上没有 export/import 方法」反向钉住。
 */

/** 内存版 `SecureStore`，只为这些用例存在。 */
function memoryStore(): VaultStore & { readonly dump: () => Record<string, string> } {
  const data = new Map<string, string>();
  return {
    async get(key) { return data.get(key) ?? null; },
    async set(key, value) { data.set(key, value); },
    async remove(key) { data.delete(key); },
    dump() { return Object.fromEntries(data); },
  };
}

const SAMPLE: VaultCredential = {
  sourceId: 'zlibrary',
  sourceName: 'Z-Library',
  username: 'reader@example.com',
  password: 'p@ss"w0rd',
  updatedAt: 1_700_000_000_000,
};

describe('CredentialVault 常量为 Kotlin 原值', () => {
  it('prefs 名 / key 前缀 / 上限与 Kotlin L30-32 逐字相同', () => {
    expect(VAULT_PREFS_NAME).toBe('credential_vault');
    expect(VAULT_KEY_PREFIX).toBe('cred:');
    expect(VAULT_MAX_SOURCES).toBe(64);
  });
});

describe('encode / decode 逐字段等价', () => {
  it('往返后每个字段都不变（含引号与反斜杠的密码）', () => {
    const round = decodeVaultCredential(encodeVaultCredential(SAMPLE));
    expect(round).toEqual(SAMPLE);
  });

  it('字段名与 Kotlin L91-97 的 JSONObject 顺序一致', () => {
    expect(encodeVaultCredential(SAMPLE)).toBe(
      JSON.stringify({
        sourceId: 'zlibrary',
        sourceName: 'Z-Library',
        username: 'reader@example.com',
        password: 'p@ss"w0rd',
        updatedAt: 1_700_000_000_000,
      }),
    );
  });

  it('sourceId 为空 → 无效（Kotlin L102 `return@runCatching null`）', () => {
    expect(decodeVaultCredential(JSON.stringify({ sourceId: '  ', username: 'a', password: 'b' }))).toBeNull();
  });

  it('username 为空 → 无效（Kotlin L110 `takeIf { it.username.isNotBlank() }`）', () => {
    expect(decodeVaultCredential(JSON.stringify({ sourceId: 'x', username: '', password: 'b' }))).toBeNull();
  });

  it('JSON 坏掉 → null，不抛（Kotlin `runCatching`）', () => {
    expect(decodeVaultCredential('{not json')).toBeNull();
    expect(decodeVaultCredential('null')).toBeNull();
    expect(decodeVaultCredential('[]')).toBeNull();
  });

  it('缺 sourceName 时回退到 sourceId（Kotlin `optString("sourceName", sourceId)`）', () => {
    const decoded = decodeVaultCredential(JSON.stringify({ sourceId: 'alice', username: 'u', password: 'p' }));
    expect(decoded?.sourceName).toBe('alice');
  });

  it('updatedAt 非数字回落 0 而不是 NaN（Kotlin `optLong("updatedAt", 0L)`）', () => {
    const decoded = decodeVaultCredential(JSON.stringify({ sourceId: 'a', username: 'u', password: 'p', updatedAt: 'x' }));
    expect(decoded?.updatedAt).toBe(0);
  });
});

describe('save / get / list / delete', () => {
  it('保存后能按 id 取回，list 按 updatedAt 倒序', async () => {
    const vault = new CredentialVault(memoryStore(), () => 1);
    await vault.save({ ...SAMPLE, updatedAt: 10 });
    await vault.save({ ...SAMPLE, sourceId: 'second', sourceName: 'Second', updatedAt: 20 });
    expect((await vault.get('zlibrary'))?.username).toBe(SAMPLE.username);
    const listed = await vault.list();
    expect(listed.map((item) => item.sourceId)).toEqual(['second', 'zlibrary']);
  });

  it('任一字段为空 → 拒绝保存（Kotlin L56）', async () => {
    const vault = new CredentialVault(memoryStore(), () => 1);
    expect(await vault.save({ ...SAMPLE, sourceId: ' ' })).toBe(false);
    expect(await vault.save({ ...SAMPLE, username: '' })).toBe(false);
    expect(await vault.save({ ...SAMPLE, password: ' ' })).toBe(false);
  });

  it(`满 ${VAULT_MAX_SOURCES} 条后拒绝新增，但覆盖已有 key 仍允许（Kotlin L60 的短路）`, async () => {
    const vault = new CredentialVault(memoryStore(), () => 1);
    for (let i = 0; i < VAULT_MAX_SOURCES; i += 1) {
      expect(await vault.save({ ...SAMPLE, sourceId: `s${i}`, sourceName: `S${i}` })).toBe(true);
    }
    // 新增第 65 个 → 拒
    expect(await vault.save({ ...SAMPLE, sourceId: 'overflow', sourceName: 'O' })).toBe(false);
    // 覆盖已有的 → 允许
    expect(await vault.save({ ...SAMPLE, sourceId: 's0', sourceName: 'S0', username: 'new-user' })).toBe(true);
    expect((await vault.get('s0'))?.username).toBe('new-user');
  });

  it('delete 之后 get / list 都不再返回（Kotlin L82-86）', async () => {
    const vault = new CredentialVault(memoryStore(), () => 1);
    await vault.save(SAMPLE);
    expect(await vault.delete('zlibrary')).toBe(true);
    expect(await vault.get('zlibrary')).toBeNull();
    expect(await vault.list()).toEqual([]);
  });

  it('空 id 的 get / delete 直接返回空/false，不触存储（Kotlin L67 / L83）', async () => {
    const store = memoryStore();
    let reads = 0;
    const counting: VaultStore = { ...store, get: async (k) => { if (k.startsWith('cred:')) reads += 1; return store.get(k); } };
    const vault = new CredentialVault(counting, () => 1);
    expect(await vault.get('  ')).toBeNull();
    expect(await vault.delete('')).toBe(false);
    expect(reads).toBe(0);
  });
});

describe('安全边界：不进备份、不进设备互传', () => {
  it('类上没有任何 export / import / serialize 方法（Kotlin L24-25 的设计约束）', () => {
    const proto = CredentialVault.prototype as unknown as Record<string, unknown>;
    const names = Object.getOwnPropertyNames(proto).filter((name) => name !== 'constructor');
    // 私有辅助（index / writeIndex）也在原型上，只看**对外**方法。
    const publicNames = names.filter((name) => !name.startsWith('index') && !name.startsWith('writeIndex'));
    expect(publicNames.sort()).toEqual(['delete', 'get', 'isAvailable', 'list', 'save']);
    // 反向判据：出现这些名字就说明有人给它加了可迁移入口。
    for (const forbidden of ['export', 'import', 'serialize', 'toJson', 'dump']) {
      expect(names).not.toContain(forbidden);
    }
  });

  it('落盘的 JSON 里 sourceId 与密码同键，但索引只含 id（不泄露凭据）', async () => {
    const store = memoryStore();
    const vault = new CredentialVault(store, () => 1);
    await vault.save(SAMPLE);
    const dump = store.dump();
    // 密码在 JSON 里被转义（" 变成 \"），所以按**解码后**的值断言，不是原始字面量。
    const stored = decodeVaultCredential(dump[`${VAULT_KEY_PREFIX}${SAMPLE.sourceId}`] ?? '');
    expect(stored?.password).toBe(SAMPLE.password);
    const index = dump['credential_vault.index'];
    expect(index).toBeDefined();
    expect(index).not.toContain(SAMPLE.password);
    expect(index).not.toContain(SAMPLE.username);
  });
});
