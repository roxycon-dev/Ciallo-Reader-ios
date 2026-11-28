/**
 * `source/js/ImportedComicSources.kt:205-224` `restrictImportedComicNetwork()` 的
 * **逐跳校验**版本（纯逻辑、可测）。
 *
 * Android 能在 OkHttp 上同时装四道闸：请求拦截器（只放行 `mediaUrl`）、
 * 网络拦截器（每一跳重校验 + 跨域剥凭据）、自定义 `Dns`（每次解析过
 * `checkAddress`）、`Proxy.NO_PROXY`。iOS 的 URLSession / Capacitor 原生 HTTP
 * **只暴露其中一部分**，本文件把「能真做的」与「做不到的」分清楚，
 * 并且**在能做的部分做得比 Android 更强**：
 *
 * | 闸 | Android | 本文件 / iOS |
 * |---|---|---|
 * | ① 每个请求 URL 过 `mediaUrl`（合法 http(s) + `SourceNetworkPolicy` + 无 userinfo） | 请求拦截器 | ✅ `planImportedRequest()` |
 * | ② 每一跳重定向都过 `SourceNetworkPolicy` | 网络拦截器（跟随后检查） | ✅ `nextImportedRedirect()`（**跟随前**检查，更强） |
 * | ③ 跨域剥 `Cookie`/`Authorization`/`Proxy-Authorization` | 网络拦截器 | ✅ `nextImportedRedirect()` |
 * | ④ 内部标记头 `X-Ciallo-Imported-Source` 永不外发 | 网络拦截器 | ✅ 两个函数都剥 |
 * | ⑤ 每次 DNS 解析结果过 `checkAddress`（防重绑定） | 自定义 `Dns` | ❌ **iOS 无 pre-connect 钩子**（见下） |
 * | ⑥ `Proxy.NO_PROXY` | `.proxy(NO_PROXY)` | ❌ **iOS 无「忽略系统代理」开关**（见下） |
 *
 * ⑤⑥ 的处理原则是**不为不存在的钩子编造保证**：
 *  - ⑤：`checkSourceUrl()`（`mediaUrl` 内部调用）能挡住**字面量**内网地址与
 *    `localhost` 一类主机名，但「公网域名先解析到公网 IP、再重绑定到 127.0.0.1」
 *    这一步在 URLSession 里不可见 —— 因此本端把 DNS 闸显式标为
 *    `IMPORTED_SOURCE_DNS_HOOK = 'unavailable'`，而不是假装已经装上。
 *  - ⑥：`URLSessionConfiguration` 没有「禁用已配置代理」的公开 API。用户系统
 *    代理仍然生效，这一点也标成 `'unavailable'`。
 *
 * 因为 ⑤⑥ 装不上，本文件的策略是**收紧而不是放宽**：所有导入源的宿主请求
 * 都必须走 `planImportedRequest()` + 手动逐跳（`redirect: 'manual'`），
 * 任何「跟随了但没检查」的路径一律不存在。原生层若返回无法解析的 3xx
 * （拿不到 `Location`），调用方必须**抛错**，不允许默默当作成功。
 */

import {
  MEDIA_SCOPE_HEADER,
  ImportedSourceError,
  importedMediaScope,
  importedMediaUrl,
  importedRequestHeaders,
  type ImportedSourceNetworkPolicy,
} from './importedComicSources';
import { checkSourceUrl } from '../networkCalls';

/** Displayed when the platform cannot guarantee a checked, direct connection. */
export const IMPORTED_SOURCE_NETWORK_UNAVAILABLE = '本地漫画源目前仅支持离线执行，联网需要原生安全传输';

const importedMediaPrefix = 'ciallo-imported-media:';

export function isImportedMediaReference(reference: string | null | undefined): reference is `${typeof importedMediaPrefix}${string}` {
  return reference?.startsWith(importedMediaPrefix) === true;
}

/** Persist the network scope in the reference passed to caches and media views. */
export function createImportedMediaReference(scope: string, raw: string): string | null {
  if (importedMediaScope(scope) === null || raw.length > 16384) return null;
  const url = importedMediaUrl(raw, IMPORTED_SOURCE_NETWORK_POLICY);
  return url === null ? null : `${importedMediaPrefix}${scope}:${encodeURIComponent(url)}`;
}

export function parseImportedMediaReference(reference: string): { scope: string; url: string } | null {
  if (!isImportedMediaReference(reference)) return null;
  const offset = reference.indexOf(':', importedMediaPrefix.length);
  if (offset < 0 || reference.length > 65536) throw new ImportedSourceError('导入源媒体地址无效');
  const scope = importedMediaScope(reference.slice(importedMediaPrefix.length, offset));
  let url: string | null = null;
  try { url = importedMediaUrl(decodeURIComponent(reference.slice(offset + 1)), IMPORTED_SOURCE_NETWORK_POLICY); }
  catch { /* invalid percent encoding */ }
  if (scope === null || url === null) throw new ImportedSourceError('导入源媒体地址无效');
  return { scope, url };
}

/**
 * `com.example.source.SourceNetworkPolicy.check(url, null)` 的 TS 落点
 * （`@core/source/networkCalls` 的 `checkSourceUrl`，第二参数 `allowedPrivateHost`
 * 传 `null` 与 Kotlin 一致 —— 本地源**没有**任何可放行的内网主机）。
 */
export const IMPORTED_SOURCE_NETWORK_POLICY: ImportedSourceNetworkPolicy = {
  check(url: URL): void {
    checkSourceUrl(url.toString());
  },
};


/** Android `redirects < 20`（`ReaderHttpPlugin.swift:418` 同值）；本地源取更小的 5。 */
export const IMPORTED_MAX_REDIRECTS = 5;

/** ⑤ 的诚实取值：iOS 没有可用于策略校验的 pre-connect DNS 钩子。 */
export const IMPORTED_SOURCE_DNS_HOOK = 'unavailable' as const;
/** ⑥ 的诚实取值：iOS 无法强制 `NO_PROXY`。 */
export const IMPORTED_SOURCE_PROXY_HOOK = 'unavailable' as const;

/** 一次已经过策略校验的请求（`headers` 已剥掉内部标记头）。 */
export interface ImportedPlannedRequest {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
}

/** 无条件剥掉内部标记头（Android `removeHeader(MEDIA_SCOPE_HEADER)`）。 */
function withoutScopeHeader(headers: Readonly<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (name.toLowerCase() === MEDIA_SCOPE_HEADER.toLowerCase()) continue;
    out[name] = value;
  }
  return out;
}

/** `URL.host` — 端口不同也算不同 host（Android 比的是 `url.host`，含端口）。 */
function hostOf(url: URL): string {
  return url.host.toLowerCase();
}

/**
 * 第一个请求：`mediaUrl(url)` 必须放行，否则抛「导入源不允许访问该地址」
 * （Android 的 `require(mediaUrl(...) != null)`）。
 *
 * 返回的 `url` 是 URL 规范化的结果（`parsed.toString()`），与 Kotlin
 * `parsed.toString()` 一致；`headers` 已剥掉内部标记头。
 */
export function planImportedRequest(
  url: string,
  headers: Readonly<Record<string, string>>,
  policy: ImportedSourceNetworkPolicy,
): ImportedPlannedRequest {
  const canonical = importedMediaUrl(url, policy);
  if (canonical === null) throw new ImportedSourceError('导入源不允许访问该地址');
  return { url: canonical, headers: withoutScopeHeader(headers) };
}

/**
 * 下一跳：把 `Location` 相对当前 URL 解析，过 `mediaUrl`，必要时剥凭据。
 *
 * 三处与 Android 逐条对齐：
 *  - 判据是「重定向后的 host ≠ 原始请求的 host」—— 所以必须传 `originalHost`
 *    （整条链的**第一跳**），不是「上一跳」；
 *  - `Location` 解析失败 / 非 http(s) / 带 userinfo → 拒绝（`mediaUrl` 已覆盖后两者）；
 *  - 标记头无论是否跨域都剥。
 *
 * 与 Android 的**强度差异**（更强，不更弱）：Android 是先跟随再在网络拦截器里
 * 检查，本端在跟随**之前**检查，坏跳的请求根本不会发出去。
 */
export function nextImportedRedirect(
  originalHost: string,
  currentUrl: string,
  location: string,
  headers: Readonly<Record<string, string>>,
  policy: ImportedSourceNetworkPolicy,
): ImportedPlannedRequest {
  const trimmed = location.trim();
  if (trimmed === '') throw new ImportedSourceError('导入源不允许访问该地址');
  let resolved: string;
  try {
    resolved = new URL(trimmed, currentUrl).toString();
  } catch {
    throw new ImportedSourceError('导入源不允许访问该地址');
  }
  const canonical = importedMediaUrl(resolved, policy);
  if (canonical === null) throw new ImportedSourceError('导入源不允许访问该地址');
  const finalHost = hostOf(new URL(canonical));
  const stripped = importedRequestHeaders(originalHost, finalHost, withoutScopeHeader(headers));
  return { url: canonical, headers: stripped };
}

/**
 * 从响应的 header 集合里读出 `Location`（大小写不敏感）。
 *
 * 读不到就是 `null` → 调用方必须**抛错**（fail closed）：拿不到目标地址
 * 就没法校验，放过等于让原生层替我们跟了一条没检查的跳。
 */
export function importedRedirectLocation(
  headers: Readonly<Record<string, string>>,
): string | null {
  for (const [name, value] of Object.entries(headers)) {
    if (name.toLowerCase() !== 'location') continue;
    return typeof value === 'string' && value.trim() !== '' ? value : null;
  }
  return null;
}

/** 是否是需要跟进的 3xx（300/304 无 Location 语义，故只认 301/302/303/307/308）。 */
export function isImportedRedirectStatus(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

/** Kotlin `HttpUrl.host` 的取值口径（含端口），供调用方比对第一跳。 */
export function importedRequestHost(url: string): string {
  return hostOf(new URL(url));
}

/**
 * 把「四道闸里 iOS 真能装上的部分」汇总成描述符，供装配处与报告引用。
 *
 * 与 `importedComicNetworkRestriction()`（core 的 Kotlin 四闸汇总）不同：
 * 这里的每一项都标注了**本端是否真的存在对应钩子**，不存在的显式写
 * `'unavailable'` —— 不做「声明了但没接」的表面工程。
 */
export interface ImportedComicNetworkPlan {
  readonly maxRedirects: number;
  readonly redirectMode: 'manual';
  readonly mediaScopeHeader: typeof MEDIA_SCOPE_HEADER;
  readonly requestGate: typeof planImportedRequest;
  readonly redirectGate: typeof nextImportedRedirect;
  readonly dnsHook: typeof IMPORTED_SOURCE_DNS_HOOK;
  readonly proxyHook: typeof IMPORTED_SOURCE_PROXY_HOOK;
}

export function importedComicNetworkPlan(): ImportedComicNetworkPlan {
  return {
    maxRedirects: IMPORTED_MAX_REDIRECTS,
    redirectMode: 'manual',
    mediaScopeHeader: MEDIA_SCOPE_HEADER,
    requestGate: planImportedRequest,
    redirectGate: nextImportedRedirect,
    dnsHook: IMPORTED_SOURCE_DNS_HOOK,
    proxyHook: IMPORTED_SOURCE_PROXY_HOOK,
  };
}
