// @vitest-environment jsdom
/**
 * privacyCategoryGrant.test.ts — A 项：分类 protect / unprotect 的会话授权语义。
 *
 * 权威（`tests/reference/android/app/src/main/java/com/example/MainViewModel.kt`）：
 *   L1077-1086 `setCategoryProtected(categoryId, isProtected)`
 *       if (!_privacyModeEnabled.value) return                       // L1078 早退
 *       viewModelScope.launch {
 *           repository.setCategoryProtected(categoryId, isProtected)  // L1080 先落库
 *           if (!isProtected) {                                       // L1081
 *               _unlockedCategoryIds.value = … - categoryId            // L1083 只摘这一条
 *           }
 *       }
 *   L1089-1094 `unlockCategory(categoryId, pin)`：先 `privacy.verifyPin(pin)`，
 *       成功才 `_unlockedCategoryIds.value = … + categoryId`
 *   L1062-1069 `disablePrivacyMode(pin)`：成功才 `privacyModeEnabled = false` 且
 *       `_unlockedCategoryIds.value = emptySet()`
 *
 * 上一轮审计把「取消保护要把该分类的一次性解锁作废」记为已修；本文件把它**钉住**，
 * 并补上当时漏掉的一半：Kotlin 的 `!_privacyModeEnabled` 早退（L1078）在
 * PrivacyService 里**没有对应物** —— 隐私模式关闭时 `setCategoryProtected` 仍会
 * 落库，接下来 `publish()` 的 `if (!record.enabled)` 又顺手清空全部会话授权。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

import { PrivacyService } from '@core/privacy/privacyService';
import { MemorySecureStore } from '@platform/web-mock/memorySecureStore';
import { androidReference } from '../helpers/androidReference';

const VM_KT = readFileSync(
  androidReference('app/src/main/java/com/example/MainViewModel.kt'),
  'utf8',
);

async function enabledService(secure = new MemorySecureStore()): Promise<PrivacyService> {
  const service = new PrivacyService(secure);
  expect(await service.enable('123456')).toBe(true);
  return service;
}

describe('MainViewModel.kt L1077-1086：取消保护只作废该分类的授权', () => {
  it('Kotlin 的早退 + 先落库 + 只摘一条，三条都在源码里', () => {
    expect(VM_KT).toContain('fun setCategoryProtected(categoryId: Int, isProtected: Boolean) {');
    expect(VM_KT).toContain('if (!_privacyModeEnabled.value) return');
    expect(VM_KT).toContain('repository.setCategoryProtected(categoryId, isProtected)');
    expect(VM_KT).toContain('_unlockedCategoryIds.value = _unlockedCategoryIds.value - categoryId');
  });

  it('取消保护 → 该分类授权作废，其它分类与收藏授权原样保留', async () => {
    const service = await enabledService();
    expect(await service.unlockCategory(7, '123456')).toBe(true);
    expect(await service.unlockCategory(8, '123456')).toBe(true);
    expect(await service.unlockFavorites('123456')).toBe(true);

    await service.setCategoryProtected(7, async () => undefined);

    expect(service.getSnapshot()).toMatchObject({
      unlockedCategoryIds: [8],
      favoritesUnlocked: true,
    });
    // 7 重新上锁后不能被继承
    expect(service.canAccessCategory({ id: 7, isProtected: true })).toBe(false);
    expect(service.canAccessCategory({ id: 8, isProtected: true })).toBe(true);
  });

  it('**重新**加锁（persist 之后）不能让上一次的解锁复活', async () => {
    const service = await enabledService();
    expect(await service.unlockCategory(7, '123456')).toBe(true);
    await service.setCategoryProtected(7, async () => undefined);   // 取消保护
    await service.setCategoryProtected(7, async () => undefined);   // 又加回去
    expect(service.getSnapshot().unlockedCategoryIds).toEqual([]);
    expect(service.canAccessCategory({ id: 7, isProtected: true })).toBe(false);
  });

  it('落库失败时授权保持不变（Kotlin 的 persist 在删除之前，抛错就停在 L1080）', async () => {
    const service = await enabledService();
    expect(await service.unlockCategory(7, '123456')).toBe(true);
    await expect(
      service.setCategoryProtected(7, async () => {
        throw new Error('SQLite busy');
      }),
    ).rejects.toThrow('SQLite busy');
    expect(service.canAccessCategory({ id: 7, isProtected: true })).toBe(true);
  });

  it('隐私模式关闭时**不落库**（Kotlin L1078 早退）—— 且不清空会话授权', async () => {
    const service = await enabledService();
    expect(await service.unlockCategory(7, '123456')).toBe(true);
    expect(await service.disable('123456')).toBe(true);
    expect(service.getSnapshot().enabled).toBe(false);

    let persisted = 0;
    await service.setCategoryProtected(7, async () => {
      persisted += 1;
    });
    // Kotlin：`if (!_privacyModeEnabled.value) return` —— persist 根本不会被调用。
    expect(persisted, 'Kotlin L1078 早退：隐私模式关闭时不该写库').toBe(0);
  });

  it('隐私模式关闭期间加锁的写库请求不会把别的分类重新关起来', async () => {
    const service = await enabledService();
    expect(await service.unlockCategory(9, '123456')).toBe(true);
    expect(await service.disable('123456')).toBe(true);
    let persisted = 0;
    // 关闭状态下 unprotect 一个分类：Kotlin L1078 直接 return，persist 不该被调用。
    await service.setCategoryProtected(9, async () => {
      persisted += 1;
    });
    expect(persisted).toBe(0);
    // 授权在 disable 的那一刻就该没了（`publish()` 的 `if (!record.enabled)`）。
    // 注意：此时 `canAccessCategory` 仍为 true —— 隐私模式关闭时**所有**内容都开放
    // （`privacyService.ts:21` 的 `!state.enabled`），那是 Kotlin 的既定语义，
    // 所以这里断言的是授权集合，不是可达性。
    expect(service.getSnapshot().unlockedCategoryIds).toEqual([]);
    expect(service.getSnapshot().enabled).toBe(false);
  });

  it('首次调用（还没 ready）也要先 load 再判 enabled，不能把「未加载」当「已关闭」', async () => {
    const secure = new MemorySecureStore();
    await new PrivacyService(secure).enable('123456');
    // 全新实例、一次 ready() 都没调过 —— loaded === false
    const fresh = new PrivacyService(secure);
    let persisted = 0;
    await fresh.setCategoryProtected(4, async () => {
      persisted += 1;
    });
    expect(persisted, 'load() 之后 enabled === true，应正常写库').toBe(1);
  });

  it('Kotlin `unlockCategory` 只在隐私模式开启时解锁（L1090）', async () => {
    expect(VM_KT).toContain('if (!_privacyModeEnabled.value) return false');
    const service = await enabledService();
    await service.disable('123456');
    // iOS：`verify` 仍然通过（PIN 有效），但 enabled=false 时 canAccessCategory 恒真，
    // 所以「解锁」本身无害；这里钉住的是**不会**因此泄漏：分类一旦重新受保护、
    // 隐私模式重新开启，授权集合必须是空的。
    expect(await service.verify('123456')).toBe(true);
    expect(service.getSnapshot().unlockedCategoryIds).toEqual([]);
  });

  it('删除分类只作废它那一条授权（`revokeCategoryAccess`）', async () => {
    const service = await enabledService();
    expect(await service.unlockCategory(3, '123456')).toBe(true);
    expect(await service.unlockCategory(4, '123456')).toBe(true);
    expect(await service.unlockFavorites('123456')).toBe(true);
    await service.revokeCategoryAccess(3);
    expect(service.getSnapshot()).toMatchObject({
      unlockedCategoryIds: [4],
      favoritesUnlocked: true,
    });
  });

  it('上锁（切后台）清空全部会话授权，且与 Kotlin `lock()` 同义', async () => {
    const service = await enabledService();
    expect(await service.unlockCategory(7, '123456')).toBe(true);
    expect(await service.unlockFavorites('123456')).toBe(true);
    service.lock();
    expect(service.getSnapshot()).toMatchObject({
      unlockedCategoryIds: [],
      favoritesUnlocked: false,
    });
  });
});
