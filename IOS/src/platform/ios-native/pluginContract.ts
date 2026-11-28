/**
 * 插件方法「是否真的登记在原生侧」的唯一可信判据。
 *
 * ## 为什么不能 `typeof plugin.method === 'function'`
 *
 * Capacitor 8 的 `registerPlugin` 返回 `Proxy`，`get` 命中 `default` 分支就返回
 * `createPluginMethodWrapper(prop)`（见 `node_modules/@capacitor/core/dist/index.js:157-171`）。
 * 那个 wrapper 对**任意**属性名都是函数。于是：
 *
 * ```ts
 * if (typeof device.processExitReasons !== 'function') return [];  // 永远不成立
 * await device.processExitReasons({ maxRecords });                 // 必然 reject
 * ```
 *
 * 两行合起来的实际语义是「每次都发一次注定失败的桥调用，再用 catch 把失败吞成默认值」。
 * 降级结论也许对，理由是假的 —— 而这正是「TS ↔ Swift 契约不诚实」的典型形态。
 *
 * ## 可信判据是什么
 *
 * 原生侧在 webview 启动时把自己**已登记**的插件与方法注入 `window.Capacitor.PluginHeaders`
 * （`@capacitor/ios/Capacitor/Capacitor/JSExport.swift:96-124`，含 `pluginMethods` 里
 * 每一个 `CAPPluginMethod(name:)`，外加 `addListener` / `removeListener` /
 * `removeAllListeners` / `checkPermissions` / `requestPermissions`）。
 * 这份表就是 JS 与 Swift 的**同一份**契约来源，所以：
 *
 *   · 有表、有方法   → 可以调；
 *   · 有表、无方法   → 原生没实现，**不要调**（调了只会 reject）；
 *   · 没有表（jsdom / 浏览器 / 早期初始化）→ `unknown`，由调用方按自己的 fail-closed 策略处理。
 *
 * 本模块只做判定，不缓存跨例状态，也不吞错。
 */

/** 原生侧方法清单：`null` = 拿不到（非原生环境 / 尚未注入），不是「没有」。 */
export type PluginMethodTable = ReadonlySet<string> | null;

interface CapacitorPluginHeader {
  readonly name?: unknown;
  readonly methods?: readonly { readonly name?: unknown }[];
}

/** 直接读 `globalThis.Capacitor.PluginHeaders`（原生注入），拿不到就返回 `null`。 */
function pluginHeaders(): readonly CapacitorPluginHeader[] | null {
  const capacitor = (globalThis as { Capacitor?: { PluginHeaders?: unknown } }).Capacitor;
  const headers = capacitor?.PluginHeaders;
  return Array.isArray(headers) ? (headers as readonly CapacitorPluginHeader[]) : null;
}

/**
 * 某个 jsName 已登记的方法名集合。
 *
 * @returns `null` —— 拿不到原生清单（jsdom、浏览器预览、注入尚未发生）；调用方必须自己决定
 *   fail-open（照旧尝试）还是 fail-closed（当作不可用）。本仓库里**诊断/可选**能力一律
 *   fail-closed（不调用未登记的方法），因为这正是「不伪造能力」的含义。
 */
export function registeredPluginMethods(jsName: string): PluginMethodTable {
  const headers = pluginHeaders();
  if (headers === null) return null;
  const header = headers.find((entry) => entry?.name === jsName);
  if (header === undefined || !Array.isArray(header.methods)) return null;
  const names = new Set<string>();
  for (const method of header.methods) {
    if (typeof method?.name === 'string') names.add(method.name);
  }
  return names;
}

/**
 * 该方法能否调用。
 *
 * `'unavailable'` = 原生清单在、但没有这个方法（或插件根本没注册）→ **不要调**。
 * `'unknown'` = 拿不到清单 → 由调用方策略决定（本仓库的可选能力据此按不可用处理）。
 */
export function pluginMethodAvailability(
  jsName: string,
  method: string,
): 'available' | 'unavailable' | 'unknown' {
  const methods = registeredPluginMethods(jsName);
  if (methods === null) return 'unknown';
  return methods.has(method) ? 'available' : 'unavailable';
}

/**
 * 可选能力的判定：只有**确证**已登记才算可用。
 *
 * 与 `pluginMethodAvailability(...) === 'available'` 等价，但把「没有证据」也归到
 * 不可用 —— 用在「没有这个方法就降级」的分支上，读起来就是那句结论本身。
 */
export function hasRegisteredMethod(jsName: string, method: string): boolean {
  return pluginMethodAvailability(jsName, method) === 'available';
}

/**
 * 明显未登记时的统一错误文案（用于**必需**能力的 fail-closed，而不是可选能力的降级）。
 *
 * 措辞里带上 jsName 与方法名：真机上这条文案就是「谁没实现」的唯一线索。
 */
export function unregisteredMethodMessage(jsName: string, method: string): string {
  return `${jsName}.${method}() 未在原生插件里登记（Capacitor.PluginHeaders 里没有该方法）`;
}
