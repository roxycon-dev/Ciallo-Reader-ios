import { describe, expect, it } from 'vitest';
import {
  canSaveVaultEntry,
  VAULT_PASSWORD_MASK,
  vaultSourceOptions,
  type VaultSourceOption,
} from '@ui/pages/CredentialVaultScreen';

/**
 * `ui/CredentialVaultScreen.kt`（320 行）的移植门禁 —— 纯逻辑部分。
 *
 * 组件渲染依赖 `@core/data/credentialVault` 的异步存储，那部分已由
 * `tests/unit/credentialVault.test.ts` 的 15 条钉住；这里只钉界面层的三条判据，
 * 它们各自都有「写错了界面会看起来正常但功能坏掉」的特征。
 */

const SOURCES: VaultSourceOption[] = [
  { id: 'zlibrary', name: 'Z-Library', requiresLogin: true },
  { id: 'picacg', name: 'Picacg', requiresLogin: true },
  { id: 'fanqie', name: '番茄小说', requiresLogin: false },
];

describe('vaultSourceOptions（Kotlin L74-76）', () => {
  it('有需要登录的源时只列它们', () => {
    expect(vaultSourceOptions(SOURCES).map((s) => s.id)).toEqual(['picacg', 'zlibrary']);
  });

  it('一个都没有时**回退成全部源**（`ifEmpty { sources }`）', () => {
    // 少了这条，只装了免登录源的 App 在「添加账号」里会看到空列表、无法选源。
    const onlyPublic = SOURCES.filter((s) => !s.requiresLogin);
    expect(vaultSourceOptions(onlyPublic).map((s) => s.id)).toEqual(['fanqie']);
  });

  it('按 name 排序（Kotlin `sortedBy { it.name }`）', () => {
    const names = vaultSourceOptions(SOURCES).map((s) => s.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
  });

  it('空输入返回空数组，不抛', () => {
    expect(vaultSourceOptions([])).toEqual([]);
  });
});

describe('canSaveVaultEntry（Kotlin L250）', () => {
  it('三个字段都非空才可保存', () => {
    expect(canSaveVaultEntry('zlibrary', 'user', 'pass')).toBe(true);
  });

  it('任一为空或纯空白 → 不可保存', () => {
    expect(canSaveVaultEntry('', 'user', 'pass')).toBe(false);
    expect(canSaveVaultEntry('zlibrary', '', 'pass')).toBe(false);
    expect(canSaveVaultEntry('zlibrary', 'user', '')).toBe(false);
    // 纯空白：Kotlin 的 `isNotBlank()` 同样判 false
    expect(canSaveVaultEntry('  ', 'user', 'pass')).toBe(false);
    expect(canSaveVaultEntry('zlibrary', '  ', 'pass')).toBe(false);
    expect(canSaveVaultEntry('zlibrary', 'user', '  ')).toBe(false);
  });
});

describe('密码掩码', () => {
  it('是 8 个圆点而非空串 —— 未显示时不能看起来像"没有密码"', () => {
    expect(VAULT_PASSWORD_MASK).toBe('••••••••');
    expect(VAULT_PASSWORD_MASK).toHaveLength(8);
  });
});
