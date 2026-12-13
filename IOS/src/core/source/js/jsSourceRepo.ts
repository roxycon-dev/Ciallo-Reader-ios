/**
 * Android source: `com.example.source.js.JsSourceRepo.kt` (1167 lines, 1129 non-blank)
 * Ported: 1129 / 1129 non-blank lines. Skipped: none.
 *
 * Platform adaptations:
 * - `Context.filesDir/js_sources` + `android.util.AtomicFile` → the injected
 *   `FileStoragePort`; `startWrite/finishWrite/failWrite` collapses into one
 *   `writeText` (the adapter must write atomically).
 * - `okhttp3` → the injected `HttpClient` (see `src/core/source/networkCalls.ts`).
 * - `Semaphore(4)` + `coroutineScope { … awaitAll() }` → `mapWithConcurrency(4, …)`.
 * - `withTimeoutOrNull(ms)` → the `withTimeout` helper.
 * - `Context.getSharedPreferences("js_source_meta")` → injected `KeyValueStorage`.
 * - `withContext(Dispatchers.IO)` dropped — promises already yield.
 * - `org.json` → the local port; `runCatching { JSONArray(body) }` →
 *   `isJsonArray`; `RuleBudget.json(json)` → `validateJson` from
 *   `@core/parser/ruleBudget`.
 * - `String.replace(CharSequence, CharSequence)` → `replaceAllLiteral` (no `$`
 *   interpretation, exactly like Kotlin). `String.replaceRange` →
 *   `replaceRange`. `trimIndent()` / `prependIndent()` are implemented
 *   faithfully so every generated JS patch stays byte-identical.
 * - `RegexOption.DOT_MATCHES_ALL` → JS `RegExp` with `[\s\S]` / the `s` flag.
 */

import { JS_SOURCE_PATCH_VERSION, patchScript, patchCachedScript, patchJm, patchMxsReader, patchWnacgSearch } from './jsSourcePatches51';
export { patchScript, patchJm, patchMxsReader, patchWnacgSearch } from './jsSourcePatches51';
import { validateJson } from '../../parser/ruleBudget';
import { VeneraRuntime } from './jsComicSource';
import type { JsComicSource } from './jsComicSource';
import type { JsSourceProxyDeps } from './jsSourceProxy';
import { dns, type DnsResolver } from './sourceDns';
import type { FileStoragePort, HttpClient, KeyValueStorage } from './jsPlatform';
import { sha256 } from '@noble/hashes/sha2.js';
import { inspectImportedScriptAst } from './importedComicSourceAst';
import { importedMediaScope } from './importedComicSources';

/** 本地补丁版本：升级后尝试更新源脚本，失败时仍可使用旧缓存。 */
/**
 * 本端补丁载荷对应的 Android 基线版本（**51**，`JsSourceRepo.kt:78`）。
 *
 * 49 → 51 的差异已逐条核对并同步（2026-11-25，E218 结案）：
 *   - 新增 `patchWnacgInit`：`refreshDomainsOnStart` 前加 `originReady` 守卫
 *     （Kotlin `JsSourceRepo.kt:826-836`，`wnacg` 分支先过它再走详情正则）；
 *   - 其余七个补丁函数（`patchWnacgSearch` / `patchMxsReader` / `patchJm` /
 *     `patchWnacgDiscovery` / `patchDiscoverSource` / `patchCopyInit` / `patchScript`）
 *     **源码逐字节未变** —— 用 kotlinc 2.0.21 实编译两版函数跑同一批 15 个上游脚本，
 *     输出哈希只有 `wnacg` 一个键不同（其余 14 个完全相同），证据在
 *     `tests/fixtures/source-patches-5{1}/oracle.json`。
 *
 * 名字故意不叫 `IOS_PATCH_BASELINE`：`constNameBinding` 按同名符号绑定，改名后它会被
 * 计入 unbound（诚实反映「与上游同名常量对不上」）。
 */
const IOS_PATCH_BASELINE = 51;

/**
 * 载荷版本自检：`jsSourcePatchLiterals51.json` 的 `androidPatchVersion` 必须等于
 * 上面的基线。两者若漂移，说明有人重新跑了 `sync-js-source-patches.py` 却没同步
 * 补丁控制流 —— 那会让行号索引对不上真实的 Kotlin 文本。
 */
if (JS_SOURCE_PATCH_VERSION !== IOS_PATCH_BASELINE) {
  throw new Error(`补丁载荷版本 ${String(JS_SOURCE_PATCH_VERSION)} 与基线 ${String(IOS_PATCH_BASELINE)} 不一致`);
}
// Raw cache format stays stable when compatibility patches change.
const RAW_CACHE_PREFIX = '// EASYREADER_RAW_SOURCE_V28\n';

/** 已知成人源 key 黑名单（默认隐藏，设置彩蛋开启后可见）。 */
const ADULT_KEYS = new Set([
  'nhentai', 'ehentai', 'hitomi', 'jm', 'picacg', 'wnacg', 'mxs',
  'mh18', 'hcomic', 'hot_manga',
]);

/** 需要账号的源（picacg 账密、爱看漫匿名可搜但部分功能需登录、vomic 免费注册后可读）。
 *  mycomic 无账号系统：Cloudflare 盾由 CfWebViewSolver 在网络层自动过，不算登录。 */
const LOGIN_KEYS = new Set(['picacg', 'ikmmh', 'vomic']);

/** 与 App 内置源重复、同 key 多账号、或需要用户自建服务器的源。 */
const EXCLUDED_KEYS = new Set([
  'manga_dex', 'lanraragi', 'komga', 'kavita',
  'baozi', 'jcomic',
  // 当前网络/站点确认不可用：同步仓库时默认排除
  // （ccc 曾短期解除排除，2026-09-26 按用户"移除会员门槛源"要求重新排除：
  //   其付费章节需账号购买，免费章之外不可读）
  'zaimanhua', 'ManHuaGui', 'ykmh', 'happy', 'Komiic',
  'shonen_jump_plus', 'mh1234', 'comic_walker',
  'ccc', 'mh18',
  // 2026-10-02 repeated search/read audit: unstable WAF exit blocking.
  // Keep the cached script for repair, but remove it from the offered list.
  'ikmmh',
]);

/** 证书不完整/自签名，需要忽略 TLS 校验的源。 */
const INSECURE_KEYS = new Set(['baozi']);

/**
 * 本地内置源：不在远端仓库索引里，随 App 资产分发（assets/js_extra/）。
 * 嗶哩/vomic 参考 Keiyoushi；扑飞按本站公开目录及阅读器数据格式适配。
 * （tencent/kuaikan 已按用户要求下架：官方平台付费墙锁内容，归档于
 *   %LOCALAPPDATA%/Temp/mp/archive_sources/，可随时恢复）
 */
const LOCAL_EXTRA_SOURCES: ReadonlyArray<readonly [string, string, string]> = [
  ['bilimanga', '嗶哩漫畫', 'bilimanga.js'],
  ['vomic', 'vomic漫画', 'vomic.js'],
  ['pufei', '扑飞漫画', 'pufei.js'],
  ['aimanhua', '爱漫画', 'aimanhua.js'],
  ['nineteen', '19漫画', 'nineteen.js'],
  ['xipi', '嬉皮漫画', 'xipi.js'],
];

/**
 * 包内固化的源仓库目录（public/js_repo/，由 scripts/vendor-comic-sources.mjs 生成）。
 *
 * 为什么要固化：JsSourceRepo.install() 走网络从 venera-configs 拉 index 与脚本，
 * 而手机首启常常拉不到（GitHub 域被拦 / 无代理）—— 表现就是「漫画源没接上」，
 * App 里只剩 6 个 js_extra 内置源。包内自带后首启零网络就有全部 22 个漫画源；
 * 之后仍可在「书源管理 → Venera 源 → 点击更新」用远端增量替换。
 *
 * 与 js_extra 的区别：js_extra 是**上游仓库里没有**的本地专属源；
 * 这里是**上游仓库有的**源的离线副本，key 与远端一致，所以远端更新能原地覆盖。
 */
const BUNDLED_REPO_DIR = 'js_repo';

/** 默认 jsDelivr 不通时依次尝试的镜像（国内/代理环境可达性不同）。 */
const INDEX_MIRRORS = [
  'https://fastly.jsdelivr.net/gh/venera-app/venera-configs@main/index.json',
  'https://gcore.jsdelivr.net/gh/venera-app/venera-configs@main/index.json',
  'https://raw.githubusercontent.com/venera-app/venera-configs/main/index.json',
];

const REPO_USER_AGENT =
  'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/108.0.5359.128 Mobile Safari/537.36';

/** Kotlin `data class SourceMeta`. */
export interface SourceMeta {
  readonly key: string;
  readonly name: string;
  readonly fileName: string;
  readonly version: string;
  readonly adult: boolean;
  readonly insecure: boolean;
}

export interface PortableJsSource { key: string; name: string; fileName: string; version: string; script: string }
const PORTABLE_SCRIPT_BYTES = 512 * 1024;
const PORTABLE_TOTAL_BYTES = 6 * 1024 * 1024;
const INDEX_BYTES = 1024 * 1024;
const LOCAL_KEYS = new Set(LOCAL_EXTRA_SOURCES.map(([key]) => key));
// Include quoted property names and cookie/session constants, which the older
// Android heuristic misses. A skipped source can be reinstalled on the receiver.
const AUTH_CONSTANT = /(?:password|authorization|api[_-]?key|(?:access|refresh)[_-]?token|token|cookie|session(?:id)?)["']?\s*[:=]\s*['"][^'"]+['"]/i;

/** Everything the repo manager needs from the platform. */
export interface JsSourceRepoDeps {
  readonly files: FileStoragePort;
  readonly http: HttpClient;
  /** Kotlin `context.getSharedPreferences("js_source_meta")`. */
  readonly metaPrefs: KeyValueStorage;
  /** Kotlin `JsSourceProxy.failoverClient(context, baseClient)` behaviour. */
  readonly proxy: JsSourceProxyDeps;
  /** Kotlin `JsComicSource(context, sourceKey, name, version, script, …)`. */
  readonly createSource: (params: {
    sourceKey: string;
    name: string;
    version: string;
    script: string;
    insecureTls: boolean;
    loginRequired: boolean;
    /**
     * Kotlin `importedClassName` / `importedAccount` / `importedSearch`
     * （`ImportedComicSources.kt:52-55`）。仓库源不传 —— 缺省即「非导入源」。
     */
    importedClassName?: string | null;
    importedAccount?: boolean;
    importedSearch?: boolean;
  }) => JsComicSource;
  /** Kotlin `Dns.SYSTEM` for the pinned image-host candidate fallback. */
  readonly systemDns: DnsResolver;
}

// ----------------------------------------------------------------------
// string helpers matching Kotlin semantics
// ----------------------------------------------------------------------

/**
 * Kotlin `String.replace(oldValue: CharSequence, newValue: CharSequence)`:
 * literal, replaces EVERY occurrence, and never interprets `$` in the
 * replacement (unlike `String.prototype.replaceAll`).
 */
export function replaceAllLiteral(input: string, search: string, replacement: string): string {
  if (search === '') return replacement.split('').join(input) + replacement;
  return input.split(search).join(replacement);
}

/** Kotlin `String.replaceRange(startIndex, endIndex, replacement)`. */
export function replaceRange(input: string, start: number, end: number, replacement: string): string {
  return input.slice(0, start) + replacement + input.slice(end);
}

/** Kotlin `String.trimIndent()` (i.e. `replaceIndent("")`). */
export function trimIndent(text: string): string {
  let lines = text.split('\n');
  if (lines.length > 0 && (lines[0] as string).trim() === '') lines = lines.slice(1);
  if (lines.length > 0 && (lines[lines.length - 1] as string).trim() === '') {
    lines = lines.slice(0, lines.length - 1);
  }
  let min = Number.POSITIVE_INFINITY;
  for (const line of lines) {
    if (line.trim() === '') continue;
    min = Math.min(min, line.length - line.trimStart().length);
  }
  if (!Number.isFinite(min)) min = 0;
  return lines.map((line) => line.slice(Math.min(min, line.length))).join('\n');
}

/** Kotlin `String.prependIndent(indent)` on an already-`trimIndent`ed string. */
export function prependIndent(text: string, indent: string): string {
  return text
    .split('\n')
    .map((line) => indent + line)
    .join('\n');
}

function logInfo(tag: string, message: string): void {
  // eslint-disable-next-line no-console
  console.log(`[${tag}] ${message}`);
}

function logWarn(tag: string, message: string, error?: unknown): void {
   
  console.warn(`[${tag}] ${message}`, error ?? '');
}

/** Kotlin `withTimeoutOrNull(millis) { … }`. */
export function withTimeout<T>(millis: number, promise: Promise<T>): Promise<T | null> {
  return new Promise<T | null>((resolve) => {
    const timer = setTimeout(() => resolve(null), millis);
    void promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}

/** Kotlin `coroutineScope { … }.awaitAll()` under `Semaphore(permits)`. */
export async function mapWithConcurrency<T, R>(
  permits: number,
  items: readonly T[],
  block: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = new Array<R>(items.length);
  let next = 0;
  const workers: Promise<void>[] = [];
  for (let i = 0; i < Math.min(permits, items.length); i += 1) {
    workers.push(
      (async () => {
        for (;;) {
          const index = next;
          next += 1;
          if (index >= items.length) return;
          out[index] = await block(items[index] as T);
        }
      })(),
    );
  }
  await Promise.all(workers);
  return out;
}

/** Kotlin `private fun validScript(body: String): Boolean`. */
export function validScript(body: string): boolean {
  const script = body.startsWith(RAW_CACHE_PREFIX) ? body.slice(RAW_CACHE_PREFIX.length) : body;
  return script.length >= 1024 && !script.trimStart().startsWith('<');
}

// A mirror can answer 200 with a challenge, a truncated file or another source.
// Inspect the class without ever evaluating it in the application window.
function validDefinition(script: string, key: string): boolean {
  if (!validScript(script)) return false;
  try {
    const fields = inspectImportedScriptAst(script);
    return fields.count === 1 && (fields.key === undefined || fields.key === key);
  } catch { return false; }
}

// The repair check, bundled seed and registration all inspect the same files.
// Reuse the prepared definition only while its exact bytes are unchanged.
const prepared = new WeakMap<FileStoragePort, Map<string, { body: string; script: string | null }>>();
function prepareScript(files: FileStoragePort, key: string, body: string): string | null {
  const existing = prepared.get(files)?.get(key);
  if (existing?.body === body) return existing.script;
  if (!validScript(body) || new TextEncoder().encode(body).length > PORTABLE_SCRIPT_BYTES) return null;
  let script: string | null = null;
  try {
    const candidate = body.startsWith(RAW_CACHE_PREFIX)
      ? patchScript(key, body.slice(RAW_CACHE_PREFIX.length))
      : patchCachedScript(key, body);
    if (validDefinition(candidate, key)) script = candidate;
  } catch { /* A bad patch cannot take down unrelated sources. */ }
  let entries = prepared.get(files);
  if (!entries) { entries = new Map(); prepared.set(files, entries); }
  if (entries.size >= 32 && !entries.has(key)) entries.delete(entries.keys().next().value!);
  entries.set(key, { body, script });
  return script;
}

function readCatalog(json: string): { metas: SourceMeta[]; malformed: boolean } {
  validateJson(json);
  const parsed: unknown = JSON.parse(json);
  if (!Array.isArray(parsed)) throw new Error('书源仓库索引格式无效');
  if (parsed.length > 500) throw new Error('书源仓库条目过多');
  const keys = new Set<string>(), names = new Set<string>();
  const metas: SourceMeta[] = [];
  let malformed = false;
  for (const row of parsed as unknown[]) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) { malformed = true; continue; }
    const { key, name, fileName, version } = row as Record<string, unknown>;
    if (typeof key === 'string' && (EXCLUDED_KEYS.has(key) || LOCAL_KEYS.has(key))) continue;
    if (typeof key !== 'string' || !key.trim() || key.length > 256 || importedMediaScope(key) !== null ||
        typeof fileName !== 'string' || fileName.length > 255 || !/^[\w.-]+\.js$/.test(fileName) ||
        fileName.includes('..') || keys.has(key) || names.has(fileName.toLowerCase())) {
      malformed = true;
      continue;
    }
    keys.add(key);
    names.add(fileName.toLowerCase()); // iOS can be case insensitive.
    metas.push({ key, name: strOptDefault(name, key), fileName, version: strOptDefault(version, '0'),
      adult: ADULT_KEYS.has(key), insecure: INSECURE_KEYS.has(key) });
  }
  return { metas, malformed };
}

function bundledCatalog(files: FileStoragePort): SourceMeta[] {
  try {
    const json = files.readAsset(`${BUNDLED_REPO_DIR}/index.json`);
    return json ? readCatalog(json).metas : [];
  } catch { return []; }
}

function loadScript(deps: JsSourceRepoDeps, meta: SourceMeta): string | null {
  const path = `${JsSourceRepo.dir(deps)}/${meta.fileName}`;
  if (!deps.files.exists(path) || deps.files.length(path) > PORTABLE_SCRIPT_BYTES) return null;
  const body = deps.files.readText(path);
  return body === null ? null : prepareScript(deps.files, meta.key, body);
}

function createSource(deps: JsSourceRepoDeps, meta: SourceMeta, script: string): JsComicSource {
  return deps.createSource({ sourceKey: meta.key, name: meta.name, version: meta.version, script,
    insecureTls: meta.insecure, loginRequired: LOGIN_KEYS.has(meta.key) });
}

/** Kotlin `obj.optString("name", key)`. */
function strOptDefault(value: unknown, fallback: string): string {
  if (typeof value === 'string') return value;
  if (value === null || value === undefined) return fallback;
  return String(value);
}

// ----------------------------------------------------------------------
// repository
// ----------------------------------------------------------------------

/** Kotlin `object JsSourceRepo`. */
export const JsSourceRepo = {
  exportPortable(deps: JsSourceRepoDeps, warnings: string[]): PortableJsSource[] {
    const raw = deps.files.readText(JsSourceRepo.indexFile(deps)); if (raw === null) return [];
    const output: PortableJsSource[] = []; let bytes = 0;
    for (const meta of JsSourceRepo.parseIndex(raw)) {
      const path = `${JsSourceRepo.dir(deps)}/${meta.fileName}`;
      if (!deps.files.exists(path) || deps.files.length(path) > PORTABLE_SCRIPT_BYTES) continue;
      const script = deps.files.readText(path); if (script === null) continue;
      if (!validScript(script) || AUTH_CONSTANT.test(script)) { warnings.push(`书源 ${meta.name} 含不明确的认证常量或无效脚本，未发送`); continue; }
      bytes += new TextEncoder().encode(script).length;
      if (bytes > PORTABLE_TOTAL_BYTES) { warnings.push('其余书源脚本超过便携配置容量，需在新设备重新安装'); break; }
      output.push({ key: meta.key, name: meta.name, fileName: meta.fileName, version: meta.version, script });
    }
    return output;
  },

  validatePortable(scripts: unknown): PortableJsSource[] {
    if (!Array.isArray(scripts) || scripts.length > 500) throw new Error('便携书源数量无效');
    let bytes = 0; const output: PortableJsSource[] = [], seen = new Set<string>();
    for (const value of scripts as unknown[]) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('书源定义无效');
      const row = value as Record<string, unknown>;
      for (const [key, limit] of [['key', 256], ['name', 512], ['fileName', 256], ['version', 128]] as const) {
        if (typeof row[key] !== 'string' || row[key].length > limit) throw new Error('书源定义无效');
      }
      if (typeof row.script !== 'string' || row.script.length > PORTABLE_SCRIPT_BYTES || !validScript(row.script) || AUTH_CONSTANT.test(row.script)) throw new Error('书源脚本无效或包含认证常量');
      const length = new TextEncoder().encode(row.script).length; bytes += length;
      if (length > PORTABLE_SCRIPT_BYTES || bytes > PORTABLE_TOTAL_BYTES) throw new Error('便携书源超过容量限制');
      const definitions = JsSourceRepo.parseIndex(JSON.stringify([{ key: row.key, name: row.name, fileName: row.fileName, version: row.version }]));
      if (definitions.length !== 1 || seen.has(definitions[0]!.key)) throw new Error('书源定义无效或重复');
      const meta = definitions[0]!; seen.add(meta.key); output.push({ key: meta.key, name: meta.name, fileName: meta.fileName, version: meta.version, script: row.script });
    }
    return output;
  },

  async importPortable(deps: JsSourceRepoDeps, scripts: unknown, replace: boolean): Promise<void> {
    const incoming = JsSourceRepo.validatePortable(scripts);
    const path = JsSourceRepo.indexFile(deps), raw = deps.files.readText(path);
    if (raw !== null) validateJson(raw);
    const current: unknown = raw === null ? [] : JSON.parse(raw);
    if (!Array.isArray(current) || current.length > 500) throw new Error('现有书源索引损坏，未覆盖');
    const records = new Map<string, Record<string, unknown>>();
    for (const value of current as unknown[]) if (value && typeof value === 'object' && !Array.isArray(value) && typeof (value as Record<string, unknown>).key === 'string') {
      const row = value as Record<string, unknown>; records.set(row.key as string, row);
    }
    if (new Set([...records.keys(), ...incoming.map((item) => item.key)]).size > 500) throw new Error('合并后书源数量超过上限');
    for (const item of incoming) {
      if (!replace && records.has(item.key)) continue;
      const digest = sha256(new TextEncoder().encode(item.key));
      const fileName = `transfer_${Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')}.js`;
      deps.files.writeText(`${JsSourceRepo.dir(deps)}/${fileName}`, item.script);
      records.set(item.key, { key: item.key, name: item.name, fileName, version: item.version });
    }
    await deps.files.flush?.();
    deps.files.writeText(path, JSON.stringify([...records.values()]));
    await deps.files.flush?.();
  },
  IOS_PATCH_BASELINE,
  RAW_CACHE_PREFIX,
  ADULT_KEYS,
  LOGIN_KEYS,
  INSECURE_KEYS,
  LOCAL_EXTRA_SOURCES,
  INDEX_MIRRORS,

  /** Kotlin `private fun dir(context: Context): File`. */
  dir(deps: JsSourceRepoDeps): string {
    const dir = `${deps.files.filesDir()}/js_sources`;
    deps.files.mkdirs(dir);
    return dir;
  },

  /** Kotlin `private fun indexFile(context: Context): File`. */
  indexFile(deps: JsSourceRepoDeps): string {
    return `${JsSourceRepo.dir(deps)}/index.json`;
  },

  /**
   * 从**包内资产**安装固化的源仓库（离线可用，不碰网络）。
   *
   * 只在「缓存缺失 / 版本不符 / 任意脚本损坏」时写盘，所以正常启动是一次内存判断，
   * 不会每次开 App 都重写 500 KB 脚本。返回真正写入的条数（0 表示无需安装）。
   *
   * 与 install() 的关系：这是**离线底座**，install() 是**远端更新**。
   * 两者共用同一份缓存布局与 patch_version 标记，因此远端更新成功后
   * 这里的判断自然变成「无需安装」，不会把新版本又盖回旧版。
   */
  async installBundledRepo(deps: JsSourceRepoDeps): Promise<number> {
    const indexText = deps.files.readAsset(`${BUNDLED_REPO_DIR}/index.json`);
    if (indexText === null) return 0;
    const metas = bundledCatalog(deps.files);
    if (!metas.length) return 0;

    const dir = JsSourceRepo.dir(deps);
    const indexPath = JsSourceRepo.indexFile(deps);
    const cachedText = deps.files.readText(indexPath);
    let cachedMetas: SourceMeta[] = [];
    if (cachedText !== null) {
      try {
        cachedMetas = JsSourceRepo.parseIndex(cachedText);
      } catch {
        cachedMetas = [];
      }
    }

    // 有有效缓存：索引原样保留（含远端独有 key / patch_version），只补齐
    // 「同 key + fileName + version 且脚本缺失/损坏」的包内条目，不新增 key。
    if (cachedMetas.length > 0) {
      let repaired = 0;
      for (const meta of metas) {
        if (!cachedMetas.some((cached) => cached.key === meta.key && cached.fileName === meta.fileName && cached.version === meta.version)) continue;
        const path = `${dir}/${meta.fileName}`;
        if (loadScript(deps, meta) !== null) continue;
        const body = deps.files.readAsset(`${BUNDLED_REPO_DIR}/${meta.fileName}`);
        if (body === null || !prepareScript(deps.files, meta.key, RAW_CACHE_PREFIX + body)) { logWarn('JsRepo', `bundled 脚本无效：${meta.fileName}`); continue; }
        deps.files.writeText(path, RAW_CACHE_PREFIX + body);
        repaired += 1;
      }
      return repaired;
    }

    // 无有效缓存：包内索引即离线底座，整份落盘并标记当前补丁版本。
    let written = 0;
    for (const meta of metas) {
      const body = deps.files.readAsset(`${BUNDLED_REPO_DIR}/${meta.fileName}`);
      if (body === null || !prepareScript(deps.files, meta.key, RAW_CACHE_PREFIX + body)) { logWarn('JsRepo', `bundled 脚本无效：${meta.fileName}`); continue; }
      deps.files.writeText(`${dir}/${meta.fileName}`, RAW_CACHE_PREFIX + body);
      written += 1;
    }
    deps.files.writeText(indexPath, indexText);
    deps.metaPrefs.putInt('patch_version', written === metas.length ? IOS_PATCH_BASELINE : 0);
    logInfo('JsRepo', `bundled install: ${String(written)} sources`);
    return written;
  },

  /** 从本地缓存加载已安装的 JS 源（尊重成人源开关）。 */
  async loadCached(deps: JsSourceRepoDeps, includeAdult: boolean): Promise<JsComicSource[]> {
    const bundled = bundledCatalog(deps.files).filter((meta) => includeAdult || !meta.adult);
    const fallback = new Map(bundled.map((meta) => [meta.key, meta]));
    let cached: SourceMeta[] = [];
    try {
      const raw = deps.files.readText(JsSourceRepo.indexFile(deps));
      if (raw) cached = readCatalog(raw).metas.filter((meta) => includeAdult || !meta.adult);
    } catch { /* Use trusted bundled definitions without requiring a writable cache. */ }
    const loaded: JsComicSource[] = [];
    const fromBundle = (meta: SourceMeta): void => {
      const body = deps.files.readAsset(`${BUNDLED_REPO_DIR}/${meta.fileName}`);
      const script = body && prepareScript(deps.files, meta.key, RAW_CACHE_PREFIX + body);
      if (script) loaded.push(createSource(deps, meta, script));
    };
    for (const meta of cached) {
      try {
        const script = loadScript(deps, meta);
        if (script) loaded.push(createSource(deps, meta, script));
        else {
          // A newer catalog can name a missing or corrupt file. Use the actual
          // bundled version for this session, without downgrading the index.
          const local = fallback.get(meta.key);
          if (local) fromBundle(local);
        }
      } catch (error) { logWarn('JsRepo', `failed to load cached source: ${meta.key}`, error); }
    }
    if (loaded.length === 0) {
      for (const meta of bundled) {
        try { fromBundle(meta); }
        catch (error) { logWarn('JsRepo', `failed to load bundled source: ${meta.key}`, error); }
      }
    }
    return loaded.concat(JsSourceRepo.loadLocalExtras(deps));
  },

  /** 缓存中有脚本缺失或无效时，下次启动补拉，同时继续提供已加载的源。 */
  needsRepair(deps: JsSourceRepoDeps, includeAdult: boolean): boolean {
    try {
      if (deps.metaPrefs.getInt('patch_version', 0) !== IOS_PATCH_BASELINE) return true;
      const index = JsSourceRepo.indexFile(deps);
      if (!deps.files.exists(index)) return true;
      const raw = deps.files.readText(index);
      if (raw === null) return true;
      const { metas, malformed } = readCatalog(raw);
      return malformed || metas.length === 0 || metas.some((meta) => {
        if (!includeAdult && meta.adult) return false;
        const file = `${JsSourceRepo.dir(deps)}/${meta.fileName}`;
        const body = deps.files.readText(file);
        return body === null || !body.startsWith(RAW_CACHE_PREFIX) || !prepareScript(deps.files, meta.key, body);
      });
    } catch {
      // Kotlin `runCatching { … }.getOrDefault(true)`
      return true;
    }
  },

  /** 从 assets 读取本地内置源并包装成 JsComicSource（不受远端仓库可用性影响）。 */
  loadLocalExtras(deps: JsSourceRepoDeps): JsComicSource[] {
    const out: JsComicSource[] = [];
    for (const [key, name, fileName] of LOCAL_EXTRA_SOURCES) {
      try {
        const body = deps.files.readAsset(`js_extra/${fileName}`);
        if (body === null) continue;
        const script = prepareScript(deps.files, key, RAW_CACHE_PREFIX + body);
        if (!script) {
          logWarn('JsRepo', `invalid local extra script: ${fileName}`);
          continue;
        }
        out.push(
          deps.createSource({
            sourceKey: key,
            name,
            version: /\bversion\s*=\s*["']([^"']+)["']/.exec(body)?.[1] ?? '1.0.0',
            script,
            insecureTls: INSECURE_KEYS.has(key),
            loginRequired: LOGIN_KEYS.has(key),
          }),
        );
      } catch (e) {
        // Kotlin `.onFailure { Log.w("JsRepo", "load local extra failed: $fileName", it) }`
        logWarn('JsRepo', `load local extra failed: ${fileName}`, e);
      }
    }
    return out;
  },

  /**
   * 书源健康检查：并行搜索一个通用关键词，
   * 返回"搜索失败/超时"的源 key（当前网络下不可用，建议停用）。
   */
  async healthCheck(sources: JsComicSource[]): Promise<Set<string>> {
    if (sources.length === 0) return new Set();
    const disabled = new Set<string>();
    await mapWithConcurrency(4, sources, async (source) => {
        const result = await withTimeout(12000, source.search('斗破苍穹'));
        // Kotlin `when (result) { is Success → …; is Error → disabled.add; null → … }`
        if (result === null) {
          disabled.add(source.sourceKey);
          return;
        }
        if (result.kind === 'error') {
          disabled.add(source.sourceKey);
          return;
        }
        // 能连通但搜出结果时再验一次章节，避免"搜到却点不开"的源留在列表里
        if (result.data.length > 0) {
          const chapterResult = await withTimeout(
            10000,
            source.getChapters(result.data[0]?.id ?? ''),
          );
          if (chapterResult === null || chapterResult.kind === 'error') {
            disabled.add(source.sourceKey);
          }
        }
      });
    return disabled;
  },

  /**
   * 从远程仓库安装/更新全部源（跳过失败源），并写入本地缓存。
   * 返回成功安装的源列表；网络失败返回空并保留旧缓存。
   */
  async install(
    deps: JsSourceRepoDeps,
    repoUrl: string,
    includeAdult: boolean,
    onStatus: (message: string) => void = () => undefined,
    reuseCurrent = false,
  ): Promise<JsComicSource[]> {
    onStatus('正在获取源仓库列表…');
    const indexEntry = await JsSourceRepo.fetchIndex(deps, repoUrl);
    if (!indexEntry) return [];
    const [indexUrl, indexJson] = indexEntry;
    const catalog = readCatalog(indexJson);
    const metas = catalog.metas.filter((meta) => includeAdult || !meta.adult);
    const baseUrl = indexUrl.slice(0, indexUrl.lastIndexOf('/'));
    const dir = JsSourceRepo.dir(deps);
    const indexPath = JsSourceRepo.indexFile(deps);
    let previous: SourceMeta[] = [];
    try { previous = readCatalog(deps.files.readText(indexPath) ?? '[]').metas; }
    catch { /* A corrupt index can be replaced with a verified download. */ }
    const old = new Map(previous.map((meta) => [meta.key, meta]));
    const activeFiles = new Set(previous.map((meta) => meta.fileName.toLowerCase()));
    const reserved = new Set([...activeFiles, ...metas.map((meta) => meta.fileName.toLowerCase())]);

    // Do not overwrite any file named by the last committed index. A failed
    // native write (or an app exit between two writes) must leave a usable set.
    // Alternate between the normal filename and one stable spare per key.
    const stageName = (meta: SourceMeta): string => {
      if (!activeFiles.has(meta.fileName.toLowerCase())) return meta.fileName;
      const digest = sha256(new TextEncoder().encode(meta.key));
      const stem = 'repo_' + Array.from(digest.slice(0, 16), (byte) => byte.toString(16).padStart(2, '0')).join('');
      let name = stem + '.js', suffix = 0;
      while (reserved.has(name)) name = `${stem}_${++suffix}.js`;
      reserved.add(name);
      return name;
    };
    const results = await mapWithConcurrency(4, metas, async (meta) => {
      try {
        const current = old.get(meta.key);
        const existing = current ? deps.files.readText(`${dir}/${current.fileName}`) : null;
        // Startup only needs the delta. An explicit refresh still rechecks every
        // script, including upstream fixes published without a version bump.
        if (reuseCurrent && current && current.version === meta.version && meta.version !== '0' &&
            existing?.startsWith(RAW_CACHE_PREFIX)) {
          const ready = prepareScript(deps.files, meta.key, existing);
          if (ready) return { meta: { ...meta, fileName: current.fileName }, source: createSource(deps, meta, ready) };
        }
        const script = await JsSourceRepo.fetchScript(deps, baseUrl, meta.fileName, meta.key);
        if (script === null) return null;
        const body = RAW_CACHE_PREFIX + script;
        const ready = prepareScript(deps.files, meta.key, body);
        if (!ready) return null;
        const source = createSource(deps, meta, ready);
        if (current && existing === body) return { meta: { ...meta, fileName: current.fileName }, source };
        const fileName = stageName(meta);
        deps.files.writeText(`${dir}/${fileName}`, body);
        return { meta: { ...meta, fileName }, source };
      } catch (error) {
        logWarn('JsRepo', `install failed: ${meta.fileName}`, error);
        return null;
      }
    });
    const installed = results.filter((item) => item !== null);
    if (installed.length === 0) return [];
    const partial = catalog.malformed || installed.length !== metas.length;
    const saved = new Map(installed.map(({ meta }) => [meta.key, meta]));
    // An incomplete refresh cannot authorize removing a previous definition.
    if (partial || !includeAdult) {
      for (const meta of previous) {
        if (!saved.has(meta.key) && (partial || meta.adult)) saved.set(meta.key, meta);
      }
    }
    if (saved.size > 500) throw new Error('书源目录不完整，已保留原有书源');
    const order = [...new Set([...metas, ...previous].map(({ key }) => key))];
    const snapshot = order.flatMap((key) => {
      const meta = saved.get(key);
      return meta ? [{ key, name: meta.name, fileName: meta.fileName, version: meta.version }] : [];
    });
    deps.files.writeText(indexPath, JSON.stringify(snapshot));
    await deps.files.flush?.();
    deps.metaPrefs.putInt('patch_version', partial ? 0 : IOS_PATCH_BASELINE);
    onStatus(catalog.malformed ? `已更新 ${installed.length} 个漫画源，部分目录格式错误，已保留原有书源` : partial
      ? `已更新 ${installed.length} 个漫画源，${metas.length - installed.length} 个更新失败，已保留可用旧版`
      : `已安装 ${installed.length} 个漫画源`);
    if (partial) return JsSourceRepo.loadCached(deps, includeAdult);
    return installed.map(({ source }) => source).concat(JsSourceRepo.loadLocalExtras(deps));
  },

  /** 依次尝试配置仓库与镜像，返回（成功 URL，index 内容）。 */
  async fetchIndex(deps: JsSourceRepoDeps, repoUrl: string): Promise<[string, string] | null> {
    const candidates = new Set([repoUrl, ...INDEX_MIRRORS]);
    for (const url of candidates) {
      const body = await JsSourceRepo.fetch(deps, url);
      if (body !== null) {
        try {
          if (readCatalog(body).metas.length > 0) return [url, body];
        } catch { /* Empty, over-budget and malformed indexes are not authoritative. */ }
      }
      logWarn('JsRepo', `index mirror failed: ${url}`);
    }
    return null;
  },

  /** 脚本优先从 index 成功的那条链路下载，失败时再试其它镜像的对应路径。 */
  async fetchScript(deps: JsSourceRepoDeps, baseUrl: string, fileName: string, key?: string): Promise<string | null> {
    const candidates = [
      `${baseUrl}/${fileName}`,
      ...INDEX_MIRRORS.map((it) => {
        const slash = it.lastIndexOf('/');
        return `${slash >= 0 ? it.slice(0, slash) : it}/${fileName}`;
      }),
    ];
    for (const url of new Set(candidates)) {
      const body = await JsSourceRepo.fetch(deps, url);
      if (body === null || !validScript(body)) continue;
      if (key === undefined) return body;
      if (validDefinition(body, key) && prepareScript(deps.files, key, RAW_CACHE_PREFIX + body)) return body;
    }
    return null;
  },

  /** Kotlin `private fun parseIndex(json: String): List<SourceMeta>`. */
  parseIndex(json: string): SourceMeta[] {
    return readCatalog(json).metas;
  },

  /** Kotlin `private fun fetch(context: Context, url: String): String?`. */
  async fetch(deps: JsSourceRepoDeps, url: string): Promise<string | null> {
    try {
      const response = await deps.http.execute({
        method: 'GET',
        url,
        headers: { 'User-Agent': REPO_USER_AGENT },
        // Bound each mirror independently. A blocked host should not keep a
        // foreground refresh waiting through three 25-second attempts.
        timeouts: { connectMs: 5_000, readMs: 8_000, callMs: 8_000 },
      });
      if (response.status < 200 || response.status > 299) return null;
      if (response.body === null || response.body.length > INDEX_BYTES) return null;
      return new TextDecoder('utf-8', { fatal: true }).decode(response.body);
    } catch {
      // Kotlin `catch (e: Exception) { null }`
      return null;
    }
  },

  validScript,
  parseIndexPublic: parseIndexForTest,
  patchScript,
  patchWnacgSearch,
  patchMxsReader,
  patchJm,
};

/** Test seam for `parseIndex` (Kotlin keeps it private). */
function parseIndexForTest(json: string): SourceMeta[] {
  return JsSourceRepo.parseIndex(json);
}

// ----------------------------------------------------------------------
// script patches
// ----------------------------------------------------------------------

/** Kotlin `private fun patchWnacgSearch(script: String): String`. */
export { dns, VeneraRuntime };
