/**
 * privacyServiceKotlinParity.test.ts — `PrivacyService` 与 Android 权威的两处
 * **语义**对齐（不是文案，是「谁能解锁、改密算不算上锁」）。
 *
 * 权威（`tests/reference/android/app/src/main/java/com/example/MainViewModel.kt`，
 * 与只读的 `../novel-reader@a9c3baa4` 逐字一致）：
 *
 *   L1089-1094 `unlockCategory(categoryId, pin)`：
 *       if (!_privacyModeEnabled.value) return false          // ① 先看总开关
 *       if (!withContext(Default) { privacy.verifyPin(pin) }) return false  // ② 才验 PIN
 *       _unlockedCategoryIds.value = … + categoryId
 *
 *   L1073-1074 `changePrivacyPin(oldPin, newPin)`：
 *       = withContext(Default) { privacy.changePin(oldPin, newPin) }
 *       —— 全函数**没有** `_unlockedCategoryIds` / `_favoritesUnlocked` 的任何写入，
 *       改密不当成「上锁」。
 *
 * 对应到 `PrivacyService`：
 *   · `unlockCategory` / `unlockFavorites` 必须在 `verify()` **之前**判总开关；
 *     否则「隐私模式关闭 + 连输错 PIN」会累计 `pin_failures`，重新开启后第一次
 *     验证直接吃 30s 冷却 —— Kotlin 的 L1090 早退根本不会跑 verifyPin。
 *   · `change()` 成功后不得 `lock()`：Kotlin 保留本次进程的解锁授权。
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

/** Kotlin `fun …` 的完整函数体（含大括号）。签名按原文传入，找不到就让断言红。 */
function kotlinBlock(source: string, signature: string): string {
  const start = source.indexOf(signature);
  expect(start, `Kotlin 里找不到 ${signature} —— 源文件结构变了？`).toBeGreaterThanOrEqual(0);
  const open = source.indexOf('{', start);
  expect(open, `${signature} 没有函数体`).toBeGreaterThanOrEqual(0);
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    const char = source[index];
    if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(open, index + 1);
    }
  }
  throw new Error(`${signature} 大括号不平衡`);
}

const UNLOCK_BODY = kotlinBlock(
  VM_KT,
  'suspend fun unlockCategory(categoryId: Int, pin: String): Boolean',
);
const CHANGE_BODY = kotlinBlock(
  VM_KT,
  'suspend fun changePrivacyPin(oldPin: String, newPin: String): Boolean',
);

async function enabledService(secure = new MemorySecureStore()): Promise<PrivacyService> {
  const service = new PrivacyService(secure);
  expect(await service.enable('123456')).toBe(true);
  return service;
}

describe('Kotlin MainViewModel：解锁 / 改密的锚点', () => {
  it('unlockCategory 先判总开关、再验 PIN（L1090 在 L1091 之前）', () => {
    expect(UNLOCK_BODY).toContain('if (!_privacyModeEnabled.value) return false');
    expect(UNLOCK_BODY).toContain('privacy.verifyPin(pin)');
    expect(UNLOCK_BODY.indexOf('if (!_privacyModeEnabled.value) return false')).toBeLessThan(
      UNLOCK_BODY.indexOf('privacy.verifyPin(pin)'),
    );
    expect(UNLOCK_BODY).toContain('_unlockedCategoryIds.value = _unlockedCategoryIds.value + categoryId');
  });

  it('changePrivacyPin 不写 `_unlockedCategoryIds`（改密不是上锁）', () => {
    expect(CHANGE_BODY).toContain('privacy.changePin(oldPin, newPin)');
    expect(CHANGE_BODY).not.toContain('_unlockedCategoryIds');
    expect(CHANGE_BODY).not.toContain('_privacyModeEnabled');
  });
});

describe('隐私模式关闭时：不发会话授权，也不消耗失败次数（Kotlin L1090 早退）', () => {
  it('关闭后 unlockCategory 一律 false，且正确 / 错误 PIN 都不进 verify', async () => {
    const service = await enabledService();
    expect(await service.disable('123456')).toBe(true);
    expect(service.getSnapshot()).toMatchObject({
      enabled: false,
      failures: 0,
      unlockedCategoryIds: [],
    });

    // 错误 PIN：Kotlin 在 L1090 就 return，L1091 的 verifyPin 不会跑 → 不计数。
    expect(await service.unlockCategory(7, '000000')).toBe(false);
    expect(service.getSnapshot().failures, '关闭态不该累计 pin_failures').toBe(0);

    // 正确 PIN 也不发授权（Kotlin 同样 return false）。
    expect(await service.unlockCategory(7, '123456')).toBe(false);
    expect(service.getSnapshot().unlockedCategoryIds).toEqual([]);
  });

  it('重新开启隐私模式后，不会继承关闭期间那次「解锁」', async () => {
    const service = await enabledService();
    expect(await service.disable('123456')).toBe(true);
    expect(await service.unlockCategory(7, '123456')).toBe(false);
    expect(await service.enable('123456')).toBe(true);
    expect(service.canAccessCategory({ id: 7, isProtected: true })).toBe(false);
    // 重新验证才拿得到授权。
    expect(await service.unlockCategory(7, '123456')).toBe(true);
    expect(service.canAccessCategory({ id: 7, isProtected: true })).toBe(true);
  });

  it('「我喜欢的」同一口径：关闭态不放行', async () => {
    const service = await enabledService();
    expect(await service.disable('123456')).toBe(true);
    expect(await service.unlockFavorites('123456')).toBe(false);
    expect(service.getSnapshot().favoritesUnlocked).toBe(false);
    expect(service.getSnapshot().failures).toBe(0);
  });

  it('开启态仍按 Kotlin 走 verify：错误 PIN 计数 +1（不因上面的早退被误伤）', async () => {
    const service = await enabledService();
    expect(await service.unlockCategory(7, '000000')).toBe(false);
    expect(service.getSnapshot().failures).toBe(1);
    expect(service.getSnapshot().unlockedCategoryIds).toEqual([]);
    expect(await service.unlockCategory(7, '123456')).toBe(true);
    expect(service.getSnapshot().failures).toBe(0);
  });
});

describe('改密不撤销已发放的会话授权（Kotlin changePrivacyPin 无清理逻辑）', () => {
  it('change(旧, 新) 成功后分类与收藏的解锁原样保留', async () => {
    const service = await enabledService();
    expect(await service.unlockCategory(7, '123456')).toBe(true);
    expect(await service.unlockCategory(8, '123456')).toBe(true);
    expect(await service.unlockFavorites('123456')).toBe(true);

    expect(await service.change('123456', '654321')).toBe(true);

    expect(service.getSnapshot()).toMatchObject({
      enabled: true,
      favoritesUnlocked: true,
      unlockedCategoryIds: [7, 8],
    });
    expect(service.canAccessCategory({ id: 7, isProtected: true })).toBe(true);
    expect(await service.verify('654321')).toBe(true);
    expect(await service.verify('123456')).toBe(false);
  });

  it('改密失败（旧 PIN 错）同样不碰授权', async () => {
    const service = await enabledService();
    expect(await service.unlockCategory(7, '123456')).toBe(true);
    expect(await service.change('000000', '654321')).toBe(false);
    expect(service.getSnapshot().unlockedCategoryIds).toEqual([7]);
    expect(await service.verify('123456')).toBe(true);
  });
});
