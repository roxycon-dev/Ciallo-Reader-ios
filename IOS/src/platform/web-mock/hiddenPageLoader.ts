/**
 * 隐藏浏览器内核取页 —— 测试用假实现（不碰 DOM）。
 *
 * 供 `webViewPageLoaderParity.test.ts` 驱动：
 *   · 第一次 `loadPage` 返回 `null`（模拟取不到）→ 校验 `lastFailAt` 短路
 *   · 直接返回预置 HTML → 校验 `accept` 判据与 cookie 同步
 */
import type { HiddenPageLoadRequest, HiddenPageLoaderPort } from '@platform/interfaces';

export interface MockHiddenPageLoader extends HiddenPageLoaderPort {
  readonly requests: readonly HiddenPageLoadRequest[];
  /** 依次返回的 HTML（`null` 表示取不到）；耗尽后重复最后一个。 */
  queue(htmls: ReadonlyArray<string | null>): void;
}

export function createMockHiddenPageLoader(): MockHiddenPageLoader {
  const requests: HiddenPageLoadRequest[] = [];
  let pending: Array<string | null> = [];
  let fallback: string | null = null;
  return {
    requests,
    queue(htmls) {
      pending = [...htmls];
      fallback = htmls.length === 0 ? null : (htmls[htmls.length - 1] ?? null);
    },
    async loadPage(request: HiddenPageLoadRequest): Promise<string | null> {
      requests.push(request);
      const next = pending.length > 0 ? pending.shift() : undefined;
      const html = next === undefined ? fallback : next;
      if (html === null) return null;
      return request.accept(html) ? html : null;
    },
  };
}
