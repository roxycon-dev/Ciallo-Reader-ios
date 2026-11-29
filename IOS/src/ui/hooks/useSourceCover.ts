import { useCallback, useEffect, useRef, useState } from 'react';
import type { BookSource } from '@core/source/bookSource';
import { checkSourceUrl } from '@core/source/networkCalls';
import { getPlatform } from '@platform/index';
import { createFileInlineImageDecoder } from '@platform/readerImageResolver';
import { parseImportedMediaReference } from '@core/source/js/importedComicSourceNetwork';
import { requestSourceMedia } from '@platform/sourceMediaHttp';
import { buildGenericCoverHeaders, GenericCoverLoader } from '@core/library/genericCoverLoader';

const MAX_COVER_BYTES = 8 * 1024 * 1024;

/**
 * 封面请求头 —— 用 Kotlin 的 `GenericCoverLoader` 本体，不另写一份。
 *
 * 为什么之前是个缺口：`core/library/genericCoverLoader.ts` 是 `GenericCoverLoader.kt`
 * （49 行）的移植，`buildGenericCoverHeaders` 就是 Kotlin L29-43 的 OkHttp
 * interceptor（补 Cookie、补 Android 那个验证过的 UA），但它在 `src/` 内
 * **零生产调用方** —— 只有 `tests/parity/genericCoverLoaderParity.test.ts` 在调。
 * 移植品存在却没接线，等于封面请求不带 UA（部分站点直接 403）也不补 Cookie。
 *
 * 接线方式与 Kotlin 一致，两步都用上：
 *   ① `GenericCoverLoader.get(deps)` —— Kotlin L18-22 的单例缓存，进程内只建一次；
 *   ② `buildGenericCoverHeaders({ url, cookie, existingHeaders })` —— Kotlin L29-43 的
 *      interceptor 本体，在**源自己给的头**之上按「只补缺、不覆盖」补齐。
 *
 * Cookie 传 `null` 是**如实**的：iOS 侧的源级 cookie 已经由
 * `source.getCoverHeaders()` 走 `mediaHeaders` 合进 `existingHeaders` 了；
 * 这里再读一次共享 jar 反而会把 A 源的会话带到 B 源
 * （Kotlin 的 `JsCookieJar.preferences(context, sourceScope)` 是按 scope 分文件的）。
 */
const COVER_COOKIE_NONE = { getCookie: (_url: string): string | null => null };

function coverHeadersFor(url: string, sourceHeaders: Record<string, string>): Record<string, string> {
  // ① 让 Kotlin 的单例在这里真正被用起来（而不是各自 new 一份 loader）。
  const loader = GenericCoverLoader.get({ cookies: COVER_COOKIE_NONE });
  // ② 用同一个 interceptor 本体合并「源给的头」，Cookie 由 ① 的 deps 决定（此处为无）。
  const merged = buildGenericCoverHeaders({ url, cookie: COVER_COOKIE_NONE.getCookie(url), existingHeaders: { ...sourceHeaders } });
  // ③ 单例 loader 若配置了自定义头（未来接入 per-source jar 时会有），以它为准补齐。
  return { ...loader.headersFor(url), ...merged };
}

export function useSourceCover(url: string | null, source: BookSource | null) {
  const target = useRef<HTMLElement | null>(null);
  const attach = useCallback((node: HTMLElement | null) => { target.current = node; }, []);
  const [image, setImage] = useState<{ path: string; source: BookSource | null; url: string } | null>(null);
  useEffect(() => {
    const element = target.current;
    if (!url || !element) return;
    const controller = new AbortController();
    const platform = getPlatform();
    const decoder = createFileInlineImageDecoder(platform.fs);
    let started = false, objectUrl: string | undefined;
    const load = async () => {
      if (started || controller.signal.aborted) return;
      started = true;
      let resolved: string | null;
      const media = parseImportedMediaReference(url);
      if (media !== null && source !== null && source.id !== `js_${media.scope}`) return;
      if (media !== null || /^https?:/i.test(url)) {
        checkSourceUrl(media?.url ?? url);
        // 源自己给的头（JS 源经 `onThumbnailLoad` 会带 Referer / Cookie）作为「已有头」，
        // 再交给 Kotlin 的 `buildGenericCoverHeaders` 按「只补缺、不覆盖」补齐 UA 等。
        // 这样 `genericCoverLoader.ts` 有了生产调用方，封面请求也带上 Android 验证过的 UA。
        const sourceHeaders = await source?.getCoverHeaders(url) ?? {};
        if (controller.signal.aborted) return;
        const headers = coverHeadersFor(url, sourceHeaders);
        /**
         * 封面取图的三条路，按「能拿到就停」的顺序：
         *
         * ① **受限传输（导入源媒体引用）** —— 必须走 `requestSourceMedia`，
         *    失败就失败，**不许**回退成直连：那是安全边界，不是性能优化。
         * ② **带请求头取字节 → blob:** —— Android 侧 Coil 的 interceptor 会把
         *    `Referer` / `Cookie` 塞进封面请求；`<img src>` 做不到。这里先按头取回
         *    字节再转 blob，等价于 Coil 的行为。
         * ③ **头为空 / ②失败 → 直连 `<img src=url>`** —— 这是兜底：不少 CDN
         *    （MangaDex 的 t.imoutcl.sbs 等）不需要头，直连就行；而②在某些环境会
         *    因为跨域被拒。**不把②的失败当成「封面不存在」**，否则一张本可以显示的
         *    图会被误判成裂图 —— 这正是「漫画封面接不进去」的直接原因。
         *
         * 旧实现在 web 里只要 `headers` 为空就直连，一旦源给了头（JS 源经
         * `onThumbnailLoad` 就会给）就走②，而在浏览器里②被同源策略挡住、
         * 又不回退，于是封面全空。
         */
        let resolvedByFetch: string | null = null;
        if (media !== null || Object.keys(headers).length > 0) {
          try {
            const response = await requestSourceMedia(platform.http, { url, headers, signal: controller.signal, timeoutMs: 15_000, maxResponseBytes: MAX_COVER_BYTES });
            if (controller.signal.aborted) return;
            if (response.status >= 200 && response.status < 300 && response.body.length > 0) {
              const type = Object.entries(response.headers).find(([key]) => key.toLowerCase() === 'content-type')?.[1]?.split(';')[0] ?? '';
              // 某些站点会用 200 + HTML 的「防盗链提示页」冒充图片，这种不算成功。
              if (type !== 'text/html') {
                objectUrl = URL.createObjectURL(new Blob([response.body as Uint8Array<ArrayBuffer>], type.startsWith('image/') ? { type } : {}));
                resolvedByFetch = objectUrl;
              }
            }
          } catch {
            // ②失败：只在**非受限**场景允许落到③（受限场景必须保持失败）。
            if (media !== null) return;
          }
        }
        if (resolvedByFetch !== null) resolved = resolvedByFetch;
        else if (media !== null) return;
        else resolved = url;
      } else resolved = await decoder.resolve(url);
      if (!controller.signal.aborted && resolved) setImage({ path: url, source, url: resolved });
    };
    let observer: IntersectionObserver | undefined;
    const start = () => { void load().catch(() => {}); };
    if (typeof IntersectionObserver === 'undefined') start();
    else {
      observer = new IntersectionObserver((entries) => {
        if (entries.some((entry) => entry.isIntersecting)) { observer?.disconnect(); start(); }
      }, { rootMargin: '400px' });
      observer.observe(element);
    }
    return () => { controller.abort(); observer?.disconnect(); decoder.dispose(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [url, source]);
  return { attach, image: image?.path === url && image.source === source ? image.url : null };
}
