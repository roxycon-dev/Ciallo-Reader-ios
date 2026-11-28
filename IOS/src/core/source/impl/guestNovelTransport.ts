import { abortable, throwIfAborted } from '@core/download/abortable';
import type { HttpClient } from '@platform/interfaces';
import { ParseError, NetworkError, BookNotFound } from '../sourceException';
import { executeSourceRequest, decodeCharset, headerOf, SourceNetworkError } from './sourceHttp';
import { parseHtmlDocument } from './jsoup';

const CHALLENGE_PROBLEM = '源站返回验证或拦截页面，请在书源管理完成站点验证或稍后重试';
/** The site answered with a challenge page: a held Cookie is no longer accepted. */
export class SourceChallengeError extends ParseError {
  constructor() { super(CHALLENGE_PROBLEM); this.name = 'SourceChallengeError'; }
}
/** Cloudflare managed challenge / block page: the same markers `sourceResponseProblem` reports. */
export function isSourceChallengePage(html: string): boolean {
  const body = html.replace(/^[\s\uFEFF]+/u, '');
  if (!body.startsWith('<')) return false;
  const sample = body.slice(0, 32768);
  return /<title[^>]*>\s*(Just a moment|Attention Required|Access denied|Forbidden|Service Unavailable)/i.test(sample) || /\/cdn-cgi\/challenge-platform\//i.test(sample);
}
export function sourceResponseProblem(text: string, expectJson = false): string | null {
  const body = text.replace(/^[\s\uFEFF]+/u, '');
  if (!body) return '源站返回空响应，请稍后重试';
  if (!body.startsWith('<')) return null;
  if (isSourceChallengePage(body)) return CHALLENGE_PROBLEM;
  return expectJson ? '源站返回网页而非接口数据，请稍后重试或切换该源线路' : null;
}
export function sourceResponseText(bytes: Uint8Array, headers: Record<string, string>): string {
  const type = Object.entries(headers).find(([key]) => key.toLowerCase() === 'content-type')?.[1] ?? '';
  const prefix = new TextDecoder('iso-8859-1').decode(bytes.subarray(0, 4096));
  let charset = /charset\s*=\s*["']?\s*([A-Za-z0-9_-]+)/i.exec(type)?.[1]
    ?? (prefix.trimStart().startsWith('<') ? /charset\s*=\s*["']?\s*(gbk|gb2312|gb18030)/i.exec(prefix)?.[1] : undefined);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) charset = 'utf-16le';
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) charset = 'utf-16be';
  else if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) charset = 'utf-8';
  if (charset) return decodeCharset(bytes, charset).replace(/^\uFEFF/u, '');
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\uFEFF/u, ''); }
  catch { return decodeCharset(bytes, 'gb18030'); }
}
export interface GuestVerification { (url: string, userAgent: string, signal?: AbortSignal): Promise<{ cookie?: string; html?: string }> }
export class GuestNovelTransport {
  /**
   * Confirmed session applied to every navigation — the Kotlin `JsCookieJar` role.
   * The owning source sets it after a successful verification and clears it on logout.
   */
  auth: { cookie: string; userAgent: string } | null = null;
  constructor(private readonly http: HttpClient, readonly home: string, readonly name: string,
    private readonly hosts: Set<string> = new Set([new URL(home).host]), private readonly verify?: GuestVerification,
    private readonly xbookUserAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36') {}
  private async request(url: string, cookie: string, userAgent: string, maxBytes: number, signal?: AbortSignal): Promise<{ status: number; html: string }> {
    const parsed = new URL(url), base = new URL(this.home);
    if (!this.hosts.has(parsed.host) || parsed.protocol !== base.protocol || parsed.username || parsed.password) throw new ParseError('源站页面地址异常');
    if (cookie && parsed.protocol !== 'https:') throw new ParseError('非 HTTPS 图片或书源地址不能携带登录凭据');
    const response = await executeSourceRequest(this.http, url, { headers: { 'User-Agent': userAgent, Referer: this.home, Accept: 'text/html', ...(cookie ? { Cookie: cookie } : {}) }, maxBytes, timeoutMs: 40_000, ...(signal ? { signal } : {}) });
    const final = new URL(response.url ?? url);
    if (!this.hosts.has(final.host) || final.protocol !== parsed.protocol || final.username || final.password) throw new ParseError('源站跳转到了其他网站');
    return { status: response.status, html: sourceResponseText(response.body, response.headers) };
  }
  /**
   * Kotlin `fetchHtmlOnce(path)` with caller-supplied Cookie/UA: **no** implicit
   * `verify()`, single attempt. Credential validation needs the raw outcome — a
   * challenge page is a failure, not an invitation to reopen the sheet.
   */
  async htmlWithCookie(url: string, cookie: string, userAgent: string, signal?: AbortSignal): Promise<string | null> {
    const { status, html } = await this.request(url, cookie, userAgent, 8 * 1024 * 1024, signal);
    return status >= 200 && status < 300 && !html.includes('\uFFFD') ? html : null;
  }
  async html(url: string, xbook = false, signal?: AbortSignal): Promise<string> {
    const userAgent = this.auth?.userAgent || (xbook ? this.xbookUserAgent : 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/119.0.0.0 Mobile Safari/537.36');
    let cookie = this.auth?.cookie ?? '';
    const wait = (ms: number) => abortable(new Promise<void>((resolve) => setTimeout(resolve, ms)), signal);
    for (let attempt = 0; attempt < 3; attempt++) {
      throwIfAborted(signal);
      let response;
      try { response = await this.request(url, cookie, userAgent, xbook ? 8 * 1024 * 1024 : 6 * 1024 * 1024, signal); }
      catch (error) { if (attempt === 2 || signal?.aborted || error instanceof ParseError || error instanceof Error && error.name === 'AbortError') throw error; await wait((attempt + 1) * 800); continue; }
      const { status, html } = response;
      if (status === 404) throw new BookNotFound();
      const challengeStatus = xbook && (status === 403 || status === 503) && isSourceChallengePage(html);
      if (!challengeStatus) {
        if ((status === 429 || status >= 500) && attempt < 2) { await wait((attempt + 1) * 800); continue; }
        if (status < 200 || status >= 300) throw new NetworkError(`${this.name} 暂时无法免登录访问（HTTP ${status}）`);
      }
      const content = xbook && parseHtmlDocument(html).selectFirst('article.reading-text, #search-books, main header h1, section ol li a[href*="/book/"]');
      const problem = challengeStatus ? CHALLENGE_PROBLEM : content ? null : sourceResponseProblem(html);
      // Anonymous only: a confirmed session must never silently reopen verification.
      if (problem && xbook && this.verify && attempt === 0 && !this.auth) { const solved = await abortable(this.verify(url, userAgent, signal), signal); cookie = solved.cookie ?? ''; if (cookie) continue; }
      if (problem) {
        // A challenge while a Cookie is held means that Cookie is no longer accepted;
        // the owner drops it (this class stays passive, no back-link).
        throw isSourceChallengePage(html) ? new SourceChallengeError() : new ParseError(problem);
      }
      if (html.includes('\uFFFD')) throw new ParseError('源站文字编码异常，未导入不完整文本');
      return html;
    }
    throw new NetworkError('源站读取失败');
  }
  async json(url: string, maxBytes = 6 * 1024 * 1024, signal?: AbortSignal): Promise<Record<string, unknown>> {
    const response = await executeSourceRequest(this.http, url, { headers: { Accept: 'application/json' }, timeoutMs: 40_000, maxBytes, ...(signal ? { signal } : {}) });
    if (response.status < 200 || response.status >= 300) throw new NetworkError(`${this.name} 返回 HTTP ${response.status}`);
    const text = sourceResponseText(response.body, { ...response.headers, 'Content-Type': headerOf(response, 'content-type') ?? 'application/json;charset=utf-8' });
    const problem = sourceResponseProblem(text, true); if (problem) throw new ParseError(problem);
    try { const parsed: unknown = JSON.parse(text); if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(); return parsed as Record<string, unknown>; }
    catch { throw new ParseError('接口数据不完整或 JSON 格式异常，请稍后重试'); }
  }
}

/* ═══════════════════════════════════════════════════════════════════════════
 * source/impl/GuestNovelTransport.kt L8-21 — `guestNovelIoRetry`
 * ═══════════════════════════════════════════════════════════════════════════
 * Kotlin：
 *   ```kotlin
 *   internal suspend fun <T> guestNovelIoRetry(block: suspend () -> T): T {
 *       for (attempt in 0..2) {
 *           try { return block() }
 *           catch (e: Exception) {
 *               val retryable = e is IOException || (e is SourceException.NetworkError &&
 *                   Regex("HTTP (?:408|429|5[0-9]{2})\\b").containsMatchIn(e.message.orEmpty()))
 *               if (!retryable || attempt == 2) throw e
 *               currentCoroutineContext().ensureActive()
 *               delay(750L * (attempt + 1))
 *           }
 *       }
 *       error("Guest request retry exhausted")
 *   }
 *   ```
 *
 * ⚠️ 与 `GuestNovelTransport.html()` 内联的那段重试（3 次 / 800ms 递增 / 只认 429|5xx）
 * **不是同一件东西**：这段是给 `Wenku8LibrarySource` / `IxdzsSource` / `AutoNovelSource` /
 * `FanqieGateway` / `FanqieDiscovery` / `PublicNovelSource` 这些"单请求"调用点用的通用包装，
 * 延迟是 750ms 且带 408。
 *
 * 映射：`java.io.IOException` → `SourceNetworkError`（`sourceHttp.ts` L55-67 约定的传输层错误），
 * `SourceException.NetworkError` → 同名 TS 类；`ensureActive()` → `throwIfAborted(signal)`。
 */

/** Kotlin L10 `for (attempt in 0..2)` —— 共 3 次尝试。 */
export const GUEST_RETRY_ATTEMPTS = 3;
/** Kotlin L17 `delay(750L * (attempt + 1))`。 */
export const GUEST_RETRY_BASE_DELAY_MS = 750;

/** Kotlin L14 `Regex("HTTP (?:408|429|5[0-9]{2})\\b")`。 */
const RETRYABLE_HTTP_STATUS = /HTTP (?:408|429|5[0-9]{2})\b/u;

/** Kotlin L13-14 的 `retryable` 判定。 */
export function isGuestRetryableError(error: unknown): boolean {
  if (error instanceof SourceNetworkError) return true;
  return error instanceof NetworkError && RETRYABLE_HTTP_STATUS.test(error.message);
}

/** 第 `attempt` 次失败后的等待毫秒（Kotlin `750L * (attempt + 1)`）。 */
export function guestRetryDelayMs(attempt: number): number {
  return GUEST_RETRY_BASE_DELAY_MS * (attempt + 1);
}

/**
 * 两次有界重试（共 3 次）包住一次公共 GET。取消**永远不会**变成一次重试。
 */
export async function guestNovelIoRetry<T>(block: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  for (let attempt = 0; attempt < GUEST_RETRY_ATTEMPTS; attempt += 1) {
    try {
      return await block();
    } catch (error) {
      if (!isGuestRetryableError(error) || attempt === GUEST_RETRY_ATTEMPTS - 1) throw error;
      // Kotlin `currentCoroutineContext().ensureActive()`
      throwIfAborted(signal);
      const wait = new Promise<void>((resolve) => {
        setTimeout(resolve, guestRetryDelayMs(attempt));
      });
      await abortable(wait, signal);
    }
  }
  throw new Error('Guest request retry exhausted');
}
