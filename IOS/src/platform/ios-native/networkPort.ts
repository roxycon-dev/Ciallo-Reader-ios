/**
 * 网络类型探测的原生实现（iOS）。
 *
 * 对应 Android `ui/comic/ComicPageLoader.kt:696-703` 的
 * `wifiConnectedOrUnmetered()`：`ConnectivityManager.activeNetwork` +
 * `getNetworkCapabilities(...).hasTransport(TRANSPORT_WIFI) ||
 *  hasCapability(NET_CAPABILITY_NOT_METERED)`。
 *
 * 当前 iOS 插件通过 SCNetworkReachability 返回连接类型，不能验证服务可用性。
 * 仅 Wi-Fi 预加载沿用原有策略：未知类型不放行，插件异常时放行。
 */
import { Network } from '@capacitor/network';
import type { NetworkPort } from '@platform/interfaces';

export function createNativeNetworkPort(): NetworkPort {
  return {
    async subscribeStatus(changed) {
      const handle = await Network.addListener('networkStatusChange', changed);
      return () => { void handle.remove().catch(() => {}); };
    },
    async getStatus() {
      try {
        const { connected, connectionType } = await Network.getStatus();
        return { connected, connectionType };
      } catch {
        // 诊断页面不能把预加载的容错策略误报为在线。
        return null;
      }
    },
    async wifiConnectedOrUnmetered(): Promise<boolean> {
      try {
        const status = await Network.getStatus();
        // Kotlin L699 `cm.activeNetwork ?: return false` —— 完全无连接 → 拦截。
        if (!status.connected) return false;
        // Kotlin L700-702 —— Wi-Fi 传输放行；cellular 是计费网络 → 拦截。
        return status.connectionType === 'wifi';
      } catch {
        // Kotlin L698 `cm == null → return true` —— 探测不到就放行。
        return true;
      }
    },
  };
}