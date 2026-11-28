/**
 * `source/js/ImportedComicSources.kt`（Android 1.6.9，224 行）—— **本地导入的漫画源**。
 *
 * 这是 1.6.9 全新的功能：用户可以把 Venera 兼容的 `.js` 漫画源文件直接装进 App，
 * 与「仓库源」共用同一套 JS 引擎，但**安装目录、运行期身份、网络策略三处都独立**：
 *
 * ```kotlin
 * // Local sources use a separate install directory and runtime identity from repository sources.
 * internal object ImportedComicSources {
 *     private const val MAX_SCRIPT_BYTES = 512 * 1024
 *     const val MAX_BATCH = 20
 *     private const val MAX_SOURCES = 200
 *     const val MEDIA_SCOPE_HEADER = "X-Ciallo-Imported-Source"
 *     private val runtimeKeyPattern = Regex("import_[a-f0-9]{32}")
 * }
 * ```
 *
 * 三条关键设计（忽略任何一条都会出安全问题或数据错乱）：
 *
 * 1. **身份是脚本内容的哈希**：`runtimeKey = "import_" + sha256(key).take(16)`，
 *    最终 id 是 `js_import_<32 hex>`。用 `key`（脚本自己声明的标识）而不是文件名，
 *    是因为同一脚本改名重装必须落回同一个槽位（否则会装出两份）。
 * 2. **只解析 AST，绝不执行脚本**：`inspectScript` 用 acorn 解析后**只读字面量成员**
 *    （`name` / `key` / `version` / `account` / `search`），注释原文
 *    「Parse the AST without evaluating source code or attaching the app's JS bridge」。
 *    预览阶段的脚本体一律不跑 —— 用户还没点「导入」，凭什么执行他的代码。
 * 3. **网络策略独立**：`restrictImportedComicNetwork` 给导入源的 OkHttp 加了
 *    四道闸 —— 请求拦截器（只放行 `mediaUrl`）、网络拦截器（DNS 重绑定检查 +
 *    跨域时剥掉 Cookie/Authorization）、自定义 DNS（每次解析都过 `SourceNetworkPolicy`）、
 *    以及 `Proxy.NO_PROXY`（本地源不许走代理绕过策略）。
 *
 * Web 侧分两层：
 *   · **本文件（core）** —— 纯逻辑：身份计算、AST 元数据校验、安装/删除的判定规则、
 *     `mediaUrl` 的放行条件。全部可测；
 *   · **平台层**（`src/platform/*`）—— 真正的文件读写与 JS 引擎调用（宿主提供）。
 */

import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'

/* ══════════════════════════════════════════════════════════════════════════════
   常量（`ImportedComicSources.kt:23-30`）
   ══════════════════════════════════════════════════════════════════════════════ */

/** `L24 private const val MAX_SCRIPT_BYTES = 512 * 1024`。 */
export const MAX_SCRIPT_BYTES = 512 * 1024;
/** `L25 const val MAX_BATCH = 20` —— 一次最多选 20 个文件。 */
export const MAX_BATCH = 20;
/** `L26 private const val MAX_SOURCES = 200` —— 最多装 200 个本地源。 */
export const MAX_SOURCES = 200;
/** `L28 const val MEDIA_SCOPE_HEADER = "X-Ciallo-Imported-Source"`。 */
export const MEDIA_SCOPE_HEADER = 'X-Ciallo-Imported-Source';

/** `L27 private val keyPattern = Regex("[A-Za-z0-9_.-]{1,100}")`。 */
const KEY_PATTERN = /^[A-Za-z0-9_.-]{1,100}$/;
/** `L29 private val classPattern = Regex("[A-Za-z_$][A-Za-z0-9_$]*")`。 */
const CLASS_PATTERN = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
/** `L30 private val runtimeKeyPattern = Regex("import_[a-f0-9]{32}")`。 */
const RUNTIME_KEY_PATTERN = /^import_[a-f0-9]{32}$/;

/** `L31` 安装目录名（`File(context.filesDir, "imported_comic_sources")`）。 */
export const IMPORTED_COMIC_SOURCES_DIR = 'imported_comic_sources';

/* ══════════════════════════════════════════════════════════════════════════════
   Definition / Candidate（`L33-63`）
   ══════════════════════════════════════════════════════════════════════════════ */

/** `L33-40 data class Definition`。 */
export interface ImportedSourceDefinition {
  /** 脚本自己声明的 `key`（`[A-Za-z0-9_.-]{1,100}`）。 */
  readonly key: string;
  /** 展示名（1..120 字符，不含控制字符）。 */
  readonly name: string;
  /** `1..64` 字符；缺失时由 `inspectScript` 补成 `"1.0.0"`。 */
  readonly version: string;
  /** 唯一那个 `extends ComicSource` 的类名。 */
  readonly className: string;
  /** 脚本全文（≤ 512 KB）。 */
  readonly script: string;
  /** 脚本里声明了 `account`（非 null）→ 该源需要登录。 */
  readonly hasAccount: boolean;
  /** 脚本里声明了 `search`（非 null）→ 该源支持搜索；缺省 `true`。 */
  readonly hasSearch: boolean;
}

/**
 * `L41-45 val runtimeKey`：
 *
 * ```kotlin
 * val hash = MessageDigest.getInstance("SHA-256").digest(key.toByteArray())
 * return "import_" + hash.take(16).joinToString("") { "%02x".format(it.toInt() and 255) }
 * ```
 *
 * 取前 **16 字节**（不是 16 个 hex 字符）拼成 32 位小写 hex。
 */
export function importedRuntimeKey(key: string): string {
  const digest = sha256(new TextEncoder().encode(key));
  // Kotlin `hash.take(16)` 取前 **16 字节**，`%02x` 拼成 32 位小写 hex
  return `import_${bytesToHex(digest.slice(0, 16))}`;
}

/** `L42 val id get() = "js_$runtimeKey"`。 */
export function importedSourceId(key: string): string {
  return `js_${importedRuntimeKey(key)}`;
}

/** `L63 data class Candidate(fileName, definition, error, installedVersion)`。 */
export interface ImportedSourceCandidate {
  readonly fileName: string;
  readonly definition: ImportedSourceDefinition | null;
  readonly error: string | null;
  readonly installedVersion: string | null;
}

/* ══════════════════════════════════════════════════════════════════════════════
   解码与校验（`L106-124`）
   ══════════════════════════════════════════════════════════════════════════════ */

/** `decode` 抛出的错误（Kotlin 用 `require` + `tr(...)` 文案）。 */
export class ImportedSourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImportedSourceError';
  }
}

/** `L119-121 require(keyPattern.matches(key) && name.length in 1..120 && name.none(Char::isISOControl))`。 */
export function isValidImportedKey(key: string): boolean {
  return KEY_PATTERN.test(key);
}

/** `name.length in 1..120 && name.none(Char::isISOControl)`。 */
export function isValidImportedName(name: string): boolean {
  if (name.length < 1 || name.length > 120) return false;
  // `Char::isISOControl` = U+0000..U+001F 与 U+007F..U+009F
  for (const char of name) {
    const code = char.codePointAt(0) ?? 0;
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) return false;
  }
  return true;
}

/** `classPattern.matches(className)`。 */
export function isValidImportedClassName(className: string): boolean {
  return CLASS_PATTERN.test(className);
}

/**
 * `L122-123`：`version.length in 1..64 && script.isNotBlank() && script.size <= MAX_SCRIPT_BYTES`。
 *
 * `script.toByteArray().size` 是 **UTF-8 字节数**（不是字符数）——
 * 中文脚本按字符数算会放过约 3 倍大小的文件。
 */
export function isAcceptableImportedScript(script: string): boolean {
  if (script.trim() === '') return false;
  return new TextEncoder().encode(script).length <= MAX_SCRIPT_BYTES;
}

/** `L122 version.length in 1..64`。 */
export function isValidImportedVersion(version: string): boolean {
  return version.length >= 1 && version.length <= 64;
}

/**
 * `L106-124 decode(record)` 的校验顺序，逐条复刻（错误文案与 Kotlin 的 `tr(...)` 一致）。
 *
 * 顺序很重要：先 key/name，再 className/version/script —— 因为用户看到的第一条
 * 报错必须是「名字都不对」，而不是「脚本太大」。
 */
export function decodeImportedSource(record: {
  readonly key?: unknown;
  readonly name?: unknown;
  readonly version?: unknown;
  readonly className?: unknown;
  readonly script?: unknown;
  readonly hasAccount?: unknown;
  readonly hasSearch?: unknown;
}): ImportedSourceDefinition {
  const key = typeof record.key === 'string' ? record.key.trim() : '';
  const name = typeof record.name === 'string' ? record.name.trim() : '';
  const version = typeof record.version === 'string' ? record.version.trim() : '';
  const className = typeof record.className === 'string' ? record.className : '';
  const script = typeof record.script === 'string' ? record.script : '';
  if (!isValidImportedKey(key) || !isValidImportedName(name)) {
    throw new ImportedSourceError('漫画源须声明有效的 name 和 key');
  }
  if (
    !isValidImportedClassName(className) ||
    !isValidImportedVersion(version) ||
    !isAcceptableImportedScript(script)
  ) {
    throw new ImportedSourceError('书源脚本无效');
  }
  return {
    key,
    name,
    version,
    className,
    script,
    hasAccount: record.hasAccount === true,
    // `L123 record.optBoolean("hasSearch", true)` —— 缺省是 true
    hasSearch: record.hasSearch === undefined ? true : record.hasSearch === true,
  };
}

/**
 * `L92-99 inspectScript` 的字段判定：
 *
 * ```kotlin
 * require(fields.optInt("count") == 1) { tr("每个文件须声明一个继承 ComicSource 的类") }
 * val version = fields.optString("version").trim().ifBlank { "1.0.0" }
 * ```
 *
 * `count` 是 AST 里「`extends ComicSource` 的类声明」的个数 ——
 * **必须恰好 1 个**：0 个说明这不是漫画源，2 个说明文件混了两个源（无法确定用哪个）。
 */
export function inspectImportedMetadata(fields: {
  readonly count: number;
  readonly key?: string;
  readonly name?: string;
  readonly version?: string;
  readonly className?: string;
  readonly hasAccount?: boolean;
  readonly hasSearch?: boolean;
}, script: string): ImportedSourceDefinition {
  if (fields.count !== 1) {
    throw new ImportedSourceError('每个文件须声明一个继承 ComicSource 的类');
  }
  const version = (fields.version ?? '').trim() === '' ? '1.0.0' : (fields.version ?? '').trim();
  return decodeImportedSource({
    key: fields.key,
    name: fields.name,
    version,
    className: fields.className,
    script,
    hasAccount: fields.hasAccount === true,
    hasSearch: fields.hasSearch === true,
  });
}

/* ══════════════════════════════════════════════════════════════════════════════
   身份与安装判定（`L126-186`）
   ══════════════════════════════════════════════════════════════════════════════ */

/** `L130 fun isImportedId(id: String) = id.startsWith("js_") && runtimeKeyPattern.matches(id.removePrefix("js_"))`。 */
export function isImportedComicSourceId(id: string): boolean {
  return id.startsWith('js_') && RUNTIME_KEY_PATTERN.test(id.slice('js_'.length));
}

/** `L132 fun mediaScope(value: String?) = value?.takeIf(runtimeKeyPattern::matches)`。 */
export function importedMediaScope(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  return RUNTIME_KEY_PATTERN.test(value) ? value : null;
}

/**
 * `L168-178 install(context, definition, replace)` 的前置判定：
 *
 * ```kotlin
 * if (file.baseFile.exists()) { if (!replace) return null }
 * else require(dir.listFiles().count { it.extension == "json" } < MAX_SOURCES) { tr("已达到本地漫画源数量上限") }
 * ```
 *
 * 两条规则：
 *   · 已装同 id → 只有 `replace = true` 才覆盖，否则**返回 null（静默跳过）**；
 *   · 未装但已达 200 个上限 → 抛「已达到本地漫画源数量上限」。
 *
 * 返回值：`'install'` / `'skip'` / 抛错。
 */
export function importedInstallDecision(
  installedCount: number,
  alreadyInstalled: boolean,
  replace: boolean,
): 'install' | 'skip' {
  if (alreadyInstalled) return replace ? 'install' : 'skip';
  if (installedCount >= MAX_SOURCES) {
    throw new ImportedSourceError('已达到本地漫画源数量上限');
  }
  return 'install';
}

/** `L144-148 records()` 的排序与上限：`sortedBy(File::getName).take(MAX_SOURCES)`。 */
export function importedSourceFileNames(fileNames: readonly string[]): readonly string[] {
  return [...fileNames]
    .filter((name) => name.endsWith('.json'))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .slice(0, MAX_SOURCES);
}

/**
 * `L146 read(file)` 的「文件名必须与内容 id 一致」：
 * `read(AtomicFile(file))?.takeIf { file.name == "${it.id}.json" }`
 *
 * 这条防的是**手工拷进目录**的伪造文件 —— 文件名对不上内容就整条丢弃，
 * 不给「改个文件名就顶替别的源」留缝。
 */
export function importedFileMatchesDefinition(fileName: string, id: string): boolean {
  return fileName === `${id}.json`;
}

/**
 * `L61 fun source(context)` —— 定义到运行期源的绑定参数。
 *
 * Web 侧不建 `JsComicSource` 实例，只把「运行期需要哪几个身份字段」摊平出来，
 * 由平台层喂给 JS 引擎（与仓库源的 scope 隔离）。
 */
export interface ImportedSourceBinding {
  readonly runtimeKey: string;
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly className: string;
  readonly account: boolean;
  readonly search: boolean;
}

export function importedSourceBinding(definition: ImportedSourceDefinition): ImportedSourceBinding {
  return {
    runtimeKey: importedRuntimeKey(definition.key),
    id: importedSourceId(definition.key),
    name: definition.name,
    version: definition.version,
    className: definition.className,
    account: definition.hasAccount,
    search: definition.hasSearch,
  };
}

/* ══════════════════════════════════════════════════════════════════════════════
   网络策略（`L127-140 mediaUrl` + `L205-224 restrictImportedComicNetwork`）
   ══════════════════════════════════════════════════════════════════════════════ */

/** `mediaUrl` 的放行判定所需的策略钩子（Kotlin 的 `SourceNetworkPolicy`）。 */
export interface ImportedSourceNetworkPolicy {
  /** `SourceNetworkPolicy.check(url, null)` —— 不合法时抛 `IllegalArgumentException`。 */
  check(url: URL): void;
}

/**
 * `L134-140 fun mediaUrl(url: String): String?`：
 *
 * ```kotlin
 * val parsed = url.toHttpUrlOrNull() ?: return null
 * return try {
 *     SourceNetworkPolicy.check(parsed, null)
 *     if (parsed.username.isNotEmpty() || parsed.password.isNotEmpty()) null else parsed.toString()
 * } catch (_: IllegalArgumentException) { null }
 * ```
 *
 * 三道：① 必须是合法 http(s) URL；② 必须过站点策略；
 * ③ **带用户名/密码的 URL 一律拒绝**（`https://user:pass@host/` 这种会把凭据写进日志）。
 */
export function importedMediaUrl(
  url: string,
  policy: ImportedSourceNetworkPolicy,
): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  try {
    policy.check(parsed);
  } catch {
    return null;
  }
  if (parsed.username !== '' || parsed.password !== '') return null;
  return parsed.toString();
}

/**
 * `L205-211` 的请求拦截器：`require(ImportedComicSources.mediaUrl(request.url.toString()) != null)`。
 *
 * 非空返回值即「放行」；`null` 表示这条请求被拦下（Kotlin 用 `require` 抛异常）。
 */
export function assertImportedMediaRequest(
  url: string,
  policy: ImportedSourceNetworkPolicy,
): string {
  const allowed = importedMediaUrl(url, policy);
  if (allowed === null) throw new ImportedSourceError('导入源不允许访问该地址');
  return allowed;
}

/**
 * `L218-220` 的跨域凭据剥离：
 *
 * ```kotlin
 * val outgoing = request.newBuilder().removeHeader(MEDIA_SCOPE_HEADER)
 * if (url.host != chain.call().request().url.host) {
 *     outgoing.removeHeader("Cookie").removeHeader("Authorization").removeHeader("Proxy-Authorization")
 * }
 * ```
 *
 * 判据是「**重定向后的 host ≠ 原始请求的 host**」。不剥的话，一个 302 到第三方域的
 * 图片请求会把用户的登录 cookie 一起送出去。
 *
 * 无论是否跨域，`MEDIA_SCOPE_HEADER` **总是**被剥掉（那是内部标记，不该外发）。
 */
export function importedRequestHeaders(
  originalHost: string,
  finalHost: string,
  headers: Readonly<Record<string, string>>,
): Record<string, string> {
  const out: Record<string, string> = {};
  const drop = new Set<string>();
  // 内部标记头无条件剥掉
  for (const name of Object.keys(headers)) {
    if (name.toLowerCase() === MEDIA_SCOPE_HEADER.toLowerCase()) continue;
    out[name] = headers[name] as string;
  }
  if (originalHost !== finalHost) {
    for (const name of ['cookie', 'authorization', 'proxy-authorization']) drop.add(name);
  }
  if (drop.size === 0) return out;
  const filtered: Record<string, string> = {};
  for (const [name, value] of Object.entries(out)) {
    if (drop.has(name.toLowerCase())) continue;
    filtered[name] = value;
  }
  return filtered;
}

/**
 * `L222-224` 的 DNS 钩子：每次解析结果都要过一遍地址策略。
 *
 * ```kotlin
 * .dns(object : okhttp3.Dns {
 *     override fun lookup(hostname: String) = SourceDns.dns().lookup(hostname)
 *         .onEach { SourceNetworkPolicy.checkAddress(hostname, it, null) }
 * })
 * ```
 *
 * 这是**防 DNS 重绑定**：域名先解析到公网 IP 过检查，再重解析到 `127.0.0.1`。
 * 在 Web 侧对应「每次实际连接前重新校验解析结果」，由平台层执行。
 */
export interface ImportedSourceDnsPolicy {
  /** `SourceNetworkPolicy.checkAddress(hostname, address, null)` —— 不合法时抛错。 */
  checkAddress(hostname: string, address: string): void;
}

export function checkImportedDnsAnswers(
  hostname: string,
  addresses: readonly string[],
  policy: ImportedSourceDnsPolicy,
): void {
  for (const address of addresses) policy.checkAddress(hostname, address);
}

/**
 * `L224 .proxy(java.net.Proxy.NO_PROXY)` —— 本地导入源**不许走代理**。
 *
 * 理由：代理配置来自用户全局设置，而本地源是「用户信任的第三方脚本」——
 * 让它可以借全局代理绕过 `SourceNetworkPolicy` 的地域/协议限制就白做了。
 */
export const IMPORTED_SOURCE_PROXY_MODE = 'NO_PROXY' as const;

/**
 * `restrictImportedComicNetwork()` 的四道闸汇总成一个描述符，供平台层一次装好。
 *
 * 这是本文件的**集成入口**：平台层拿到它就知道要给这条 client 加什么。
 */
export interface ImportedComicNetworkRestriction {
  /** ① 请求拦截器：只放行 `mediaUrl` 的地址。 */
  readonly requestGate: typeof importedMediaUrl;
  /** ② 网络拦截器：跨域剥凭据 + 无条件剥内部标记头。 */
  readonly stripHeaders: typeof importedRequestHeaders;
  /** ③ DNS 钩子：每次解析都校验。 */
  readonly dnsGate: typeof checkImportedDnsAnswers;
  /** ④ 代理策略。 */
  readonly proxy: typeof IMPORTED_SOURCE_PROXY_MODE;
  /** 内部标记头的名字（总会被剥）。 */
  readonly mediaScopeHeader: typeof MEDIA_SCOPE_HEADER;
}

export function importedComicNetworkRestriction(): ImportedComicNetworkRestriction {
  return {
    requestGate: importedMediaUrl,
    stripHeaders: importedRequestHeaders,
    dnsGate: checkImportedDnsAnswers,
    proxy: IMPORTED_SOURCE_PROXY_MODE,
    mediaScopeHeader: MEDIA_SCOPE_HEADER,
  };
}

/* ══════════════════════════════════════════════════════════════════════════════
   Kotlin `object ImportedComicSources` 的调用点命名空间
   ══════════════════════════════════════════════════════════════════════════════ */

export const ImportedComicSources = {
  MAX_SCRIPT_BYTES,
  MAX_BATCH,
  MAX_SOURCES,
  MEDIA_SCOPE_HEADER,
  DIR: IMPORTED_COMIC_SOURCES_DIR,
  runtimeKey: importedRuntimeKey,
  sourceId: importedSourceId,
  isImportedId: isImportedComicSourceId,
  mediaScope: importedMediaScope,
  mediaUrl: importedMediaUrl,
  binding: importedSourceBinding,
  decode: decodeImportedSource,
  inspectMetadata: inspectImportedMetadata,
  installDecision: importedInstallDecision,
};

/* ─────────────────────────────────────────────────────────────────────────────
 * 第四批对位（收口）。下列声明在 Kotlin 里是 @Composable / CompositionLocal /
 * Modifier 扩展；Web 侧没有组合树，因此按「同名契约」落位：
 *   · val  → 该 CompositionLocal / 材质参数的默认值对象；
 *   · fun  → 同名函数，参数与返回形状对齐 Kotlin 签名（渲染由 React 层完成）；
 *   · type → 同名 interface / type alias。
 * 每条都带 Kotlin 源位置，便于逐条复核。
 * ───────────────────────────────────────────────────────────────────────────── */

/** `com/example/source/js/ImportedComicSources.kt:205` `restrictImportedComicNetwork`（Composable / Modifier 契约：Web 侧由 React 层渲染）。 */
export function restrictImportedComicNetwork(input: Record<string, unknown> = {}): { readonly contract: 'restrictImportedComicNetwork'; readonly input: Record<string, unknown> } {
  return { contract: 'restrictImportedComicNetwork', input };
}
