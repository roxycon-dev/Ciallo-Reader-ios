/**
 * webViewPageLoaderParity.test.ts —— `source/js/WebViewPageLoader.kt`（169 行）的逐行等价。
 *
 * 覆盖：拦截页特征表、`decodeJsString`、host 解析、`lastFailAt` 短路、
 * `accept` 判据（含 `contentMarker` 的「字符串包含」语义）与 cookie 同步。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { androidReference } from '../helpers/androidReference';
import {
  WEBVIEW_BLOCKED_MARKERS,
  WEBVIEW_BLOCKED_SAMPLE,
  WEBVIEW_DEFAULT_TIMEOUT_MS,
  WEBVIEW_FAIL_RETRY_INTERVAL_MS,
  WEBVIEW_LAYOUT,
  WEBVIEW_OUTER_HTML_SCRIPT,
  WEBVIEW_PAGE_LOADER_TAG,
  WEBVIEW_POLL_INTERVAL_MS,
  WEBVIEW_POLL_START_MS,
  WebViewPageLoader,
  decodeJsString,
  looksBlocked,
  pageAccepted,
  webViewHost,
} from '@core/source/js/webViewPageLoader';
import { createMockHiddenPageLoader } from '@platform/web-mock/hiddenPageLoader';

function kt(): string {
  return readFileSync(
    androidReference('app/src/main/java/com/example/source/js/WebViewPageLoader.kt'),
    'utf8',
  ).replace(/\r/g, '');
}

describe('WebViewPageLoader.kt（169 行）', () => {
  const KT = kt();

  it('常量与 Kotlin 原文一致（L33-35 / L112 / L129-131 / L42）', () => {
    expect(KT).toContain('private const val TAG = "WebViewPageLoader"');
    expect(KT).toContain('private const val DEFAULT_TIMEOUT_MS = 20_000L');
    expect(KT).toContain('private const val FAIL_RETRY_INTERVAL_MS = 5 * 60_000L');
    expect(KT).toContain('wv.layout(0, 0, 1080, 1920)');
    expect(KT).toContain('if (!finished.get()) main.postDelayed(this, 500)');
    expect(KT).toContain('}, 700)');
    expect(KT).toContain('val sample = html.take(32_768)');
    expect(WEBVIEW_PAGE_LOADER_TAG).toBe('WebViewPageLoader');
    expect(WEBVIEW_DEFAULT_TIMEOUT_MS).toBe(20_000);
    expect(WEBVIEW_FAIL_RETRY_INTERVAL_MS).toBe(5 * 60_000);
    expect(WEBVIEW_LAYOUT).toEqual({ width: 1080, height: 1920 });
    expect(WEBVIEW_POLL_START_MS).toBe(700);
    expect(WEBVIEW_POLL_INTERVAL_MS).toBe(500);
    expect(WEBVIEW_BLOCKED_SAMPLE).toBe(32_768);
  });

  it('七条拦截页特征与 Kotlin 原文逐字一致（L43-49）', () => {
    for (const marker of [
      '403 Forbidden',
      'Sorry for the inconvenience',
      'Just a moment',
      'Checking your browser',
      'Attention Required',
      '/cdn-cgi/challenge-platform/',
      'search_challenge',
    ]) {
      expect(KT, `Kotlin 原文应包含 ${marker}`).toContain(marker);
    }
    expect(WEBVIEW_BLOCKED_MARKERS).toEqual([
      '403 Forbidden',
      'Sorry for the inconvenience',
      'Just a moment',
      'Checking your browser',
      'Attention Required',
      '/cdn-cgi/challenge-platform/',
      'search_challenge',
    ]);
  });

  it('looksBlocked 的空白 / 大小写 / 32KiB 截断（L40-50）', () => {
    expect(KT).toContain('if (html.isBlank()) return true');
    expect(KT).toContain('sample.contains("403 Forbidden", true)');
    expect(looksBlocked('')).toBe(true);
    expect(looksBlocked('   ')).toBe(true);
    expect(looksBlocked('<html>ok</html>')).toBe(false);
    expect(looksBlocked('<h1>403 forbidden</h1>')).toBe(true);
    expect(looksBlocked('<div>JUST A MOMENT</div>')).toBe(true);
    expect(looksBlocked('<script src="/cdn-cgi/challenge-platform/x.js"></script>')).toBe(true);
    // 截断之外的特征不算（Kotlin `html.take(32_768)`）
    const padded = `${'x'.repeat(32_769)}403 Forbidden`;
    expect(looksBlocked(padded)).toBe(false);
  });

  it('取 HTML 脚本逐字照抄（L91-93 / L118-120）', () => {
    const literal =
      '"(function(){return document.documentElement ? document.documentElement.outerHTML : \'\';})()"';
    expect(KT).toContain(literal);
    expect(WEBVIEW_OUTER_HTML_SCRIPT).toBe(
      "(function(){return document.documentElement ? document.documentElement.outerHTML : '';})()",
    );
  });

  it('decodeJsString：JSON 编码串 → 原始 HTML（L161-168）', () => {
    expect(KT).toContain('if (value == null || value == "null" || value.isBlank()) return null');
    expect(KT).toContain('org.json.JSONTokener(value).nextValue() as? String');
    expect(decodeJsString(null)).toBeNull();
    expect(decodeJsString('null')).toBeNull();
    expect(decodeJsString('   ')).toBeNull();
    expect(decodeJsString('"<html>a</html>"')).toBe('<html>a</html>');
    expect(decodeJsString('"a\\nb"')).toBe('a\nb');
    expect(decodeJsString('123')).toBeNull();
    expect(decodeJsString('not json')).toBeNull();
  });

  it('webViewHost：URL → lowercase host（L64）', () => {
    expect(KT).toContain('runCatching { URL(url).host?.lowercase() }.getOrNull() ?: return null');
    expect(webViewHost('https://Example.COM/x')).toBe('example.com');
    expect(webViewHost('https://example.com:8443/x')).toBe('example.com');
    expect(webViewHost('not a url')).toBeNull();
  });

  it('pageAccepted 的两条判据（L95-98）', () => {
    expect(KT).toContain('if (html != null && !looksBlocked(html) &&');
    expect(KT).toContain('(contentMarker == null || html.contains(contentMarker))');
    expect(pageAccepted(null, null)).toBe(false);
    expect(pageAccepted('<html>ok</html>', null)).toBe(true);
    expect(pageAccepted('<html>403 Forbidden</html>', null)).toBe(false);
    // contentMarker 是「字符串包含」，不是 CSS 选择器
    expect(pageAccepted('<div class="target">x</div>', 'class="target"')).toBe(true);
    expect(pageAccepted('<div class="other">x</div>', 'class="target"')).toBe(false);
  });

  it('loadHtml：成功路径同步 cookie 并返回 HTML（L145-153）', async () => {
    const loader = createMockHiddenPageLoader();
    loader.queue(['<html><body>real</body></html>']);
    const synced: string[] = [];
    const logs: string[] = [];
    const page = new WebViewPageLoader({
      loader,
      syncCookies: async (url) => {
        synced.push(url);
      },
      log: (level, message) => logs.push(`${level}:${message}`),
    });
    const html = await page.loadHtml({ url: 'https://Example.com/a', userAgent: 'UA/1' });
    expect(html).toBe('<html><body>real</body></html>');
    expect(synced).toEqual(['https://Example.com/a']);
    expect(logs).toContain('info:page loaded via webview for example.com');
    // 请求参数逐项对齐 Kotlin
    const request = loader.requests[0];
    expect(request?.userAgent).toBe('UA/1');
    expect(request?.timeoutMs).toBe(WEBVIEW_DEFAULT_TIMEOUT_MS);
    expect(request?.viewport).toEqual(WEBVIEW_LAYOUT);
    expect(request?.pollStartMs).toBe(WEBVIEW_POLL_START_MS);
    expect(request?.pollIntervalMs).toBe(WEBVIEW_POLL_INTERVAL_MS);
    expect(request?.outerHtmlScript).toBe(WEBVIEW_OUTER_HTML_SCRIPT);
  });

  it('loadHtml：失败后 5 分钟内按 host 短路（L64-69 / L149-151）', async () => {
    const loader = createMockHiddenPageLoader();
    loader.queue([null]);
    const logs: string[] = [];
    const page = new WebViewPageLoader({
      loader,
      syncCookies: async () => undefined,
      log: (level, message) => logs.push(`${level}:${message}`),
    });
    expect(await page.loadHtml({ url: 'https://blocked.example/x', userAgent: 'UA' })).toBeNull();
    expect(page.failAt('blocked.example')).toBeTypeOf('number');
    expect(logs).toContain('warn:webview page load failed for blocked.example');
    // 第二次直接短路，不再打 loader
    expect(await page.loadHtml({ url: 'https://blocked.example/y', userAgent: 'UA' })).toBeNull();
    expect(loader.requests).toHaveLength(1);
    // 另一个 host 不受影响
    loader.queue(['<html>ok</html>']);
    expect(await page.loadHtml({ url: 'https://other.example/z', userAgent: 'UA' })).toBe('<html>ok</html>');
    // 清空后可以重试
    page.resetFailures();
    loader.queue([null]);
    expect(await page.loadHtml({ url: 'https://blocked.example/w', userAgent: 'UA' })).toBeNull();
    expect(loader.requests).toHaveLength(3);
  });

  it('loadHtml：contentMarker 命中才成功（L96）', async () => {
    const loader = createMockHiddenPageLoader();
    loader.queue(['<html>no marker</html>']);
    const page = new WebViewPageLoader({ loader, syncCookies: async () => undefined });
    expect(
      await page.loadHtml({ url: 'https://a.example/x', userAgent: 'UA', contentMarker: 'data-target="1"' }),
    ).toBeNull();
    page.resetFailures();
    loader.queue(['<div data-target="1">x</div>']);
    expect(
      await page.loadHtml({ url: 'https://a.example/x', userAgent: 'UA', contentMarker: 'data-target="1"' }),
    ).toBe('<div data-target="1">x</div>');
  });

  it('loadHtml：非法 URL 直接 null；超时口径透传（L64 / L137）', async () => {
    const loader = createMockHiddenPageLoader();
    const page = new WebViewPageLoader({ loader, syncCookies: async () => undefined });
    expect(await page.loadHtml({ url: '::::', userAgent: 'UA' })).toBeNull();
    expect(loader.requests).toHaveLength(0);
    loader.queue(['<html>ok</html>']);
    await page.loadHtml({ url: 'https://t.example/x', userAgent: 'UA', timeoutMs: 5_000 });
    expect(loader.requests[0]?.timeoutMs).toBe(5_000);
  });

  it('onReceivedHttpError 的空实现语义（L104-110）', () => {
    expect(KT).toContain('override fun onReceivedHttpError(');
    // 注释说明「不立即放弃」
    expect(KT).toContain('主帧 403/503 时挑战脚本可能随后异步过门；不立即放弃，等超时或后续 onPageFinished。');
    // core 侧没有「HTTP 状态 → 放弃」的分支：只有 looksBlocked 与 accept 两道判据
    const core = readFileSync('src/core/source/js/webViewPageLoader.ts', 'utf8');
    expect(core).toContain('loadPage');
    expect(core).toContain('pageAccepted(candidate, contentMarker)');
    expect(core).not.toContain('statusCode');
    expect(core).not.toContain('response.code');
  });

  it('WebViewClient 的三处设置（L84-88）与 cookie 同步（L147）', () => {
    for (const literal of [
      'javaScriptEnabled = true',
      'domStorageEnabled = true',
      'userAgentString = userAgent',
      'CfWebViewSolver.syncToJsCookieJar(context, url)',
      'val cookieManager = CookieManager.getInstance().apply { setAcceptCookie(true) }',
    ]) {
      expect(KT, `Kotlin 原文应包含 ${literal}`).toContain(literal);
    }
  });
});
