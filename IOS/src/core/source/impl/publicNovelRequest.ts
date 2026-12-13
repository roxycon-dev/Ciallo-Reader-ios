import type { HttpClient } from '@platform/interfaces';
import { throwIfAborted } from '@core/download/abortable';
import { checkSourceUrl } from '../networkCalls';
import { ParseError, NetworkError, BookNotFound } from '../sourceException';
import { executeSourceRequest, SourceNetworkError } from './sourceHttp';
import { sourceResponseProblem, sourceResponseText } from './guestNovelTransport';

export type JsonRow = Record<string, unknown>;
export function row(value: unknown): JsonRow {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ParseError('源站数据格式异常');
  return value as JsonRow;
}

export function publicUrl(raw: string): URL {
  const url = new URL(raw);
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash) throw new ParseError('书源地址无效');
  checkSourceUrl(url.href);
  return url;
}

/** CapacitorHttpClient always exposes this capability, even on unsupported OS/plugin
 * versions. Only preview/test clients omit it; never downgrade an unavailable native port. */
export function isolatedReadingClient(client: HttpClient): HttpClient {
  return {
    async request(req) {
      throwIfAborted(req.signal);
      const unavailable = () => new ParseError('隔离阅读通道不可用，请在支持该功能的 iOS 17 或更高版本客户端中重试');
      if (req.insecureTls || Object.keys(req.headers ?? {}).some((key) =>
        !['accept', 'content-type', 'user-agent', 'referer'].includes(key.toLowerCase()))) {
        throw new ParseError('公开阅读请求不允许发送凭据');
      }
      publicUrl(req.url);
      if (client.supportsRestrictedSourceHttp === undefined) {
        if (globalThis.location?.protocol === 'capacitor:') throw unavailable();
        return client.request(req);
      }
      let available = false;
      try { available = await client.supportsRestrictedSourceHttp(); } catch { /* fail closed */ }
      throwIfAborted(req.signal);
      if (available !== true) throw unavailable();
      return client.request({ ...req, restrictedSource: true, redirect: 'error' });
    },
  };
}

/** No session, challenge handler or fallback transport. Never accept a cross-site result. */
export async function publicText(client: HttpClient, url: URL, signal?: AbortSignal,
  options: { form?: string; json?: boolean; encoding?: string; referer?: string; search?: boolean } = {}) {
  publicUrl(url.href);
  const { form, json, encoding } = options;
  const response = await executeSourceRequest(isolatedReadingClient(client), url.href, {
    method: form === undefined ? 'GET' : 'POST',
    ...(form !== undefined && { body: form }), ...(signal && { signal }),
    headers: { Referer: options.referer ?? url.origin + '/', Accept: json ? 'application/json' : encoding ? 'text/plain' : 'text/html',
      ...(form !== undefined && { 'Content-Type': 'application/x-www-form-urlencoded' }) },
    maxBytes: (encoding ? 32 : 8) * 1024 * 1024, timeoutMs: 40_000,
  }).catch((error: unknown) => {
    throwIfAborted(signal);
    if (error instanceof SourceNetworkError) throw new NetworkError('书源连接失败，请稍后重试', error);
    throw error;
  });
  throwIfAborted(signal);
  if (response.status === 404) throw new BookNotFound();
  if (response.status !== 200) throw new NetworkError('书源无法公开读取（HTTP ' + response.status + '）');
  const final = publicUrl(response.url || url.href);
  if (final.origin !== url.origin || (!options.search && (final.pathname !== url.pathname || final.search !== url.search))) {
    throw new ParseError('源站页面跳转异常');
  }
  const text = encoding ? new TextDecoder(encoding, { fatal: true }).decode(response.body) : sourceResponseText(response.body, response.headers);
  const problem = sourceResponseProblem(text, json || !!encoding);
  if (problem || text.includes('\uFFFD')) throw new ParseError(problem ?? '源站文字编码异常');
  return { text, final };
}

export function requireFree(item: JsonRow): void {
  for (const key of ['is_lock', 'is_locked', 'locked', 'vip', 'is_vip', 'is_pay', 'need_pay', 'paywall', 'paid']) {
    if (key in item && ![0, false, '0', 'false'].includes(item[key] as string | number | boolean)) {
      throw new ParseError('该章未确认免费公开，无法读取');
    }
  }
}
