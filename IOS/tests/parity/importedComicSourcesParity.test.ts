/**
 * importedComicSourcesParity.test.ts —— Android 1.6.9 全新功能「本地导入漫画源」。
 *
 * 覆盖两个 Kotlin 文件（读 `androidReference()` 的真实原文）：
 *   · `source/js/ImportedComicSources.kt`（224 行）—— 身份计算 / AST 校验 / 安装判定 / 网络四闸
 *   · `ui/source/ComicSourceImportSheet.kt`（96 行）—— 默认勾选 / 详情三级分支 / 忙态互斥
 *
 * 这批断言为什么值得写满：
 *   ① **身份是 key 的 SHA-256 前 16 字节**，不是文件名 —— 改名重装必须落回同一槽位；
 *   ② **预览阶段只解析 AST、绝不执行脚本体** —— 用户没点「导入」，不能跑他的代码；
 *   ③ **网络四道闸**（请求 / 网络拦截器 / DNS / NO_PROXY）—— 少任何一道，
 *      本地源就能绕过全站的 `SourceNetworkPolicy`；
 *   ④ 默认勾选是**三条过滤的交集**，写漏一条就会把已装的源重新装一遍。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  ImportedComicSources,
  ImportedSourceError,
  IMPORTED_COMIC_SOURCES_DIR,
  IMPORTED_SOURCE_PROXY_MODE,
  MAX_BATCH,
  MAX_SCRIPT_BYTES,
  MAX_SOURCES,
  MEDIA_SCOPE_HEADER,
  assertImportedMediaRequest,
  checkImportedDnsAnswers,
  decodeImportedSource,
  importedComicNetworkRestriction,
  importedFileMatchesDefinition,
  importedInstallDecision,
  importedMediaScope,
  importedMediaUrl,
  importedRequestHeaders,
  importedRuntimeKey,
  importedSourceBinding,
  importedSourceFileNames,
  importedSourceId,
  inspectImportedMetadata,
  isAcceptableImportedScript,
  isImportedComicSourceId,
  isValidImportedKey,
  isValidImportedName,
  type ImportedSourceCandidate,
  type ImportedSourceDefinition,
} from '@core/source/js/importedComicSources';
import {
  COMIC_IMPORT_TRUST_NOTICE,
  COMIC_SOURCE_IMPORT_SHEET_TITLE,
  comicImportBusyText,
  comicImportButtonEnabled,
  comicImportButtonLabel,
  comicImportDismissEnabled,
  comicImportOverflowText,
  comicImportShowDivider,
  defaultImportSelection,
  importCandidateDetail,
} from '@core/ui/comicSourceImportSheet';

import { androidReference } from '../helpers/androidReference';

const SOURCES_KT = readFileSync(
  androidReference('app/src/main/java/com/example/source/js/ImportedComicSources.kt'),
  'utf8',
);
const SHEET_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/source/ComicSourceImportSheet.kt'),
  'utf8',
);

const DEFINITION: ImportedSourceDefinition = {
  key: 'my-comic.pack',
  name: '我的漫画源',
  version: '1.2.3',
  className: 'MyComicSource',
  script: 'class MyComicSource extends ComicSource {}',
  hasAccount: false,
  hasSearch: true,
};

describe('ImportedComicSources.kt L23-30：五个常量逐值', () => {
  it('512 KB / 20 / 200 / 标记头 / 目录名', () => {
    expect(SOURCES_KT).toContain('private const val MAX_SCRIPT_BYTES = 512 * 1024');
    expect(SOURCES_KT).toContain('const val MAX_BATCH = 20');
    expect(SOURCES_KT).toContain('private const val MAX_SOURCES = 200');
    expect(SOURCES_KT).toContain('const val MEDIA_SCOPE_HEADER = "X-Ciallo-Imported-Source"');
    expect(SOURCES_KT).toContain('File(context.filesDir, "imported_comic_sources")');

    expect(MAX_SCRIPT_BYTES).toBe(512 * 1024);
    expect(MAX_BATCH).toBe(20);
    expect(MAX_SOURCES).toBe(200);
    expect(MEDIA_SCOPE_HEADER).toBe('X-Ciallo-Imported-Source');
    expect(IMPORTED_COMIC_SOURCES_DIR).toBe('imported_comic_sources');
    expect(MAX_BATCH).toBeLessThan(MAX_SOURCES);
  });

  it('三条 RegeX 的形状逐字（key / className / runtimeKey）', () => {
    expect(SOURCES_KT).toContain('private val keyPattern = Regex("[A-Za-z0-9_.-]{1,100}")');
    expect(SOURCES_KT).toContain('private val classPattern = Regex("[A-Za-z_$][A-Za-z0-9_$]*")');
    expect(SOURCES_KT).toContain('private val runtimeKeyPattern = Regex("import_[a-f0-9]{32}")');

    expect(isValidImportedKey('abc-def_1.2')).toBe(true);
    expect(isValidImportedKey('')).toBe(false);
    expect(isValidImportedKey('has space')).toBe(false);
    expect(isValidImportedKey('a'.repeat(100))).toBe(true);
    expect(isValidImportedKey('a'.repeat(101))).toBe(false);
    // 中文 key 不允许（Kotlin 的 keyPattern 只收 ASCII）
    expect(isValidImportedKey('我的源')).toBe(false);
  });
});

describe('ImportedComicSources.kt L41-42：身份 = key 的 SHA-256 前 16 字节', () => {
  it('runtimeKey 是 `import_` + 32 位小写 hex（16 字节），id 再加 `js_` 前缀', () => {
    expect(SOURCES_KT).toContain('val hash = MessageDigest.getInstance("SHA-256").digest(key.toByteArray())');
    expect(SOURCES_KT).toContain('return "import_" + hash.take(16).joinToString("") { "%02x".format(it.toInt() and 255) }');
    expect(SOURCES_KT).toContain('val id: String get() = "js_$runtimeKey"');

    const runtimeKey = importedRuntimeKey('my-comic.pack');
    expect(runtimeKey).toMatch(/^import_[a-f0-9]{32}$/);
    // 取前 16 **字节** 不是 16 个 hex 字符：长度应为 7 + 32
    expect(runtimeKey).toHaveLength(7 + 32);
    expect(importedSourceId('my-comic.pack')).toBe(`js_${runtimeKey}`);
    expect(importedSourceId('my-comic.pack')).toMatch(/^js_import_[a-f0-9]{32}$/);
  });

  it('同一个 key 恒等（改名重装落回同一槽位）；不同 key 不同', () => {
    expect(importedRuntimeKey('a')).toBe(importedRuntimeKey('a'));
    expect(importedRuntimeKey('a')).not.toBe(importedRuntimeKey('b'));
    // 大小写敏感
    expect(importedRuntimeKey('Key')).not.toBe(importedRuntimeKey('key'));
  });

  it('isImportedId 只认 `js_import_<32hex>`；mediaScope 只要 runtimeKey 形状', () => {
    expect(SOURCES_KT).toContain('fun isImportedId(id: String) = id.startsWith("js_") && runtimeKeyPattern.matches(id.removePrefix("js_"))');
    expect(SOURCES_KT).toContain('fun mediaScope(value: String?) = value?.takeIf(runtimeKeyPattern::matches)');

    expect(isImportedComicSourceId(importedSourceId('x'))).toBe(true);
    // 仓库源（`js_some_repo_key`）不是导入源
    expect(isImportedComicSourceId('js_repo_source')).toBe(false);
    // 大写 hex 不匹配（Kotlin 的 pattern 是小写）
    expect(isImportedComicSourceId('js_import_ABCDEF0123456789ABCDEF0123456789')).toBe(false);
    // 缺前缀
    expect(isImportedComicSourceId('import_0123456789abcdef0123456789abcdef')).toBe(false);

    expect(importedMediaScope(importedRuntimeKey('x'))).toBe(importedRuntimeKey('x'));
    expect(importedMediaScope('js_import_x')).toBeNull();
    expect(importedMediaScope(null)).toBeNull();
  });
});

describe('ImportedComicSources.kt L92-124：AST 元数据校验', () => {
  it('L94 `count == 1` 是硬要求（0 个 / 2 个都不行）', () => {
    expect(SOURCES_KT).toContain('require(fields.optInt("count") == 1) { tr("每个文件须声明一个继承 ComicSource 的类") }');
    expect(() => inspectImportedMetadata({ count: 0 }, DEFINITION.script)).toThrow('每个文件须声明一个继承 ComicSource 的类');
    expect(() => inspectImportedMetadata({ count: 2 }, DEFINITION.script)).toThrow(ImportedSourceError);
  });

  it('L96 version 缺失/空白时补 "1.0.0"', () => {
    expect(SOURCES_KT).toContain('val version = fields.optString("version").trim().ifBlank { "1.0.0" }');
    const noVersion = inspectImportedMetadata(
      { count: 1, key: 'k', name: 'n', className: 'C', hasSearch: true },
      'class C extends ComicSource {}',
    );
    expect(noVersion.version).toBe('1.0.0');
    // 有值时原样（含 trim）
    const withVersion = inspectImportedMetadata(
      { count: 1, key: 'k', name: 'n', className: 'C', version: '  2.0.0  ', hasSearch: true },
      'class C extends ComicSource {}',
    );
    expect(withVersion.version).toBe('2.0.0');
  });

  it('L119-121 key / name 的判定（含控制字符与长度）', () => {
    expect(SOURCES_KT).toContain('require(keyPattern.matches(key) && name.length in 1..120 && name.none(Char::isISOControl))');
    expect(isValidImportedName('我的源')).toBe(true);
    expect(isValidImportedName('')).toBe(false);
    expect(isValidImportedName('a'.repeat(120))).toBe(true);
    expect(isValidImportedName('a'.repeat(121))).toBe(false);
    // 控制字符（U+0000..U+001F 与 U+007F..U+009F）
    expect(isValidImportedName('bad\u0007name')).toBe(false);
    expect(isValidImportedName('bad\u0085name')).toBe(false);
    // 普通空格与全角字符没问题
    expect(isValidImportedName('my source')).toBe(true);

    expect(() => decodeImportedSource({ key: 'bad key', name: 'n', version: '1', className: 'C', script: 'x' }))
      .toThrow('漫画源须声明有效的 name 和 key');
  });

  it('L122-123 脚本上限按 UTF-8 字节算（不是字符数）', () => {
    expect(SOURCES_KT).toContain('script.toByteArray().size <= MAX_SCRIPT_BYTES');
    // 1 个中文字符 = 3 字节 → 512KB 只能放约 17.4 万个中文
    const justUnder = 'a'.repeat(MAX_SCRIPT_BYTES);
    expect(isAcceptableImportedScript(justUnder)).toBe(true);
    expect(isAcceptableImportedScript(`${justUnder}a`)).toBe(false);
    // 中文：字节数超限，但字符数远没到
    const chinese = '中'.repeat(Math.floor(MAX_SCRIPT_BYTES / 3) + 1);
    expect(chinese.length).toBeLessThan(MAX_SCRIPT_BYTES);
    expect(isAcceptableImportedScript(chinese)).toBe(false);
    expect(isAcceptableImportedScript('   ')).toBe(false);
  });

  it('L123 `hasSearch` 缺省 true（`optBoolean("hasSearch", true)`）', () => {
    expect(SOURCES_KT).toContain('record.optBoolean("hasSearch", true)');
    const decoded = decodeImportedSource({
      key: 'k', name: 'n', version: '1', className: 'C', script: 'x',
    });
    expect(decoded.hasSearch).toBe(true);
    expect(decoded.hasAccount).toBe(false);
    const explicit = decodeImportedSource({
      key: 'k', name: 'n', version: '1', className: 'C', script: 'x',
      hasSearch: false, hasAccount: true,
    });
    expect(explicit.hasSearch).toBe(false);
    expect(explicit.hasAccount).toBe(true);
  });

  it('`source(context)` 把定义摊成运行期绑定（六个身份字段）', () => {
    expect(SOURCES_KT).toContain('fun source(context: Context) = JsComicSource(');
    expect(SOURCES_KT).toContain('importedClassName = className, importedAccount = hasAccount, importedSearch = hasSearch,');
    const binding = importedSourceBinding(DEFINITION);
    expect(binding).toEqual({
      runtimeKey: importedRuntimeKey(DEFINITION.key),
      id: importedSourceId(DEFINITION.key),
      name: DEFINITION.name,
      version: DEFINITION.version,
      className: DEFINITION.className,
      account: false,
      search: true,
    });
  });
});

describe('ImportedComicSources.kt L168-186：安装与上限', () => {
  it('已装同 id → 只有 replace 才覆盖；未装且到 200 → 抛上限', () => {
    expect(SOURCES_KT).toContain('if (file.baseFile.exists()) {');
    expect(SOURCES_KT).toContain('if (!replace) return@synchronized null');
    expect(SOURCES_KT).toContain('count { it.extension == "json" } < MAX_SOURCES) {');
    expect(SOURCES_KT).toContain('tr("已达到本地漫画源数量上限")');

    expect(importedInstallDecision(0, false, false)).toBe('install');
    expect(importedInstallDecision(0, true, false)).toBe('skip');
    expect(importedInstallDecision(0, true, true)).toBe('install');
    // 已装的不占「新增」名额，即使已满也能替换
    expect(importedInstallDecision(MAX_SOURCES, true, true)).toBe('install');
    expect(() => importedInstallDecision(MAX_SOURCES, false, false)).toThrow('已达到本地漫画源数量上限');
    expect(importedInstallDecision(MAX_SOURCES - 1, false, false)).toBe('install');
  });

  it('L144-146 records() 只认 .json、按文件名排序、截到 200', () => {
    expect(SOURCES_KT).toContain('filter { it.extension == "json" }.sortedBy(File::getName)');
    expect(SOURCES_KT).toContain('.take(MAX_SOURCES)');
    expect(importedSourceFileNames(['b.json', 'a.json', 'c.txt', 'c.json'])).toEqual([
      'a.json', 'b.json', 'c.json',
    ]);
    const many = Array.from({ length: MAX_SOURCES + 5 }, (_, i) => `${String(i).padStart(4, '0')}.json`);
    expect(importedSourceFileNames(many)).toHaveLength(MAX_SOURCES);
    // 排序是字典序：'0010.json' 在 '0009.json' 之后
    expect(importedSourceFileNames(['0010.json', '0009.json'])[0]).toBe('0009.json');
  });

  it('L146 文件名必须等于 `<id>.json`（防手工拷入顶替）', () => {
    expect(SOURCES_KT).toContain('read(AtomicFile(file))?.takeIf { file.name == "${it.id}.json" }');
    const id = importedSourceId('k');
    expect(importedFileMatchesDefinition(`${id}.json`, id)).toBe(true);
    expect(importedFileMatchesDefinition('other.json', id)).toBe(false);
    expect(importedFileMatchesDefinition(`${id}.JSON`, id)).toBe(false);
  });

  it('L185-186 remove 先 `require(isImportedId)`，删完还 check 文件真的没了', () => {
    expect(SOURCES_KT).toContain('fun remove(context: Context, id: String) = synchronized(installLock) {');
    expect(SOURCES_KT).toContain('require(isImportedId(id))');
    expect(SOURCES_KT).toContain('check(!file(context, id).baseFile.exists()) { tr("删除漫画源失败") }');
  });
});

describe('ImportedComicSources.kt L134-140 / L205-224：网络四道闸', () => {
  const allowAll = { check: () => undefined };
  const denyAll = { check: () => { throw new Error('denied'); } };

  it('mediaUrl：三道判定（合法 URL / 过策略 / 无 userinfo）', () => {
    expect(SOURCES_KT).toContain('val parsed = url.toHttpUrlOrNull() ?: return null');
    expect(SOURCES_KT).toContain('com.example.source.SourceNetworkPolicy.check(parsed, null)');
    expect(SOURCES_KT).toContain('if (parsed.username.isNotEmpty() || parsed.password.isNotEmpty()) null');

    expect(importedMediaUrl('https://a.example/1.jpg', allowAll)).toBe('https://a.example/1.jpg');
    expect(importedMediaUrl('http://a.example/1.jpg', allowAll)).toBe('http://a.example/1.jpg');
    // 非法 / 非 http
    expect(importedMediaUrl('not a url', allowAll)).toBeNull();
    expect(importedMediaUrl('file:///etc/passwd', allowAll)).toBeNull();
    expect(importedMediaUrl('ftp://a.example/x', allowAll)).toBeNull();
    // 策略拒绝
    expect(importedMediaUrl('https://a.example/1.jpg', denyAll)).toBeNull();
    // 带凭据一律拒绝
    expect(importedMediaUrl('https://user:pass@a.example/1.jpg', allowAll)).toBeNull();
    expect(importedMediaUrl('https://user@a.example/1.jpg', allowAll)).toBeNull();
  });

  it('请求拦截器用 `require` 抛错（不是静默放行）', () => {
    expect(SOURCES_KT).toContain('require(ImportedComicSources.mediaUrl(request.url.toString()) != null)');
    expect(assertImportedMediaRequest('https://a.example/x', allowAll)).toBe('https://a.example/x');
    expect(() => assertImportedMediaRequest('https://a.example/x', denyAll)).toThrow(ImportedSourceError);
  });

  it('跨域才剥 Cookie / Authorization / Proxy-Authorization；标记头无条件剥', () => {
    expect(SOURCES_KT).toContain('val outgoing = request.newBuilder().removeHeader(ImportedComicSources.MEDIA_SCOPE_HEADER)');
    expect(SOURCES_KT).toContain('if (url.host != chain.call().request().url.host) {');
    expect(SOURCES_KT).toContain('outgoing.removeHeader("Cookie").removeHeader("Authorization").removeHeader("Proxy-Authorization")');

    const headers = {
      Cookie: 'sid=1',
      Authorization: 'Bearer t',
      'Proxy-Authorization': 'Basic x',
      Accept: 'image/*',
      [MEDIA_SCOPE_HEADER]: importedRuntimeKey('k'),
    };
    // 同域：只剥内部标记头，凭据保留
    const sameHost = importedRequestHeaders('a.example', 'a.example', headers);
    expect(sameHost).toEqual({ Cookie: 'sid=1', Authorization: 'Bearer t', 'Proxy-Authorization': 'Basic x', Accept: 'image/*' });
    // 跨域：凭据全剥
    const crossHost = importedRequestHeaders('a.example', 'evil.example', headers);
    expect(crossHost).toEqual({ Accept: 'image/*' });
    // 大小写不敏感
    const lower = importedRequestHeaders('a.example', 'evil.example', { cookie: 'sid=1', accept: 'x' });
    expect(lower).toEqual({ accept: 'x' });
    // 标记头即便大小写不同也要剥
    const odd = importedRequestHeaders('a.example', 'a.example', { 'x-ciallo-imported-source': 'import_x' });
    expect(odd).toEqual({});
  });

  it('DNS 钩子逐个答案都要过策略（防 DNS 重绑定）', () => {
    expect(SOURCES_KT).toContain('override fun lookup(hostname: String) = SourceDns.dns().lookup(hostname)');
    expect(SOURCES_KT).toContain('.onEach { com.example.source.SourceNetworkPolicy.checkAddress(hostname, it, null) }');
    const seen: string[] = [];
    checkImportedDnsAnswers('a.example', ['1.2.3.4', '5.6.7.8'], {
      checkAddress: (host, addr) => seen.push(`${host}:${addr}`),
    });
    expect(seen).toEqual(['a.example:1.2.3.4', 'a.example:5.6.7.8']);
    // 任一条被拒 → 整个解析失败（不能「有一条通过就放行」）
    expect(() =>
      checkImportedDnsAnswers('a.example', ['1.2.3.4', '127.0.0.1'], {
        checkAddress: (_h, addr) => {
          if (addr.startsWith('127.')) throw new Error('loopback');
        },
      }),
    ).toThrow('loopback');
  });

  it('代理恒为 NO_PROXY；四闸汇总成一个描述符', () => {
    expect(SOURCES_KT).toContain('.proxy(java.net.Proxy.NO_PROXY)');
    expect(IMPORTED_SOURCE_PROXY_MODE).toBe('NO_PROXY');
    const restriction = importedComicNetworkRestriction();
    expect(restriction.proxy).toBe('NO_PROXY');
    expect(restriction.mediaScopeHeader).toBe(MEDIA_SCOPE_HEADER);
    expect(restriction.requestGate).toBe(importedMediaUrl);
    expect(restriction.stripHeaders).toBe(importedRequestHeaders);
    expect(restriction.dnsGate).toBe(checkImportedDnsAnswers);
  });

  it('L205 `restrictImportedComicNetwork()` 是 OkHttp 扩展函数，四段按序装在同一个 Builder 上', () => {
    // 签名 + 四段（addInterceptor → addNetworkInterceptor → dns → proxy）
    expect(SOURCES_KT).toContain('internal fun okhttp3.OkHttpClient.Builder.restrictImportedComicNetwork() = addInterceptor { chain ->');
    expect(SOURCES_KT).toContain('}.addNetworkInterceptor { chain ->');
    expect(SOURCES_KT).toContain('}.dns(object : okhttp3.Dns {');
    expect(SOURCES_KT).toContain('}).proxy(java.net.Proxy.NO_PROXY)');

    // 四段在源码里的出现顺序必须与声明顺序一致（先请求拦截、再网络拦截、再 DNS、最后 proxy）
    const order = [
      SOURCES_KT.indexOf('addInterceptor { chain ->'),
      SOURCES_KT.indexOf('addNetworkInterceptor { chain ->'),
      SOURCES_KT.indexOf('}.dns(object : okhttp3.Dns {'),
      SOURCES_KT.indexOf('}).proxy(java.net.Proxy.NO_PROXY)'),
    ];
    expect(order.every((value) => value > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);

    // iOS 侧把这四段摊成描述符 —— 平台层照它装同一条 client
    const restriction = importedComicNetworkRestriction();
    expect(Object.keys(restriction).sort()).toEqual([
      'dnsGate', 'mediaScopeHeader', 'proxy', 'requestGate', 'stripHeaders',
    ]);
  });

  it('`object ImportedComicSources` 的调用点命名空间齐全', () => {
    expect(ImportedComicSources.MAX_BATCH).toBe(MAX_BATCH);
    expect(ImportedComicSources.MAX_SOURCES).toBe(MAX_SOURCES);
    expect(ImportedComicSources.DIR).toBe(IMPORTED_COMIC_SOURCES_DIR);
    expect(ImportedComicSources.isImportedId(importedSourceId('k'))).toBe(true);
    expect(ImportedComicSources.mediaUrl('https://a.example/x', allowAll)).toBe('https://a.example/x');
  });
});

describe('ComicSourceImportSheet.kt L32-96：预览面板', () => {
  const candidate = (
    over: Partial<{ fileName: string; installedVersion: string | null; error: string | null }> = {},
  ): ImportedSourceCandidate => ({
    fileName: over.fileName ?? 'a.js',
    definition: DEFINITION,
    error: over.error ?? null,
    installedVersion: over.installedVersion ?? null,
  });

  it('L41-45 默认勾选 = 未装 ∩ 有定义 ∩ 不在现有源里', () => {
    expect(SHEET_KT).toContain('mutableStateOf(candidates.filter { it.installedVersion == null }');
    expect(SHEET_KT).toContain('.mapNotNull { it.definition?.id }.filterNot(existing::containsKey).toSet())');

    const items = [
      candidate({ fileName: 'fresh.js' }),                                     // 全新 → 选
      candidate({ fileName: 'noscript.js' }),                                  // 解析失败 → 不选
      candidate({ fileName: 'already.js', installedVersion: '1.0.0' }),        // 已装 → 不选
      candidate({ fileName: 'occupied.js' }),                                  // 被别的源占用 → 不选
    ];
    items[1] = { ...items[1]!, definition: null, error: 'boom' };
    const ids = new Map<unknown, string | null>([
      [items[0], 'js_import_a'],
      [items[1], null],
      [items[2], 'js_import_b'],
      [items[3], 'js_import_c'],
    ]);
    const selected = defaultImportSelection(items, new Set(['js_import_c']), (c) => ids.get(c) ?? null);
    expect([...selected]).toEqual(['js_import_a']);
  });

  it('L67-75 详情三级分支（含「已装版本」的两个来源优先级）', () => {
    expect(SHEET_KT).toContain('val installedVersion = candidate.installedVersion');
    expect(SHEET_KT).toContain('?: (definition?.let { existing[it.id] } as? JsComicSource)?.version');
    expect(SHEET_KT).toContain('definition == null -> candidate.error.orEmpty()');
    expect(SHEET_KT).toContain('installedVersion != null -> "${tr("替换现有版本")} $installedVersion → ${definition.version}"');
    expect(SHEET_KT).toContain('else -> "${definition.key} · ${definition.version}"');

    const def = { id: 'js_import_x', key: 'k', version: '2.0.0' };
    // 解析失败
    expect(importCandidateDetail({ ...candidate(), definition: null, error: '语法错误' }, null, null))
      .toEqual({ kind: 'error', text: '语法错误' });
    // candidate.installedVersion 优先
    expect(importCandidateDetail(candidate({ installedVersion: '1.0.0' }), def, '0.9.0'))
      .toEqual({ kind: 'replace', text: '替换现有版本 1.0.0 → 2.0.0' });
    // 回落到 existing 对象的 version
    expect(importCandidateDetail(candidate(), def, '0.9.0'))
      .toEqual({ kind: 'replace', text: '替换现有版本 0.9.0 → 2.0.0' });
    // 都没有 → 全新
    expect(importCandidateDetail(candidate(), def, null)).toEqual({ kind: 'fresh', text: 'k · 2.0.0' });
  });

  it('L33-37 忙态 / 溢出 / 按钮的四种状态', () => {
    expect(SHEET_KT).toContain('WenkuActionSheet(tr("导入漫画源"), onDismiss = onDismiss, dismissEnabled = !preview.busy)');
    expect(SHEET_KT).toContain('Text(tr(if (candidates.isEmpty()) "正在识别 JS 文件…" else "正在导入漫画源…"))');
    expect(SHEET_KT).toContain('if (preview.overflow > 0) {');
    expect(SHEET_KT).toContain('Text(tr("每次最多导入 20 个，另有 %d 个未检查").format(preview.overflow)');
    expect(SHEET_KT).toContain('tr("导入所选（%d）").format(selected.size), onClick = { onInstall(selected) },');
    expect(SHEET_KT).toContain('modifier = Modifier.fillMaxWidth(), enabled = selected.isNotEmpty(), selected = true,');

    expect(COMIC_SOURCE_IMPORT_SHEET_TITLE).toBe('导入漫画源');
    expect(comicImportBusyText(0)).toBe('正在识别 JS 文件…');
    expect(comicImportBusyText(3)).toBe('正在导入漫画源…');
    expect(comicImportDismissEnabled(true)).toBe(false);
    expect(comicImportDismissEnabled(false)).toBe(true);
    expect(comicImportOverflowText(0)).toBeNull();
    expect(comicImportOverflowText(-1)).toBeNull();
    expect(comicImportOverflowText(5)).toBe('20 个之外另有 5 个未检查（每次最多导入 20 个）');
    expect(comicImportButtonLabel(0)).toBe('导入所选（0）');
    expect(comicImportButtonLabel(3)).toBe('导入所选（3）');
    expect(comicImportButtonEnabled(0)).toBe(false);
    expect(comicImportButtonEnabled(1)).toBe(true);
  });

  it('L51 分隔线不在第一个候选之前；L56 顶部说明文案逐字', () => {
    expect(SHEET_KT).toContain('if (index != 0) HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)');
    expect(SHEET_KT).toContain('tr("仅安装你信任的 Venera 兼容脚本。")');
    expect(comicImportShowDivider(0)).toBe(false);
    expect(comicImportShowDivider(1)).toBe(true);
    expect(COMIC_IMPORT_TRUST_NOTICE).toBe('仅安装你信任的 Venera 兼容脚本。');
  });

  it('L44-46 / L88 忙态时只显示进度、不渲染底部按钮', () => {
    expect(SHEET_KT).toContain('AnimatedContent(preview.busy, label = "comicSourceImport") { busy ->');
    expect(SHEET_KT).toContain('if (busy) {');
    expect(SHEET_KT).toContain('CircularProgressIndicator(Modifier.padding(4.dp))');
    expect(SHEET_KT).toContain('if (!preview.busy) {');
  });

  it('L80-84 / L70 解析失败的候选不可勾选（`if (definition != null)` 才画 Checkbox）', () => {
    expect(SHEET_KT).toContain('if (definition != null) {');
    expect(SHEET_KT).toContain('Checkbox(');
    expect(SHEET_KT).toContain('checked = definition.id in selected,');
  });
});
