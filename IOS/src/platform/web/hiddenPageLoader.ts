/**
 * 隐藏浏览器内核取页 —— Web 侧（`<iframe sandbox>` + `postMessage`）。
 *
 * Kotlin 权威：`source/js/WebViewPageLoader.kt:57-158`。
 *
 * ⚠️ 差异（登记在 `docs/PARITY_EXCEPTIONS.md`）
 * ─────────────────────────────────────────
 * Android 的 `WebView` 是**独立内核**，可以带自己的 cookie jar、独立 TLS 会话，
 * 而这正是绕过「按 TLS 指纹/Cookie 拦截 OkHttp」的关键。浏览器里的 `<iframe>` 与
 * 主页面**共享同一个网络栈与 cookie jar**：同源策略还会直接禁止读跨域
 * `contentDocument`。因此：
 *   · 同源 URL —— 能取到 HTML（`srcdoc` 之后读 `contentDocument`）；
 *   · 跨域 URL —— 取不到（浏览器不让读），这里如实返回 `null`，不伪造成功。
 * 需要真解锁跨域取页时走 `ios-native/hiddenPageLoader.ts` 的 WKWebView 插件。
 */
import type { HiddenPageLoadRequest, HiddenPageLoaderPort } from '@platform/interfaces';

/** 跨域取页不可用时的固定文案（写进日志，不静默）。 */
export const HIDDEN_PAGE_CROSS_ORIGIN = '浏览器同源策略禁止读取跨域 iframe 文档，需 WKWebView 插件。';

export function createWebHiddenPageLoader(): HiddenPageLoaderPort {
  return {
    async loadPage(request: HiddenPageLoadRequest): Promise<string | null> {
      if (typeof window === 'undefined' || typeof document === 'undefined') return null;
      let target: URL;
      let origin: URL;
      try {
        target = new URL(request.url);
        origin = new URL(window.location.href);
      } catch {
        return null;
      }
      if (target.origin !== origin.origin) {
        console.warn(HIDDEN_PAGE_CROSS_ORIGIN);
        return null;
      }
      const frame = document.createElement('iframe');
      frame.setAttribute('sandbox', 'allow-same-origin allow-scripts');
      frame.style.position = 'fixed';
      frame.style.left = '-10000px';
      frame.style.top = '0';
      frame.style.width = `${String(request.viewport.width)}px`;
      frame.style.height = `${String(request.viewport.height)}px`;
      frame.style.border = '0';
      frame.src = request.url;
      document.body.appendChild(frame);
      try {
        const deadline = Date.now() + request.timeoutMs;
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, Math.min(request.pollStartMs, Math.max(request.timeoutMs, 0)));
          frame.addEventListener('load', () => {
            clearTimeout(timer);
            resolve();
          });
          setTimeout(() => { clearTimeout(timer); resolve(); }, request.timeoutMs);
        });
        while (Date.now() <= deadline) {
          const doc = frame.contentDocument;
          const html = doc?.documentElement?.outerHTML ?? null;
          if (html !== null && request.accept(html)) return html;
          await new Promise<void>((resolve) => setTimeout(resolve, request.pollIntervalMs));
        }
        return null;
      } finally {
        frame.remove();
      }
    },
  };
}
