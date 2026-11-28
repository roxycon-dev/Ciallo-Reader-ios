/**
 * `source/js/WebViewPageLoader.kt`（169 行）→ `src/core/source/js/webViewPageLoader.ts`。
 *
 * 用真实浏览器内核（Android WebView / WKWebView）取回页面 HTML 的兜底通道：
 * 部分站点按 TLS 指纹 / Cookie 拦截 OkHttp，但对真实 Chromium 指纹放行。
 *
 * Kotlin → TS 映射
 * ────────────────
 *   L31      `object WebViewPageLoader`                       → `WebViewPageLoader`
 *   L33      `TAG = "WebViewPageLoader"`                      → `WEBVIEW_PAGE_LOADER_TAG`
 *   L34      `DEFAULT_TIMEOUT_MS = 20_000L`                   → `WEBVIEW_DEFAULT_TIMEOUT_MS`
 *   L35      `FAIL_RETRY_INTERVAL_MS = 5 * 60_000L`           → `WEBVIEW_FAIL_RETRY_INTERVAL_MS`
 *   L37      `lastFailAt = HashMap<String, Long>()`           → `lastFailAt`
 *   L40-50   `looksBlocked(html)`                             → `looksBlocked`
 *   L57-158  `loadHtml(context, url, userAgent, contentMarker, timeoutMs)` → `loadHtml`
 *   L80-88   `wv.settings { javaScriptEnabled / domStorageEnabled / userAgentString }`
 *   L91-93   `evaluateJavascript("(function(){return document.documentElement ? document.documentElement.outerHTML : '';})()")`
 *   L112     `wv.layout(0, 0, 1080, 1920)`                    → `WEBVIEW_LAYOUT`
 *   L115-131 700ms 轮询 + 500ms 间隔                          → `WEBVIEW_POLL_START_MS` / `WEBVIEW_POLL_INTERVAL_MS`
 *   L147     `CfWebViewSolver.syncToJsCookieJar(context, url)` → 由 `deps.syncCookies` 回调承担
 *   L161-168 `decodeJsString(value)`                          → `decodeJsString`
 *
 * 四处只有读原文才会注意到的细节
 * ──────────────────────────────
 * 1. **`lastFailAt` 按 host 记账、失败后 5 分钟内直接返回 `null`**（L64-69）：
 *    这是个**短路**，不是超时 —— 少了它，坏站点每次调用都会白等 20 秒。
 * 2. **每帧都重新判断「是否过门」**（L91-101 与 L118-128 共用同一段判据）：
 *    `onPageFinished` 与 700ms 轮询各查一次，因为有些站点过门后**不再触发**
 *    `onPageFinished`。
 * 3. **`contentMarker` 是「包含」而非「选择器」**（L96 `html.contains(contentMarker)`）：
 *    Kotlin 的 KDoc 写了「可选 CSS 选择器」，但实现是字符串包含 —— 移植按实现走。
 * 4. **`onReceivedHttpError` 是空实现**（L104-110）：主帧 403/503 时挑战脚本可能随后
 *    异步过门，所以**不能**在这里立即放弃。
 */
import type { HiddenPageLoaderPort } from '@platform/interfaces';

/** L33 `TAG`。 */
export const WEBVIEW_PAGE_LOADER_TAG = 'WebViewPageLoader';
/** L34 `DEFAULT_TIMEOUT_MS`。 */
export const WEBVIEW_DEFAULT_TIMEOUT_MS = 20_000;
/** L35 `FAIL_RETRY_INTERVAL_MS`。 */
export const WEBVIEW_FAIL_RETRY_INTERVAL_MS = 5 * 60_000;
/** L112 `wv.layout(0, 0, 1080, 1920)`。 */
export const WEBVIEW_LAYOUT = { width: 1080, height: 1920 } as const;
/** L131 `main.postDelayed({ … }, 700)`。 */
export const WEBVIEW_POLL_START_MS = 700;
/** L129 `main.postDelayed(this, 500)`。 */
export const WEBVIEW_POLL_INTERVAL_MS = 500;
/** L42 `html.take(32_768)`。 */
export const WEBVIEW_BLOCKED_SAMPLE = 32_768;

/** L39-50 拦截页特征（命中即视为尚未过门）。 */
export const WEBVIEW_BLOCKED_MARKERS: readonly string[] = [
  '403 Forbidden',
  'Sorry for the inconvenience',
  'Just a moment',
  'Checking your browser',
  'Attention Required',
  '/cdn-cgi/challenge-platform/',
  'search_challenge',
];

/** L40-50 `looksBlocked(html)`。 */
export function looksBlocked(html: string): boolean {
  if (html.trim() === '') return true;
  const sample = html.slice(0, WEBVIEW_BLOCKED_SAMPLE).toLowerCase();
  return WEBVIEW_BLOCKED_MARKERS.some((marker) => sample.includes(marker.toLowerCase()));
}

/** L91-93 / L118-120 的取 HTML 脚本（逐字照抄）。 */
export const WEBVIEW_OUTER_HTML_SCRIPT =
  "(function(){return document.documentElement ? document.documentElement.outerHTML : '';})()";

/**
 * L161-168 `decodeJsString(value)`。
 *
 * `evaluateJavascript` 返回的是 JSON 编码字符串（带引号与转义）；`"null"` / 空串 / 解析
 * 失败一律 `null`。
 */
export function decodeJsString(value: string | null): string | null {
  if (value === null || value === 'null' || value.trim() === '') return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

/** L64 `runCatching { URL(url).host?.lowercase() }.getOrNull()`。 */
export function webViewHost(url: string): string | null {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === '' ? null : host;
  } catch {
    return null;
  }
}

/** L95-98 的成功判据。 */
export function pageAccepted(html: string | null, contentMarker: string | null): boolean {
  if (html === null) return false;
  if (looksBlocked(html)) return false;
  return contentMarker === null || html.includes(contentMarker);
}

export interface WebViewPageLoaderDeps {
  /** 隐藏浏览器内核（三层：`platform/ios-native` 的 WKWebView / `platform/web` 的 iframe/worker）。 */
  readonly loader: HiddenPageLoaderPort;
  /** L147 `CfWebViewSolver.syncToJsCookieJar(context, url)`。 */
  readonly syncCookies: (url: string) => Promise<void>;
  /** L132 / L148 / L151 的日志。 */
  readonly log?: (level: 'info' | 'warn', message: string) => void;
}

/**
 * L31-158 `object WebViewPageLoader`。
 *
 * 单例语义（`lastFailAt` 跨调用共享）与 Kotlin 一致；测试里每个用例新建一个实例即可。
 */
export class WebViewPageLoader {
  private readonly lastFailAt = new Map<string, number>();

  constructor(private readonly deps: WebViewPageLoaderDeps) {}

  /**
   * L57-158 `loadHtml(context, url, userAgent, contentMarker = null, timeoutMs = DEFAULT_TIMEOUT_MS)`。
   *
   * 失败返回 `null`（不抛错），与 Kotlin 一致。
   */
  async loadHtml(input: {
    readonly url: string;
    readonly userAgent: string;
    readonly contentMarker?: string | null;
    readonly timeoutMs?: number;
  }): Promise<string | null> {
    const host = webViewHost(input.url);
    if (host === null) return null;
    const last = this.lastFailAt.get(host);
    if (last !== undefined && Date.now() - last < WEBVIEW_FAIL_RETRY_INTERVAL_MS) return null;
    const timeoutMs = input.timeoutMs ?? WEBVIEW_DEFAULT_TIMEOUT_MS;
    const contentMarker = input.contentMarker ?? null;
    try {
      const html = await this.deps.loader.loadPage({
        url: input.url,
        userAgent: input.userAgent,
        timeoutMs,
        viewport: WEBVIEW_LAYOUT,
        pollStartMs: WEBVIEW_POLL_START_MS,
        pollIntervalMs: WEBVIEW_POLL_INTERVAL_MS,
        outerHtmlScript: WEBVIEW_OUTER_HTML_SCRIPT,
        accept: (candidate) => pageAccepted(candidate, contentMarker),
      });
      if (html !== null) {
        await this.deps.syncCookies(input.url).catch(() => undefined);
        this.deps.log?.('info', `page loaded via webview for ${host}`);
      } else {
        this.lastFailAt.set(host, Date.now());
        this.deps.log?.('warn', `webview page load failed for ${host}`);
      }
      return html;
    } catch {
      this.lastFailAt.set(host, Date.now());
      this.deps.log?.('warn', `webview page load failed for ${host}`);
      return null;
    }
  }

  /** 供测试观察短路表（Kotlin 里是 `private val lastFailAt`）。 */
  failAt(host: string): number | undefined {
    return this.lastFailAt.get(host.toLowerCase());
  }

  /** 清空短路表（测试用；Kotlin 侧随进程存活）。 */
  resetFailures(): void {
    this.lastFailAt.clear();
  }
}
