/** iOS remote requests use ReaderHttp / URLSession with exact entity bytes,
 * a bounded native spool and real cancellation. Bundled assets and browser
 * preview use fetch. Legacy transport encoding helpers remain for injected
 * adapters; production native responses carry bytes directly. */
import type { HttpClient, HttpHeader, HttpRequest, HttpResponse, HttpStreamResponse } from '@platform/interfaces';
import { httpResponseLimit, readHttpResponseBytes } from '@platform/httpResponseBytes';
import { requestHeaders } from '@platform/httpHeaders';
import { MEDIA_SCOPE_HEADER, importedMediaScope } from '@core/source/js/importedComicSources';

/** Android `SharedHttpTransport` 的默认 `Accept`。 */
export const DEFAULT_HEADERS: HttpHeader = {
  Accept: 'application/json, text/plain, */*',
};

/** Transport adapter options; AbortSignal remains inside JavaScript. */
export interface NativeHttpRequestOptions {
  progressive?: boolean;
  maxResponseBytes?: number;
  signal?: AbortSignal;
  redirect?: 'follow' | 'manual' | 'error';
  /** Per-request custom-source opt-in; never affects browser fetch or other requests. */
  insecureTls?: boolean;
  /**
   * Route through the native restricted-source transport (iOS 17+ SOCKS5
   * loopback proxy). Native-only: absent `ReaderHttp` support must fail closed.
   */
  restrictedSource?: boolean;
  disableRedirects?: boolean;
  url: string;
  method: string;
  headers?: Record<string, string>;
  /** 原生侧只接受 string / JSON；二进制走 `dataType: 'file'` + base64。 */
  data?: unknown;
  dataType?: 'file' | 'formData';
  responseType?: 'arraybuffer' | 'blob' | 'json' | 'text' | 'document';
  connectTimeout?: number;
  readTimeout?: number;
}

/** Production uses body bytes; data supports existing injected adapters. */
export interface NativeHttpResponse {
  body?: Uint8Array;
  /** `arraybuffer`/`blob` → base64 字符串；`application/json` → 已解析的 JS 值。 */
  data: unknown;
  status: number;
  /** iOS 侧 `lowerCaseHeaderDictionary` 已把键小写化。 */
  headers?: Record<string, string>;
  url?: string | null;
}

export interface NativeHttpTransport {
  managesTimeouts?: boolean;
  request(options: NativeHttpRequestOptions): Promise<NativeHttpResponse>;
  consume?<T>(options: NativeHttpRequestOptions, consumer: (response: HttpStreamResponse) => Promise<T>): Promise<T>;
  /** 受限来源能力（iOS 17+ 的 loopback SOCKS5 代理）；旧原生端没有该方法。 */
  restrictedSourceCapability?(): Promise<{ available: boolean }>;
}

/** 原生运行时下 `CapacitorHttp` 缺失时的显式错误（不静默降级到 fetch）。 */
export const NATIVE_HTTP_UNAVAILABLE =
  'ReaderHttp 原生传输层不可用，请检查 URLSession 插件注册与 WKWebView 桥接。';

/** 受限来源请求拿不到原生受限传输层时的显式错误（绝不回落 `fetch`）。 */
export const RESTRICTED_SOURCE_UNAVAILABLE =
  '受限来源 HTTP 传输层不可用：需要 iOS 17+ 且 ReaderHttp 插件支持受限来源能力。';

/** `X-Ciallo-Imported-Source` 标记头重复、取值非法时的显式错误。 */
export const RESTRICTED_SOURCE_MARKER_INVALID = '受限来源标记头无效';

/** 受限来源不允许同时开启不安全 TLS。 */
export const RESTRICTED_SOURCE_INSECURE_TLS = '受限来源不能使用 insecureTls';

/** 受限来源只接受绝对远程 HTTP(S) 地址（打包资源 / 相对路径一律拒绝）。 */
export const RESTRICTED_SOURCE_URL_INVALID = '受限来源请求必须是绝对 HTTP(S) 地址';

/** 标记头解析结果：`request` 已剥掉标记头，`restricted` 表示是否受限来源。 */
export interface RestrictedSourceRequest {
  request: HttpRequest;
  restricted: boolean;
}

function isScopeHeaderName(name: string): boolean {
  return name.toLowerCase() === MEDIA_SCOPE_HEADER.toLowerCase();
}

/**
 * 把内部标记头 `X-Ciallo-Imported-Source` 翻译成 `HttpRequest.restrictedSource`。
 *
 * 四条规则（任一不满足都**抛错**，不静默放行）：
 *  1. 标记头大小写不敏感；同一请求里出现多次 → `RESTRICTED_SOURCE_MARKER_INVALID`
 *     （重复标记可能被下游按不同大小写解释，属于走私风险）；
 *  2. 取值必须通过 `importedMediaScope()`（`import_[a-f0-9]{32}`）校验；
 *  3. 标记头**永不外发** —— 返回的 `headers` 里已被剥掉；
 *  4. 受限来源不允许 `insecureTls`（受限传输层负责 TLS，绕不过去也不该开口子）。
 *
 * 普通请求（无标记、无显式 `restrictedSource`）原样返回同一个对象，
 * 因此既有注入适配器与普通网络行为完全不变。
 */
export function restrictedSourceRequest(req: HttpRequest): RestrictedSourceRequest {
  const headers = req.headers;
  const markerNames = headers === undefined ? [] : Object.keys(headers).filter(isScopeHeaderName);
  if (markerNames.length > 1) throw new Error(RESTRICTED_SOURCE_MARKER_INVALID);
  const markerName = markerNames[0];
  if (markerName !== undefined) {
    const value = headers?.[markerName];
    if (typeof value !== 'string' || importedMediaScope(value) === null) {
      throw new Error(RESTRICTED_SOURCE_MARKER_INVALID);
    }
  }
  const restricted = markerName !== undefined || req.restrictedSource === true;
  if (!restricted) return { request: req, restricted: false };
  if (req.insecureTls === true) throw new Error(RESTRICTED_SOURCE_INSECURE_TLS);
  if (markerName === undefined) return { request: { ...req, restrictedSource: true }, restricted: true };
  const stripped: HttpHeader = {};
  for (const [name, value] of Object.entries(headers ?? {})) {
    if (isScopeHeaderName(name)) continue;
    stripped[name] = value;
  }
  return { request: { ...req, headers: stripped, restrictedSource: true }, restricted: true };
}

/** 受限来源只处理绝对远程 HTTP(S)：打包资源 / 相对路径直接判否（fail closed）。 */
function isAbsoluteRemoteHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/** 原生能力探测；旧原生端没有该方法时记为 `null`（= 不可用）。 */
async function restrictedSourceCapabilityOf(
  transport: NativeHttpTransport,
): Promise<{ available: boolean } | null> {
  if (transport.restrictedSourceCapability === undefined) return null;
  try {
    const result = await transport.restrictedSourceCapability();
    return result !== null && typeof result === 'object' && typeof result.available === 'boolean'
      ? result
      : null;
  } catch {
    return null;
  }
}

/**
 * 本机是否支持「受限来源 HTTP」：原生运行时 + 已注册的 `ReaderHttp` +
 * 新原生方法 `restrictedSourceCapability()` 返回 `{ available: true }`。
 *
 * 旧原生端（没有该方法）或以任何方式失败 → `false`，绝不抛错；调用方据此
 * 决定是否禁用本地导入源的联网能力。
 */
export async function supportsRestrictedSourceHttp(): Promise<boolean> {
  if (!(await isNativeRuntime())) return false;
  try {
    const transport = await loadNativeHttpTransport();
    if (transport === null) return false;
    return (await restrictedSourceCapabilityOf(transport))?.available === true;
  } catch {
    return false;
  }
}

export interface CapacitorHttpClientOptions {
  /** 注入原生传输层（单测 / 将来换其它原生实现）。 */
  transport?: NativeHttpTransport;
  /** 强制走 `fetch`（只在浏览器 dev / Playwright 用；原生运行时忽略）。 */
  forceFetch?: boolean;
}

/** 原生运行时判定：`Capacitor.isNativePlatform() === true`。 */
async function isNativeRuntime(): Promise<boolean> {
  try {
    const mod = (await import('@capacitor/core')) as unknown as {
      Capacitor?: { isNativePlatform?: () => boolean };
    };
    return mod.Capacitor?.isNativePlatform?.() === true;
  } catch {
    return false;
  }
}

let cachedTransport: NativeHttpTransport | null = null;

/** Load the registered byte-preserving plugin only on native iOS. */
export async function loadNativeHttpTransport(): Promise<NativeHttpTransport | null> {
  if (cachedTransport !== null) return cachedTransport;
  if (!(await isNativeRuntime())) return null;
  const { Capacitor } = await import('@capacitor/core');
  if (!Capacitor.isPluginAvailable('ReaderHttp')) return null;
  const { NativeByteHttpTransport } = await import('./nativeByteHttpTransport');
  cachedTransport = new NativeByteHttpTransport();
  return cachedTransport;
}

/** 仅供单测复位模块级缓存。 */
export function resetNativeHttpTransportCache(): void {
  cachedTransport = null;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

/**
 * `NativeHttpResponse.data` → `HttpResponse.body: Uint8Array`。
 * iOS `buildResponse`：JSON content-type 先命中（已解析对象），其余 arraybuffer
 * 分支给 base64。见文件头"已知差异 2"。
 */
export function decodeNativeBody(data: unknown): Uint8Array {
  if (typeof data === 'string') return base64ToBytes(data);
  if (data === null || data === undefined) return new Uint8Array(0);
  return new TextEncoder().encode(JSON.stringify(data) ?? '');
}

/** `HttpRequest.body` → `CapacitorHttp` 的 `data` / `dataType`。 */
export function encodeNativeBody(body: string | Uint8Array): {
  data: unknown;
  dataType?: 'file';
} {
  // 原生 `getRequestData`：`dataType == "file"` → `Data(base64Encoded: stringData)`。
  if (typeof body === 'string') return { data: body };
  return { data: bytesToBase64(body), dataType: 'file' };
}

export class CapacitorHttpClient implements HttpClient {
  private readonly options: CapacitorHttpClientOptions;

  constructor(options: CapacitorHttpClientOptions = {}) {
    this.options = options;
  }

  async supportsRestrictedSourceHttp(): Promise<boolean> {
    try {
      await this.resolveRestrictedTransport();
      return true;
    } catch {
      return false;
    }
  }

  async request(req: HttpRequest): Promise<HttpResponse> {
    httpResponseLimit(req.maxResponseBytes);
    const { request, restricted } = restrictedSourceRequest(req);
    // Bundled assets are served by WKWebView's capacitor:// URL handler, not
    // NSURLSession. Native HTTP only handles absolute remote HTTP(S) requests.
    if (restricted) {
      // Restricted sources never fall back: no bundled asset, no relative path.
      if (!isAbsoluteRemoteHttpUrl(request.url)) throw new Error(RESTRICTED_SOURCE_URL_INVALID);
      const transport = await this.resolveRestrictedTransport();
      return this.nativeRequest(transport, request);
    }
    if (request.url.startsWith('/') && !request.url.startsWith('//')) return this.fetchRequest(request);
    const transport = await this.resolveTransport();
    if (transport === null) return this.fetchRequest(request);
    return this.nativeRequest(transport, request);
  }
  async consume<T>(req: HttpRequest, consumer: (response: HttpStreamResponse) => Promise<T>): Promise<T> {
    httpResponseLimit(req.maxResponseBytes);
    const { request, restricted } = restrictedSourceRequest(req);
    // Restricted sources never fall back: no bundled asset, no relative path.
    if (restricted && !isAbsoluteRemoteHttpUrl(request.url)) throw new Error(RESTRICTED_SOURCE_URL_INVALID);
    const transport = restricted
      ? await this.resolveRestrictedTransport()
      : request.url.startsWith('/') && !request.url.startsWith('//') ? null : await this.resolveTransport();
    if (transport?.consume) return transport.consume({ ...this.nativeOptions(request), progressive: true }, consumer);
    const response = await this.request(request);
    async function* chunks() { yield response.body; }
    return consumer({ status: response.status, headers: response.headers, url: response.url, size: response.body.length, chunks: chunks() });
  }

  /**
   * 原生运行时必须拿到 ReaderHttp；拿不到就抛错。
   * 非原生运行时（或显式 `forceFetch`）返回 null → 走 `fetch`。
   */
  private async resolveTransport(): Promise<NativeHttpTransport | null> {
    if (this.options.transport !== undefined) return this.options.transport;
    if (this.options.forceFetch === true && !await isNativeRuntime()) return null;
    const transport = await loadNativeHttpTransport();
    if (transport !== null) return transport;
    if (await isNativeRuntime()) throw new Error(NATIVE_HTTP_UNAVAILABLE);
    return null;
  }

  /**
   * 受限来源传输层：**只有**真正具备该能力的原生传输才算数。
   *
   * 三道 fail-closed：非原生运行时、注入的适配器没有新方法（旧适配器）、
   * 原生端 `restrictedSourceCapability()` 不为 `true` —— 一律抛错，
   * 绝不回落到 `fetch` 或普通传输层。
   */
  private async resolveRestrictedTransport(): Promise<NativeHttpTransport> {
    let transport: NativeHttpTransport | null;
    try {
      transport = await this.resolveTransport();
    } catch {
      throw new Error(RESTRICTED_SOURCE_UNAVAILABLE);
    }
    if (transport === null) throw new Error(RESTRICTED_SOURCE_UNAVAILABLE);
    if ((await restrictedSourceCapabilityOf(transport))?.available !== true) {
      throw new Error(RESTRICTED_SOURCE_UNAVAILABLE);
    }
    return transport;
  }

  private nativeOptions(req: HttpRequest): NativeHttpRequestOptions {
    const restricted = req.restrictedSource === true;
    // The restricted socket follows (or refuses) redirects itself and keeps
    // each hop inside the pinned-proxy path. A JS-driven `manual` loop would
    // re-issue the next hop outside that socket, so it is never requested.
    const redirect: 'follow' | 'manual' | 'error' | undefined = restricted
      ? req.redirect === 'error' ? 'error' : 'follow'
      : req.redirect;
    const options: NativeHttpRequestOptions = {
      // Pre-iOS 17 URL(string:) rejects spaces and non-ASCII characters in paths.
      // Preserve already encoded URLs, including their original signed query.
      url: /[^\x21-\x7e]/.test(req.url) ? new URL(req.url).href : req.url,
      method: req.method ?? 'GET',
      headers: requestHeaders(DEFAULT_HEADERS, req.headers),
      responseType: 'arraybuffer',
      ...(req.signal ? { signal: req.signal } : {}),
      ...(redirect ? { redirect } : {}),
      ...(req.insecureTls === true ? { insecureTls: true } : {}),
      ...(restricted ? { restrictedSource: true } : {}),
      ...(req.maxResponseBytes === undefined ? {} : { maxResponseBytes: req.maxResponseBytes }),
      ...(!restricted && (req.redirect === 'manual' || req.redirect === 'error')
        ? { disableRedirects: true }
        : {}),
    };
    if (req.body !== undefined) Object.assign(options, encodeNativeBody(req.body));
    if (req.timeoutMs !== undefined && req.timeoutMs > 0) {
      options.connectTimeout = req.timeoutMs;
      options.readTimeout = req.timeoutMs;
    }
    return options;
  }
  private async nativeRequest(transport: NativeHttpTransport, req: HttpRequest): Promise<HttpResponse> {
    const options = this.nativeOptions(req);
    const call = transport.request(options);
    const response =
      req.timeoutMs !== undefined && req.timeoutMs > 0 && !transport.managesTimeouts
        ? await withCallTimeout(call, req.timeoutMs)
        : await call;

    const headers: HttpHeader = {};
    for (const [name, value] of Object.entries(response.headers ?? {})) {
      headers[name.toLowerCase()] = value;
    }
    const body = response.body ?? decodeNativeBody(response.data);
    if (body.length > (req.maxResponseBytes ?? 512 * 1024 * 1024)) throw new Error('HTTP 响应超过大小限制');
    return {
      status: response.status,
      headers,
      body,
      url: response.url != null && response.url !== '' ? response.url : req.url,
    };
  }

  /** 浏览器分支（非原生运行时）：与 `web-mock/FetchHttpClient` 行为一致。 */
  private async fetchRequest(req: HttpRequest): Promise<HttpResponse> {
    const headers: HttpHeader = requestHeaders(DEFAULT_HEADERS, req.headers);
    const init: RequestInit = {
      method: req.method ?? 'GET',
      headers,
      ...(req.redirect ? { redirect: req.redirect } : {}),
    };
    if (req.body !== undefined) {
      init.body = typeof req.body === 'string' ? req.body : (req.body as unknown as BodyInit);
    }

    const controller = new AbortController(); init.signal = controller.signal;
    const abort = () => controller.abort(req.signal?.reason);
    if (req.signal?.aborted) abort(); else req.signal?.addEventListener('abort', abort, { once: true });
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (req.timeoutMs !== undefined && req.timeoutMs > 0) {
      timer = setTimeout(() => {
        controller?.abort();
      }, req.timeoutMs);
    }

    try {
      const res = await fetch(req.url, init);
      const body = await readHttpResponseBytes(res, httpResponseLimit(req.maxResponseBytes), controller.signal);
      const responseHeaders: HttpHeader = {};
      res.headers.forEach((value, name) => {
        responseHeaders[name.toLowerCase()] = value;
      });
      return {
        status: res.status,
        headers: responseHeaders,
        body,
        url: res.url !== '' ? res.url : req.url,
      };
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      req.signal?.removeEventListener('abort', abort);
    }
  }
}

/**
 * Compatibility deadline for injected transports. ReaderHttp owns its own
 * deadline and socket cancellation, so this wrapper is bypassed in production.
 */
function withCallTimeout<T>(call: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`HTTP 请求超时（${timeoutMs}ms）`));
    }, timeoutMs);
    call.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

export function createCapacitorHttpClient(
  options?: CapacitorHttpClientOptions,
): CapacitorHttpClient {
  return new CapacitorHttpClient(options);
}
