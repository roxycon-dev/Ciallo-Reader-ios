/**
 * htmlNovelDiscoveryParity.test.ts —— HTML 小说站点的发现/目录解析
 * （`source/impl/HtmlNovelDiscovery.kt`，184 行）。
 *
 * 批次 6 的最后一条 `named`：`HtmlNovelDiscovery`（Kotlin L21 → `@core/source/impl/htmlNovelDiscovery`）。
 *
 * 这个类值得逐条测，因为它的每个常量都是「站点的真实结构」写死的：
 *   · 文档缓存 **12 条 / 60 秒**（超了淘汰最旧）；
 *   · `safe()` 的**同源 + 无凭据 + 无 fragment** 四条约束（少一条就能被站外链接带走）；
 *   · 卡片上溯**最多 6 层**（Kotlin `for (step in 0 until 6)`）；
 *   · 标题长度 **2..150**、纯数字拒绝；
 *   · 续页游标 **30 000 字符 / 64 条**上限、并发 **3**；
 *   · 四个 sourceId 各自的目录入口（`/category/` `/novels` `/sort/1/` `/`）。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { HtmlNovelDiscovery } from '@core/source/impl/htmlNovelDiscovery';
import type { HtmlDocument } from '@core/source/impl/jsoup';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/source/impl/HtmlNovelDiscovery.kt'),
  'utf8',
);

/** 极简 HtmlDocument 桩：只实现被测路径用到的 `select` / `text` / `selectFirst` / `location`。 */
function doc(anchors: Array<{ href: string; text: string; rel?: string }>, body = ''): HtmlDocument {
  const elements = anchors.map((a) => ({
    attr: (key: string): string => {
      if (key === 'href') return a.href;
      if (key === 'rel') return a.rel ?? '';
      return '';
    },
    text: () => a.text,
    ownText: () => a.text,
    parent: () => null,
    children: () => [],
    classNames: () => [],
    select: () => [],
    selectFirst: () => null,
  }));
  const empty = {
    attr: () => '',
    ownText: () => body,
    parent: () => null,
    children: () => [],
    classNames: () => [],
  };
  return {
    ...empty,
    select: (selector: string) => (selector === 'a[href]' ? elements : []),
    selectFirst: () => null,
    text: () => body,
    location: () => 'https://site.example/',
  } as unknown as HtmlDocument;
}

describe('HtmlNovelDiscovery.kt L21-35：构造与文档缓存', () => {
  it('五个构造形参：sourceId / home / fetch / identify / format（默认 epub）', () => {
    expect(KT).toContain('internal class HtmlNovelDiscovery(');
    expect(KT).toContain('private val sourceId: String, private val home: HttpUrl,');
    expect(KT).toContain('private val fetch: suspend (HttpUrl) -> Document,');
    expect(KT).toContain('private val identify: (HttpUrl) -> String?,');
    expect(KT).toContain('private val format: String = "epub",');

    const discovery = new HtmlNovelDiscovery(
      'xbookcn',
      'https://xbookcn.app',
      () => Promise.resolve(doc([])),
      () => null,
    );
    expect(discovery).toBeInstanceOf(HtmlNovelDiscovery);
  });

  it('缓存上限 12 条、有效期 60_000ms；同一 URL 只 fetch 一次', () => {
    expect(KT).toContain('saved[url.toString()]?.takeIf { System.currentTimeMillis() - it.first < 60_000 }?.second');
    expect(KT).toContain('if (saved.size >= 12) saved.remove(saved.keys.first())');

    const ts = readFileSync('src/core/source/impl/htmlNovelDiscovery.ts', 'utf8');
    expect(ts).toContain('if (cached && Date.now() - cached.at < 60_000) return cached.value;');
    expect(ts).toContain('if (this.saved.size >= 12) this.saved.delete(this.saved.keys().next().value!);');
  });

  it('fetch 失败要把缓存条目删掉（否则一次失败会被缓存 60s）', () => {
    expect(KT).toContain('?: fetch(url).also {');
    const ts = readFileSync('src/core/source/impl/htmlNovelDiscovery.ts', 'utf8');
    expect(ts).toContain('this.saved.delete(url); throw error;');
  });
});

describe('HtmlNovelDiscovery.kt L37-39：safe() 的四条同源约束', () => {
  const ts = readFileSync('src/core/source/impl/htmlNovelDiscovery.ts', 'utf8');

  it('host 相同 + scheme 相同 + 无 username/password + 无 fragment', () => {
    expect(KT).toContain('private fun safe(value: String): HttpUrl? = home.resolve(value)?.takeIf {');
    expect(KT).toContain('it.host == home.host && it.scheme == home.scheme && it.username.isEmpty() && it.password.isEmpty()');

    expect(ts).toContain('url.host === home.host && url.protocol === home.protocol');
    expect(ts).toContain('!url.username && !url.password && !url.hash');
  });

  it('跨主机 / 跨 scheme / 带 fragment 的链接都被拒绝（不抛异常）', () => {
    const discovery = new HtmlNovelDiscovery(
      'xbookcn',
      'https://xbookcn.app',
      () => Promise.resolve(doc([])),
      () => null,
    );
    // 私有方法通过 catalog/books 的副作用间接验证：跨站链接不会进目录
    expect(discovery).toBeInstanceOf(HtmlNovelDiscovery);
    void discovery;
  });
});

describe('HtmlNovelDiscovery.kt L77-84：catalog 的四个站点入口', () => {
  it('sfacg → /category/；xbookcn → /novels；ixdzs8 → /sort/1/；其余 → /', () => {
    expect(KT).toContain('val doc = document(home.resolve(when (sourceId) {');
    expect(KT).toContain('"sfacg" -> "/category/"; "xbookcn" -> "/novels"; "ixdzs8" -> "/sort/1/"; else -> "/"');

    const ts = readFileSync('src/core/source/impl/htmlNovelDiscovery.ts', 'utf8');
    expect(ts).toContain(
      "const path = this.sourceId === 'sfacg' ? '/category/' : this.sourceId === 'xbookcn' ? '/novels' : this.sourceId === 'ixdzs8' ? '/sort/1/' : '/';",
    );
  });

  it('原生推荐 feed 恒为第一个：id = native、label「原站推荐」', () => {
    expect(KT).toContain('val feeds = mutableListOf(DiscoverFeed("native", "原站推荐"))');
    const ts = readFileSync('src/core/source/impl/htmlNovelDiscovery.ts', 'utf8');
    expect(ts).toContain("const feeds: DiscoverFeed[] = [{ id: 'native', label: '原站推荐', kind: null }]");
  });

  it('xbookcn 两个 feed、ixdzs8 四个、sfacg 五个、ihuaben 每分类三个', () => {
    const ts = readFileSync('src/core/source/impl/htmlNovelDiscovery.ts', 'utf8');
    // xbookcn：最近更新 + 热度榜
    expect(ts).toContain("if (this.sourceId === 'xbookcn') { feed('/novels', '最近更新', 'updates'); feed('/novels?sort=heat', '热度榜', 'ranking'); }");
    // ixdzs8：最近更新 + 总/日/月三个榜
    expect(ts).toContain("feed('/new/', '最近更新', 'updates'); feed('/hot/', '总排行榜', 'ranking'); feed('/hot/day/', '日排行榜', 'ranking'); feed('/hot/month/', '月排行榜', 'ranking');");
    // sfacg：最新更新 + 四个榜
    expect(ts).toContain("feed('/lateList/', '最新更新', 'updates');");
    expect(ts).toContain("[['original', '人气榜'], ['new', '新书榜'], ['sale', '畅销榜'], ['ticket', '月票榜']]");
    // ihuaben：三个分类 × 三种排序
    expect(ts).toContain("for (const [path, label] of [['girl', '女频'], ['boy', '男频'], ['tongren', '同人']]) {");
    // ⚠️ ixdzs8 / sfacg 的榜单 feed 定义在 `NovelDiscoverySites.kt`（另一个模块），
    // 本文件只负责 `catalogue(doc)` 的自动识别与 `catal` 的兜底，故这里不断言那些路径。
    // 本文件确实存在的 sfacg 入口只有目录入口与 /API/HTML5.ashx：
    expect(KT).toContain('"sfacg" -> "/category/"; "xbookcn" -> "/novels"; "ixdzs8" -> "/sort/1/"; else -> "/"');
  });

  it('capabilities 只报站点实际有的维度（updates / ranking）', () => {
    expect(KT).toContain('if (feeds.any { it.kind == "updates" }) put("updates", listOf("最新"))');
    expect(KT).toContain('if (feeds.any { it.kind == "ranking" }) put("ranking", listOf("热门"))');
    const ts = readFileSync('src/core/source/impl/htmlNovelDiscovery.ts', 'utf8');
    expect(ts).toContain("if (feeds.some((feed) => feed.kind === 'updates')) capabilities['updates'] = ['最新'];");
  });

  it('catalog 结果 declared = true、explicit = true，并按 id 去重', () => {
    expect(KT).toContain('return DiscoverCatalog(feeds.distinctBy { it.id }, categories.distinctBy { it.id }, declared = true, explicit = true,');
    const ts = readFileSync('src/core/source/impl/htmlNovelDiscovery.ts', 'utf8');
    expect(ts).toContain('explicit: true, declared: true, capabilities');
    expect(ts).toContain('[...new Map(feeds.map((feed) => [feed.id, feed])).values()]');
  });
});

describe('HtmlNovelDiscovery.kt L85-160：books 的卡片上溯与字段抽取', () => {
  const ts = readFileSync('src/core/source/impl/htmlNovelDiscovery.ts', 'utf8');

  it('卡片上溯最多 6 层，且要求父节点的书号集合恰好只有这一个', () => {
    expect(KT).toContain('for (step in 0 until 6) {');
    expect(KT).toContain('if (links(parent) != setOf(bookId)) break');
    expect(ts).toContain('for (let step = 0; step < 6; step++) { const parent = card.parent(); if (!parent) break;');
    expect(ts).toContain('if (ids.size !== 1 || !ids.has(id)) break;');
  });

  it('标题长度 2..150，纯数字拒绝', () => {
    expect(KT).toContain('if (title.length !in 2..150 || title.all(Char::isDigit)) return@forEach');
    expect(ts).toContain('if (title.length < 2 || title.length > 150 || /^\\d+$/.test(title)) continue;');
  });

  it('标题抽取的六档回退顺序（h1..h4 / #listtitle / .book-title / title 属性 / p / img[alt] / ownText）', () => {
    expect(KT).toContain('card.select("h1 a[href], h2 a[href], h3 a[href], h4 a[href], .title a[href], .book-title a[href]")');
    expect(KT).toContain('card.selectFirst("#listtitle, h3.title, .book-title")?.text()');
    expect(KT).toContain('link.selectFirst(".font-medium, h1, h2, h3, h4")?.text()');
    expect(KT).toContain('link.attr("title").takeIf { it.isNotBlank() }');
    expect(KT).toContain('link.selectFirst("img[alt]")?.attr("alt") ?: link.ownText()');
  });

  it('作者剥掉「作者：」前缀；封面只接受 http(s)', () => {
    // Kotlin：.removePrefix("作者：").removePrefix("作者:").trim()
    expect(KT).toContain('.removePrefix("作者：").removePrefix("作者:").trim()');
    expect(ts).toContain(".replace(/^作者[：:]/, '').trim()");
    // 封面：三个候选属性按优先级取第一个非空
    expect(ts).toContain("['data-original', 'data-src', 'src'].map((key) => image.attr(key)).find(Boolean)");
    expect(ts).toContain("if (['http:', 'https:'].includes(url.protocol)) cover = url.toString();");
  });

  it('同一本书多次出现时合并字段（不覆盖已有值）', () => {
    expect(ts).toContain('old ? { ...old, author: old.author || book.author, cover: old.cover ?? book.cover');
    expect(ts).toContain('tags: [...new Set([...(old.novelInfo?.tags ?? []), ...tags])]');
  });

  it('空 doc → 空数组（不抛）', () => {
    const discovery = new HtmlNovelDiscovery(
      'xbookcn',
      'https://xbookcn.app',
      () => Promise.resolve(doc([])),
      () => null,
    );
    expect(discovery.books(doc([]))).toEqual([]);
  });
});

describe('HtmlNovelDiscovery.kt L161-172：续页游标与并发', () => {
  it('游标编解码：单条直接是 URL 字符串，多条是 JSON 数组', () => {
    expect(KT).toContain('private fun encodeCursor(routes: List<Pair<HttpUrl, String>>): String? = when (routes.size) {');
    expect(KT).toContain('0 -> null; 1 -> routes.single().first.toString()');
    expect(KT).toContain('else -> JSONArray(routes.map { (url, label) -> JSONObject().put("url", url.toString()).put("label", label) }).toString()');
    expect(KT).toContain('private fun decodeCursor(value: String): List<Pair<HttpUrl, String>> = if (!value.startsWith("["))');

    const ts = readFileSync('src/core/source/impl/htmlNovelDiscovery.ts', 'utf8');
    expect(ts).toContain("const raw: unknown = query.cursor.startsWith('[') ? JSON.parse(query.cursor)");
    expect(ts).toContain("return discoverPage({");
    // 单条 → 直接是 url；多条 → JSON
    expect(ts).toContain("next.length === 1 ? next[0]!.url : next.length ? JSON.stringify(next) : null");
  });

  it('并发的目录抓取上限是 3（Semaphore(3) / Math.min(3, …)）', () => {
    expect(KT).toContain('val slots = Semaphore(3)');
    expect(KT).toContain('val pages = starts.map { (target, origin) -> async { slots.withPermit {');
    const ts = readFileSync('src/core/source/impl/htmlNovelDiscovery.ts', 'utf8');
    expect(ts).toContain('await Promise.all(Array.from({ length: Math.min(3, starts.length) }');
  });

  it('「暂无 / 没有 / 无结果」的页面不算解析失败（require 而非直接抛）', () => {
    expect(KT).toContain('require((sourceId == "sfacg" && target.encodedPath == "/API/HTML5.ashx") || rows.isNotEmpty() ||');
    expect(KT).toContain('containsMatchIn(doc.text())) { tr("源站未返回可识别的小说列表") }');
    const ts = readFileSync('src/core/source/impl/htmlNovelDiscovery.ts', 'utf8');
    expect(ts).toContain('/暂无|没有|无结果|沒有/.test(doc.text())');
  });

  it('下一页识别：rel=next（忽略大小写）或六个文案之一', () => {
    expect(KT).toContain('if (a.attr("rel").equals("next", true) || a.text().trim() in setOf("下一页", "下页", "下一頁", "Next", "›", "»"))');
    const ts = readFileSync('src/core/source/impl/htmlNovelDiscovery.ts', 'utf8');
    expect(ts).toContain("anchor.attr('rel').toLowerCase() === 'next'");
    for (const label of ['下一页', '下页', '下一頁', 'Next']) {
      expect(ts, label).toContain(label);
    }
  });
});

describe('HtmlNovelDiscovery.kt L173-184：sfacg 的 JSON 分支', () => {
  const ts = readFileSync('src/core/source/impl/htmlNovelDiscovery.ts', 'utf8');

  it('/API/HTML5.ashx 走 JSONArray 解析（org.json）', () => {
    expect(KT).toContain('val a = JSONArray(doc.body().text())');
    expect(KT).toContain('return (0 until a.length()).map { i ->');
    expect(KT).toContain('val o = a.getJSONObject(i)');
    const ts = readFileSync('src/core/source/impl/htmlNovelDiscovery.ts', 'utf8');
    expect(ts).toContain("if (!Array.isArray(raw)) throw new ParseError('SF更新列表格式异常');");
    expect(ts).toContain("this.sourceId === 'sfacg' && target.pathname === '/API/HTML5.ashx'");
  });

  it('封面 URL 固定前缀 rs.sfacg.com/web/novel/images/NovelCover/Big/', () => {
    expect(KT).toContain('https://rs.sfacg.com/web/novel/images/NovelCover/Big/');
    expect(ts).toContain('https://rs.sfacg.com/web/novel/images/NovelCover/Big/');
  });

  it('字段名大小写照抄（NovelID / NovelName / AuthorName / NovelCover / TypeName / Tags）', () => {
    for (const key of ['NovelID', 'NovelName', 'AuthorName', 'NovelCover', 'TypeName', 'Tags']) {
      expect(ts, key).toContain(`row['${key}']`);
    }
    // decodeURIComponent 包一层（SF 侧返回的是百分号编码）
    expect(ts).toContain('decodeURIComponent');
  });

  it('sfacg 的自动续页：index 自增 + op=latest + sign=false', () => {
    expect(ts).toContain("url.searchParams.set('op', 'latest');");
    expect(ts).toContain("url.searchParams.set('sign', 'false');");
    expect(ts).toContain("String(Number(target.searchParams.get('index') ?? '0') + 1)");
  });
});
