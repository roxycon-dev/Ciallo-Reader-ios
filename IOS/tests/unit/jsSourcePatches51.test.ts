import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Script, runInNewContext } from 'node:vm';
import { JS_SOURCE_PATCH_VERSION, patchScript, patchCachedScript } from '@core/source/js/jsSourcePatches51';

/** `IOS/` —— 用于读两版 oracle 证据文件。 */
const ROOT = path.resolve(import.meta.dirname, '../..');

describe('current source repairs execute real repaired code', () => {
  it('keeps the e-hentai update URL quoted and leaves valid class syntax', () => {
    const patched = patchScript('ehentai', 'class Ehentai {\n    // update url\n    url = "https://cdn.jsdelivr.net/gh/venera-app/venera-configs@main/ehentai.js"\n}');
    expect(JS_SOURCE_PATCH_VERSION).toBe(51); expect(patched).toContain('async init()');
    expect(() => new Script(patched)).not.toThrow();
  });
  it('repairs hitomi without closing the image function before its return', () => {
    const source = `async function get_image_srcs(files) {
      const resp = await Network.get("https://" + domain + "/" + "gg.js?_=" + new Date().getTime(), {referer: refererUrl,});
      if (resp.status >= 400) { throw new Error(resp.status); }
      eval(resp.body); if (!gg.b) throw new Error();
      return files.map((image) => url_from_url_from_hash(0, image, "avif"));
    }`;
    const patched = patchScript('hitomi', source);
    expect(patched).toContain('__ggCacheTime'); expect(patched).toContain('"webp"'); expect(() => new Script(patched)).not.toThrow();
  });
  it.each(['copy_manga', 'copy_manga_multi_accounts'])('prevents optional network jobs during %s initialization, including pre-raw caches', (key) => {
    const source = `class CopyManga {
    init() {
        this.refreshSearchApi();
        this.refreshAppApi().catch(() => {});
    }
    refreshSearchApi() { throw new Error('Network must remain idle during init'); }
    refreshAppApi() { throw new Error('Network must remain idle during init'); }
}`;
    const patched = patchCachedScript(key, source);
    expect(() => runInNewContext(patched + '\nnew CopyManga().init()')).not.toThrow();
    expect(patched.match(/void 0/g)).toHaveLength(2);
  });
  it('parses balanced MYCOMIC chapter JSON without truncating brackets or escaped quotes in titles', () => {
    const patched = patchScript('mycomic', 'class MyComic {}');
    const chapters = [{ id: 7, title: '第一章 ] "中括号"', name: '\\path' }];
    const encoded = JSON.stringify(chapters);
    const result = runInNewContext(patched + '\n__cialloChapterJson(doc, html)', { doc: { querySelectorAll: () => [{ attributes: { 'x-data': `reader({chapters: ${encoded}, other: true})` } }] }, html: '' }) as string[];
    expect(JSON.parse(result[1]!)).toEqual(chapters);
    expect(patchCachedScript('mycomic', patched)).toBe(patched);
  });
  it('uses Comick cursors and truthful follow-count metadata in its native discovery handler', async () => {
    const calls: string[] = [];
    const patched = patchScript('comick', 'class Comick { static comic_status = {}; }');
    const result = await runInNewContext(patched + `\nComick.prototype.discover.load.call(new Comick(), {dimension:'ranking',range:'热门',status:'连载',page:2,offset:20,cursor:'next/token'})`, {
      Network: { get: async (url: string) => { calls.push(url); return { status: 200, body: JSON.stringify({ data: [{ slug: 'real-work', title: '作品', user_follow_count: 27, status: 1, md_covers: [] }], next_cursor: 'third-page' }) }; } },
    }) as { entries: Array<{ id: string; rank: number; followCount: number; statistic: string }>; nextCursor: string; hasMore: boolean };
    expect(calls).toEqual(['https://comick.art/api/search?order_by=user_follow_count&status=1&cursor=next%2Ftoken']);
    expect(result).toMatchObject({ hasMore: true, nextCursor: 'third-page', entries: [{ id: 'real-work//作品', rank: 21, followCount: 27, statistic: '关注 27' }] });
  });
  it('repairs both JVM-style multiline route arrays and retries only valid encrypted API responses', async () => {
    const source = `class JM {
    static fallbackServers = [
        "old.invalid",
    ];
    static apiDomains = ["old.invalid"];
    get baseUrl() { return 'https://' + JM.apiDomains[0]; }
    loadSetting() { return '1'; } loadData() { return null; } saveData(key, value) { this.saved = value; }
    getApiHeaders() { return {}; } convertData(value) { return value; }
    async get(url) { throw new Error('old route'); }
    async post(url, body) { return body; }
}`;
    const calls: string[] = [];
    const patched = patchScript('jm', source);
    expect(patched).not.toContain('old.invalid'); expect(() => new Script(patched)).not.toThrow();
    const result = await runInNewContext(patched + '\nnew JM().get("https://www.cdnhjk.net/api/test")', { Network: { get: async (url: string) => {
      calls.push(url); if (calls.length === 1) throw new Error('TLS unavailable'); if (calls.length === 2) return { status: 200, body: 'upstream proxy error' };
      return { status: 200, body: JSON.stringify({ data: '{"ok":true}' }) };
    } } }) as string;
    expect(JSON.parse(result)).toEqual({ ok: true }); expect(calls).toHaveLength(3);
  });

  /* ══════════════════════════════════════════════════════════════════════════
   * 49 → 51 的唯一补丁体变化：新增 `patchWnacgInit`（Kotlin JsSourceRepo.kt:826-836）
   * ══════════════════════════════════════════════════════════════════════════ */

  it('51 新增 patchWnacgInit：可用 origin 就短路发布页刷新，未就绪才刷新', async () => {
    const source = `class Wnacg {
    get baseUrl() { return this._base || ''; }
    loadSetting(key) { return key === 'refreshDomainsOnStart' ? '1' : ''; }
    async refreshDomains(force) { this.refreshed = (this.refreshed || 0) + 1; return 'https://wnacg.com'; }
    async init() {
        if (this.loadSetting('refreshDomainsOnStart')) await this.refreshDomains(false)
    }
}`;
    const patched = patchScript('wnacg', source);
    // 定位串被换成带 originReady 守卫的版本（Kotlin L827 的第一参数）
    expect(patched).toContain('let originReady = false;');
    expect(patched).toContain("originReady = /^https:\\/\\//.test(this.baseUrl)");
    expect(patched).toContain("if (!originReady && this.loadSetting('refreshDomainsOnStart'))");
    // 旧的无条件调用必须消失
    expect(patched).not.toContain(
      "\n        if (this.loadSetting('refreshDomainsOnStart')) await this.refreshDomains(false)\n",
    );
    expect(() => new Script(patched)).not.toThrow();

    // 已有可用 https origin → 不刷新
    const ready = await runInNewContext(
      patched + '\nconst w = new Wnacg(); w._base = "https://wnacg.com"; w.init().then(() => this.refreshed)',
      {},
    ) as number | undefined;
    expect(ready).toBeUndefined();
    // origin 还没就绪 → 照常刷新一次
    const cold = await runInNewContext(
      patched + '\nconst w2 = new Wnacg(); w2._base = ""; w2.init().then(() => w2.refreshed)',
      {},
    ) as number;
    expect(cold).toBe(1);
  });

  it('51 契约：androidPatchVersion 与基线一致，且 wnacg 之外 14 个键的产物未变', () => {
    expect(JS_SOURCE_PATCH_VERSION).toBe(51);
    // 两版 oracle 的产物哈希逐键对账（证据文件，不是自证）
    const prev = JSON.parse(
      readFileSync(path.join(ROOT, 'tests/fixtures/source-patches-49/oracle.json'), 'utf8'),
    ) as { sources: ReadonlyArray<{ key: string; androidPatchedSha256: string }> };
    const next = JSON.parse(
      readFileSync(path.join(ROOT, 'tests/fixtures/source-patches-51/oracle.json'), 'utf8'),
    ) as { androidPatchVersion: number; sources: ReadonlyArray<{ key: string; androidPatchedSha256: string }> };
    expect(next.androidPatchVersion).toBe(51);
    const before = new Map(prev.sources.map((item) => [item.key, item.androidPatchedSha256]));
    const changed = next.sources.filter((item) => before.get(item.key) !== item.androidPatchedSha256);
    expect(changed.map((item) => item.key)).toEqual(['wnacg']);
  });
});
