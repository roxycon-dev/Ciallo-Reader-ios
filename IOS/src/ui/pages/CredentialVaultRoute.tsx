/**
 * `credentialVault` paper 路由的宿主 —— 对应 `MainActivity.kt:2050` 的
 *
 *   paperComposable("credential_vault", navController, revealContent = true) {
 *       com.example.ui.CredentialVaultScreen(
 *           sources = sourceViewModel.allSources.collectAsStateWithLifecycle().value,
 *           onBack = { navController.dismissPaperPage() },
 *       )
 *   }
 *
 * 为什么单独一个文件而不是内联在 App.tsx 里：
 *   这里要做三件平台注入（secure store → `CredentialVault`、剪贴板、来源列表），
 *   内联会把 App.tsx 的渲染树撑得更长；而这个文件可以被单独测试。
 *
 * 三个注入的 Kotlin 对应物：
 *   · `CredentialVault.get(context)`      → `new CredentialVault(platform.secure)`。
 *     iOS 侧 `platform.secure` 是 `KeychainSecureStore`（Capacitor Keychain），
 *     与 Android 的 `EncryptedSharedPreferences`（Keystore 主密钥）同级别。
 *   · `LocalContext` + `copyToClipboard()` → `platform.clipboard.writeText()`。
 *     `core/` 不许碰 `navigator`（coreLayerPurity 门禁），所以必须走端口。
 *   · `sourceViewModel.allSources`         → `getLibraryRuntime()?.sourceManager`。
 *     取**全部**源，`CredentialVaultScreen` 内部再按 `requiresLogin` 过滤
 *     （`vaultSourceOptions` 的 `ifEmpty { sources }` 回退也依赖这一点：
 *     只传需要登录的源，回退分支就永远拿不到「全部源」）。
 */
import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { getPlatform } from '@platform/index';
import { getLibraryRuntime } from '@core/library/libraryRuntime';
import { CredentialVault } from '@core/data/credentialVault';
import { tr } from '@core/i18n/locale';
import { CredentialVaultScreen, type VaultSourceOption } from '@ui/pages/CredentialVaultScreen';
import { useAppStore } from '@ui/state/appStore';
import { showToast } from '@ui/toast';

/** 缓存上一次快照：源列表不变时返回**同一个数组对象**，`useSyncExternalStore` 才不会死循环。 */
let cachedSnapshot: VaultSourceOption[] = [];
let cachedKey = '';

function readAllSourcesSnapshot(): VaultSourceOption[] {
  const manager = getLibraryRuntime()?.sourceManager;
  if (manager === null || manager === undefined) return cachedSnapshot;
  const list = manager.allSources.value;
  // key 用 id+name+requiresLogin 拼：任一变化才重建数组。
  const key = list.map((source) => `${source.id}\u0000${source.name}\u0000${String(source.requiresLogin)}`).join('\u0001');
  if (key === cachedKey) return cachedSnapshot;
  cachedKey = key;
  cachedSnapshot = list.map((source) => ({
    id: source.id,
    name: source.name,
    requiresLogin: source.requiresLogin,
  }));
  return cachedSnapshot;
}

function subscribeAllSources(onChange: () => void): () => void {
  const manager = getLibraryRuntime()?.sourceManager;
  if (manager === null || manager === undefined) return () => {};
  return manager.allSources.subscribe(() => { onChange(); });
}

export function CredentialVaultRoute() {
  const goBack = useAppStore((state) => state.goBack);
  const platform = useMemo(() => getPlatform(), []);
  const vault = useMemo(() => new CredentialVault(platform.secure), [platform]);

  /**
   * `sourceViewModel.allSources`：全部已注册的源（含未启用的），交给页面自己过滤。
   *
   * 为什么是 `useSyncExternalStore` 而不是 `useMemo` / `useState`+`useEffect`：
   *   · `getLibraryRuntime()` 读的是**渲染期之外的全局可变状态**，`useMemo` 无法被
   *     React Compiler 证明稳定（报 `Existing memoization could not be preserved`）；
   *   · `useEffect` 里同步 `setState` 被 `react-hooks/set-state-in-effect` 判错。
   * `useSyncExternalStore` 正是「订阅外部 store」的标准入口，两个问题都不存在，
   * 而且 `allSources` 本身就是 Signal（有 `value` + `subscribe`），语义天然吻合。
   *
   * `getSnapshot` 必须返回**引用稳定**的值，否则会无限重渲染：这里用「序列化成 key
   * 再在闭包里缓存」的办法 —— 源列表不变时返回同一个数组对象。
   */
  const sources = useSyncExternalStore(subscribeAllSources, readAllSourcesSnapshot, readAllSourcesSnapshot);

  /**
   * 剪贴板 + 提示。
   *
   * Kotlin 是 `copyToClipboard(context, text)` 后再 `AppToast.makeText(...)`：
   * 先复制、再提示。这里保持同序，且**复制失败也要提示**（否则用户以为复制成功了）。
   *
   * 这里包一层 memo：`CredentialVaultScreen` 会把它透传进每一行 `VaultRow`，
   * 每次渲染换新函数会让整张表重渲染。
   */
  const onCopy = useCallback((label: string, text: string): void => {
    void platform.clipboard
      .writeText(text)
      .then(() => { showToast(label); })
      .catch(() => { showToast(tr('复制失败'), { kind: 'error' }); });
  }, [platform]);

  const onBack = useCallback(() => { goBack('settings'); }, [goBack]);

  const onNotice = useCallback((message: string) => { showToast(message); }, []);

  return (
    <CredentialVaultScreen
      sources={sources}
      vault={vault}
      onBack={onBack}
      onCopy={onCopy}
      onNotice={onNotice}
    />
  );
}
