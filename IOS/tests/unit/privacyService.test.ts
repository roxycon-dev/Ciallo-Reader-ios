import { describe, expect, it, vi } from 'vitest';
import { createHash, pbkdf2Sync } from 'node:crypto';
import { PrivacyService } from '@core/privacy/privacyService';
import { MemorySecureStore } from '@platform/web-mock/memorySecureStore';
import { derivePin, hashPinLegacy } from '@core/privacy/pinKdf';

describe('persisted privacy authorization', () => {
  it('derives the same PIN hash in iOS custom schemes without Web Crypto subtle', async () => {
    const original = globalThis.crypto;
    vi.stubGlobal('crypto', { getRandomValues: original.getRandomValues.bind(original) });
    try {
      const salt = '00112233445566778899aabbccddeeff';
      expect(await derivePin('123456', salt)).toBe(pbkdf2Sync('123456', Buffer.from(salt, 'hex'), 120_000, 32, 'sha1').toString('hex'));
      expect(await hashPinLegacy('123456', salt)).toBe(createHash('sha256').update(Buffer.concat([Buffer.from(salt, 'hex'), Buffer.from('123456')])).digest('hex'));
    } finally { vi.unstubAllGlobals(); }
  });
  it('does not unlock a scope if the app locks while verification is in flight', async () => {
    const service = new PrivacyService(new MemorySecureStore()); await service.enable('123456');
    const pending = service.unlockFavorites('123456'); service.lock();
    expect(await pending).toBe(false); expect(service.getSnapshot().favoritesUnlocked).toBe(false);
  });
  it('stores an Android-compatible derived hash and verifies the actual PIN after restarting', async () => {
    const secure = new MemorySecureStore(), service = new PrivacyService(secure);
    expect(await service.enable('123456')).toBe(true);
    const record = JSON.parse((await secure.get('privacy.pin.v1'))!) as { salt: string; hash: string; kdf: number };
    expect(record.hash).toBe(pbkdf2Sync('123456', Buffer.from(record.salt, 'hex'), 120_000, 32, 'sha1').toString('hex')); expect(record.kdf).toBe(1);
    const restored = new PrivacyService(secure); expect((await restored.ready()).enabled).toBe(true);
    expect(await restored.verify('654321')).toBe(false); expect(await restored.verify('123456')).toBe(true);
    expect(await restored.enable('654321')).toBe(false);
  });
  it('serializes concurrent failures and preserves a five-attempt cooldown across restart', async () => {
    const secure = new MemorySecureStore(); let now = Date.now(); const service = new PrivacyService(secure, () => now);
    await service.enable('123456'); expect(await Promise.all(Array.from({ length: 5 }, () => service.verify('654321')))).toEqual([false, false, false, false, false]);
    const restored = new PrivacyService(secure, () => now); expect((await restored.ready()).failures).toBe(5); expect(await restored.verify('123456')).toBe(false);
    now += 30_001; expect(await restored.verify('123456')).toBe(true); expect(restored.getSnapshot().failures).toBe(0);
  });
  it('changes and disables protection only after validating the old PIN', async () => {
    const service = new PrivacyService(new MemorySecureStore()); await service.enable('123456');
    expect(await service.change('000000', '654321')).toBe(false); expect(await service.change('123456', '654321')).toBe(true);
    expect(await service.verify('123456')).toBe(false); expect(await service.disable('123456')).toBe(false);
    expect(service.getSnapshot().enabled).toBe(true); expect(await service.disable('654321')).toBe(true); expect(service.getSnapshot().enabled).toBe(false);
  });
  it('authorizes only the selected scope and clears authorization on lock and restart', async () => {
    const secure = new MemorySecureStore(), service = new PrivacyService(secure); await service.enable('123456');
    expect(service.canAccessCategory({ id: 7, isProtected: true })).toBe(false);
    expect(await service.unlockCategory(7, '123456')).toBe(true); expect(service.getSnapshot()).toMatchObject({ unlockedCategoryIds: [7], favoritesUnlocked: false });
    expect(service.canAccessCategory({ id: 7, isProtected: true })).toBe(true);
    expect(service.canAccessCategory({ id: 8, isProtected: true })).toBe(false);
    expect(await service.unlockFavorites('654321')).toBe(false); expect(await service.unlockFavorites('123456')).toBe(true);
    service.lock(); expect(service.getSnapshot()).toMatchObject({ unlockedCategoryIds: [], favoritesUnlocked: false });
    expect(service.canAccessCategory({ id: 7, isProtected: true })).toBe(false);
    expect((await new PrivacyService(secure).ready()).favoritesUnlocked).toBe(false);
  });
  it('publishes no successful setup if secure persistence fails and permits a retry', async () => {
    const secure = new MemorySecureStore(); let fail = true;
    const service = new PrivacyService({ get: (key) => secure.get(key), set: async (key, value) => { if (fail) throw new Error('Keychain unavailable'); await secure.set(key, value); }, remove: (key) => secure.remove(key) });
    await expect(service.enable('123456')).rejects.toThrow('Keychain'); expect(service.getSnapshot().enabled).toBe(false);
    fail = false; expect(await service.enable('123456')).toBe(true);
  });
  it('upgrades a legacy SHA-256 PIN only after successful verification', async () => {
    const secure = new MemorySecureStore(), salt = '00112233445566778899aabbccddeeff';
    await secure.set('privacy.pin.v1', JSON.stringify({ salt, hash: await hashPinLegacy('123456', salt), kdf: 0, failures: 0, retryAfter: 0, enabled: true }));
    const service = new PrivacyService(secure); expect(await service.verify('123456')).toBe(true);
    expect(JSON.parse((await secure.get('privacy.pin.v1'))!).kdf).toBe(1);
  });
  it('drops only the persisted category grant so a re-locked category asks for the PIN again', async () => {
    const service = new PrivacyService(new MemorySecureStore()); await service.enable('123456');
    expect(await service.unlockCategory(7, '123456')).toBe(true); expect(await service.unlockCategory(8, '123456')).toBe(true);
    expect(await service.unlockFavorites('123456')).toBe(true);
    // 取消保护 → 持久化成功后该分类授权作废，其余分类与收藏授权保持。
    await service.setCategoryProtected(7, async () => undefined);
    expect(service.getSnapshot()).toMatchObject({ unlockedCategoryIds: [8], favoritesUnlocked: true });
    // 再次加锁：同一分类不得继承上一次的解锁。
    await service.setCategoryProtected(7, async () => undefined);
    expect(service.canAccessCategory({ id: 7, isProtected: true })).toBe(false);
    expect(service.canAccessCategory({ id: 8, isProtected: true })).toBe(true);
    // 重新验证仍然可用，且只影响该分类。
    expect(await service.unlockCategory(7, '123456')).toBe(true);
    expect(service.getSnapshot().unlockedCategoryIds).toEqual(expect.arrayContaining([7, 8]));
  });
  it('keeps the category grant when persistence fails and retries cleanly', async () => {
    const service = new PrivacyService(new MemorySecureStore()); await service.enable('123456');
    expect(await service.unlockCategory(7, '123456')).toBe(true);
    await expect(service.setCategoryProtected(7, async () => { throw new Error('SQLite busy'); })).rejects.toThrow('SQLite busy');
    expect(service.canAccessCategory({ id: 7, isProtected: true })).toBe(true);
    await service.setCategoryProtected(7, async () => undefined);
    expect(service.canAccessCategory({ id: 7, isProtected: true })).toBe(false);
  });
  it('revokes a deleted category grant without touching other scopes', async () => {
    const service = new PrivacyService(new MemorySecureStore()); await service.enable('123456');
    expect(await service.unlockCategory(3, '123456')).toBe(true); expect(await service.unlockCategory(4, '123456')).toBe(true);
    expect(await service.unlockFavorites('123456')).toBe(true);
    await service.revokeCategoryAccess(3);
    expect(service.getSnapshot()).toMatchObject({ unlockedCategoryIds: [4], favoritesUnlocked: true });
    // 撤销一个从未解锁过的分类（或已删除的 id）不产生任何快照变化。
    const before = service.getSnapshot();
    await service.revokeCategoryAccess(999);
    expect(service.getSnapshot()).toBe(before);
    expect(service.getSnapshot().unlockedCategoryIds).toEqual([4]);
  });
  it('keeps the session locked when a lock lands while the protection write is still in flight', async () => {
    const service = new PrivacyService(new MemorySecureStore()); await service.enable('123456');
    expect(await service.unlockCategory(5, '123456')).toBe(true);
    const pending = service.setCategoryProtected(5, async () => undefined);
    service.lock();
    await pending;
    expect(service.getSnapshot()).toMatchObject({ unlockedCategoryIds: [], favoritesUnlocked: false });
  });
  it('refuses a damaged record instead of silently disabling existing protection', async () => {
    const secure = new MemorySecureStore(); await secure.set('privacy.pin.v1', '{damaged');
    await expect(new PrivacyService(secure).ready()).rejects.toThrow('未解除保护');
  });
});
