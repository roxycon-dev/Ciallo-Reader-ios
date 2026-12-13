import type { HttpClient, HttpHeader, HttpRequest, HttpResponse } from '@platform/interfaces';
import { httpResponseLimit, readHttpResponseBytes } from '@platform/httpResponseBytes';
import { requestHeaders } from '@platform/httpHeaders';
import { MEDIA_SCOPE_HEADER } from '@core/source/js/importedComicSources';
import { IMPORTED_SOURCE_NETWORK_UNAVAILABLE } from '@core/source/js/importedComicSourceNetwork';

const DEFAULT_HEADERS: HttpHeader = {
  Accept: 'application/json, text/plain, */*',
};

/**
 * 浏览器直连被**同源策略**挡住时的回退通道。
 *
 * 事实依据（2026-11-29 实测）：MangaDex 的 `search` 在 Node 里两次请求拿回 30 条，
 * 而在 web 预览页面里是 `Failed to fetch` —— 源站不返回 `Access-Control-Allow-Origin`，
 * 请求根本到不了。iOS 原生走 Capacitor 的 URLSession（不受 CORS 约束），
 * 所以这不是移植缺陷；但 web 预览里就意味着**所有漫画源都不可用**。
 *
 * 回退策略：先按原样直连，只在 `fetch` 抛 TypeError（网络层拒绝，典型就是 CORS）
 * 时，改用同源服务 `/__proxy?url=…`（`scripts/serve-web.mjs` 实现）。
 * 这样：
 *   · 原生 / 无代理环境：行为完全不变，一次请求；
 *   · 预览环境：多一跳即恢复可用，且不需要在构建期开关。
 */
const PROXY_PATH = '/__proxy?url=';

function proxyUrlFor(target: string): string | null {
  if (typeof window === 'undefined' || typeof window.location === 'undefined') return null;
  if (target.startsWith(window.location.origin)) return null;
  return `${window.location.origin}${PROXY_PATH}${encodeURIComponent(target)}`;
}

function toBodyInit(body: string | Uint8Array): BodyInit {
  if (typeof body === 'string') {
    return body;
  }
  return body as unknown as BodyInit;
}

function collectHeaders(res: Response): HttpHeader {
  const headers: HttpHeader = {};
  res.headers.forEach((value, name) => {
    headers[name] = value;
  });
  return headers;
}

export class FetchHttpClient implements HttpClient {
  async request(req: HttpRequest): Promise<HttpResponse> {
    if (req.restrictedSource || Object.keys(req.headers ?? {}).some((key) => key.toLowerCase() === MEDIA_SCOPE_HEADER.toLowerCase())) {
      throw new Error(IMPORTED_SOURCE_NETWORK_UNAVAILABLE);
    }
    const maximum = httpResponseLimit(req.maxResponseBytes);
    const headers: HttpHeader = requestHeaders(DEFAULT_HEADERS, req.headers);
    const init: RequestInit = {
      method: req.method ?? 'GET',
      headers,
      ...(req.redirect ? { redirect: req.redirect } : {}),
    };
    if (req.body !== undefined) {
      init.body = toBodyInit(req.body);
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
      let res: Response;
      try {
        res = await fetch(req.url, init);
      } catch (error) {
        // CORS 拒绝在浏览器里表现为 TypeError("Failed to fetch")，且**不区分**
        // 网络断开与跨域。这里只在有代理可用时重试一次；重试也失败就把原始错误抛回去，
        // 不掩盖真实原因。
        const via = proxyUrlFor(req.url);
        if (!(error instanceof TypeError) || via === null) throw error;
        res = await fetch(via, init);
      }
      // Keep the browser's optimized whole-body path for ordinary preview
      // requests. Source Workers explicitly request a bounded streaming body.
      const body = req.maxResponseBytes === undefined ? new Uint8Array(await res.arrayBuffer()) : await readHttpResponseBytes(res, maximum, controller.signal);
      if (body.length > maximum) throw new Error('HTTP 响应超过大小限制');
      // 代理回来时带的是源站落点；直连时 `res.url` 就是它。
      // 这里不能用 `res.headers.get(...)` —— 测试的 mock Response 的 headers 是普通对象，
      // 直接调 `.get` 会 TypeError（实测让 7 个 tsx 用例整片挂掉）。
      const collected = collectHeaders(res);
      const proxiedUrl = Object.entries(collected).find(([key]) => key.toLowerCase() === 'x-proxy-final-url')?.[1];
      return {
        status: res.status,
        headers: collected,
        body,
        url: proxiedUrl ?? (res.url !== '' ? res.url : req.url),
      };
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      req.signal?.removeEventListener('abort', abort);
    }
  }
}

export function createFetchHttpClient(): FetchHttpClient {
  return new FetchHttpClient();
}
