/**
 * 隐藏浏览器内核取页 —— Capacitor 原生插件 `ReaderHiddenPage`（WKWebView）。
 *
 * Kotlin 权威：`source/js/WebViewPageLoader.kt:57-158`。
 *
 * 插件契约（`ios/App/App/ReaderHiddenPage.swift`）
 * ─────────────────────────────────────────────
 *   load({ url, userAgent, timeoutMs, width, height, pollStartMs, pollIntervalMs, script })
 *     → { html: string | null }
 * 原生侧要做的事与 Kotlin 一一对应：
 *   · 无界面 `WKWebView` + `customUserAgent`（← `settings.userAgentString`）
 *   · `frame` 设为 `width × height`（← `wv.layout(0, 0, 1080, 1920)`）
 *   · `didFinish` 与 `pollStartMs` / `pollIntervalMs` 两次取
 *     `evaluateJavaScript(script)`（← `onPageFinished` + 700ms/500ms 轮询）
 *   · 每次取到都回调给 JS 层判断（判据在 core 的 `pageAccepted`）
 */
import type { HiddenPageLoadRequest, HiddenPageLoaderPort } from '@platform/interfaces';
import { nonThenablePlugin } from './pluginProxy';

/** 插件缺失时的固定文案。 */
export const HIDDEN_PAGE_PLUGIN_MISSING = 'ReaderHiddenPage plugin not bound';

interface HiddenPagePlugin {
  /** 取一次 HTML（`null` 表示还没有 `documentElement`）。 */
  snapshot(): Promise<{ html: string | null }>;
  load(options: {
    url: string;
    userAgent: string;
    timeoutMs: number;
    width: number;
    height: number;
    pollStartMs: number;
    pollIntervalMs: number;
    script: string;
  }): Promise<{ html: string | null }>;
  cancel(): Promise<void>;
  addListener(
    eventName: 'snapshot',
    listener: (payload: { html: string | null }) => void,
  ): Promise<{ remove: () => Promise<void> }> | { remove: () => Promise<void> };
}

async function loadPlugin(): Promise<HiddenPagePlugin> {
  const mod = (await import('@capacitor/core')) as unknown as {
    registerPlugin?: <T>(name: string) => T;
  };
  const register = mod.registerPlugin;
  if (!register) throw new Error(HIDDEN_PAGE_PLUGIN_MISSING);
  return nonThenablePlugin(register<HiddenPagePlugin>('ReaderHiddenPage'));
}

export function createNativeHiddenPageLoader(): HiddenPageLoaderPort {
  return {
    async loadPage(request: HiddenPageLoadRequest): Promise<string | null> {
      let plugin: HiddenPagePlugin;
      try {
        plugin = await loadPlugin();
      } catch {
        return null;
      }
      let settled = false;
      const handle = await Promise.resolve(
        plugin.addListener('snapshot', (payload) => {
          if (settled) return;
          const html = payload.html;
          if (html !== null && request.accept(html)) settled = true;
        }),
      );
      try {
        const result = await plugin.load({
          url: request.url,
          userAgent: request.userAgent,
          timeoutMs: request.timeoutMs,
          width: request.viewport.width,
          height: request.viewport.height,
          pollStartMs: request.pollStartMs,
          pollIntervalMs: request.pollIntervalMs,
          script: request.outerHtmlScript,
        });
        return result.html !== null && request.accept(result.html) ? result.html : null;
      } finally {
        settled = true;
        void handle.remove().catch(() => undefined);
      }
    },
  };
}
