import { JsComicSource } from '@core/source/js/jsComicSource';
import { JsSourceRepo, mapWithConcurrency, type JsSourceRepoDeps, type PortableJsSource } from '@core/source/js/jsSourceRepo';
import { JsCookieJar } from '@core/source/js/jsCookieJar';
import type { HttpClient as SourceHttp } from '@core/source/js/jsPlatform';
import type { DialogHostPort } from '@core/source/js/jsUiDialogs';
import type { SourceManager } from '@core/source/sourceManager';
import { checkSourceUrl } from '@core/source/networkCalls';
import {
  importedSourceBinding,
  type ImportedSourceDefinition,
} from '@core/source/js/importedComicSources';
import {
  reloadImportedComicSources,
  setImportedComicSourceHost,
} from '@platform/importedComicSourceRuntime';
import type { PlatformBundle } from '@platform/index';
import { EnginePreferences, SourceWorkerEngine, decodeImage } from './sourceWorker/engine';
import { preferencePort, sourceFileStorage } from './sourceWorker/storage';
import { createWorkerDomParser } from './sourceWorker/dom';
import { createWorkerImageBackend } from './sourceWorker/bitmap';
import { verifySourceWebsite } from './ios-native/websiteVerification';
import { showSourceInput } from '@ui/sourceDialogs';
import { supportsRestrictedSourceHttp } from './ios-native/capacitorHttpClient';

/**
 * 包内固化的漫画源（`public/js_repo/`，由 `scripts/vendor-comic-sources.mjs` 生成）。
 *
 * 这份清单必须与 `public/js_repo/index.json` 逐条对应 ——
 * `tests/unit/comicSourceRepoBoot.test.ts` 会拿两边对账，漏一个就红。
 * 所以重新 vendor（上游加/删源）时必须同步改这里。
 */
const BUNDLED_REPO_FILES = [
  'copy_manga.js',
  'copy_manga_multi_accounts.js',
  'picacg.js',
  'nhentai.js',
  'wnacg.js',
  'ehentai.js',
  'jm.js',
  'hitomi.js',
  'comick.js',
  'manwaba.js',
  'goda.js',
  'mxs.js',
  'manhuaren.js',
  'hcomic.js',
  'hot_manga.js',
  'mycomic.js',
] as const;

const ASSETS = ['js_safety/acorn.js', 'js_safety/instrument.js', 'venera/_venera_.js',
  'venera/comic_metadata.js', 'venera/discover_bridge.js',
  ...[
    'bilimanga', 'vomic', 'pufei', 'aimanhua', 'nineteen', 'xipi',
  ].map((key) => `js_extra/${key}.js`),
  'js_repo/index.json',
  ...BUNDLED_REPO_FILES.map((name) => `js_repo/${name}`)];

/** 导出给测试对账：包内仓库脚本清单。 */
export const BUNDLED_REPO_ASSET_FILES: readonly string[] = BUNDLED_REPO_FILES;
const REPOSITORY = 'https://raw.githubusercontent.com/venera-app/venera-configs/main/index.json';

export interface AppJsSources {
  refresh(onStatus?: (status: string) => void): Promise<void>;
  exportPortable(warnings: string[]): Promise<PortableJsSource[]>;
  importPortable(scripts: unknown, replace: boolean): Promise<void>;
  /** Kotlin `ImportedComicSources.Definition.source(context)` —— 本地导入源的实例工厂。 */
  createImportedSource(definition: ImportedSourceDefinition): JsComicSource;
  withDefinitionLease<T>(operation: (definitions: JsDefinitionLease) => Promise<T>): Promise<T>;
}
export interface JsDefinitionLease {
  exportPortable(warnings: string[]): Promise<PortableJsSource[]>;
  importPortable(scripts: unknown, replace: boolean): Promise<void>;
}
const services = new WeakMap<SourceManager, AppJsSources>();
export function getAppJsSources(manager: SourceManager): AppJsSources | undefined { return services.get(manager); }

/** Load bundled/cache sources without network; engines start only when a source is used. */
export async function installAppJsSources(manager: SourceManager, platform: PlatformBundle): Promise<AppJsSources> {
  const existing = services.get(manager);
  if (existing) return existing;
  const restrictedSourceHttp = await supportsRestrictedSourceHttp();
  const assets = Object.fromEntries(await Promise.all(ASSETS.map(async (path) => {
    const response = await platform.http.request({ url: `/${path}`, method: 'GET' });
    if (response.status !== 200) throw new Error(`书源资源加载失败：${path}`);
    return [path, new TextDecoder().decode(response.body)] as const;
  })));
  let files = await sourceFileStorage(platform.fs, assets);
  const meta = new EnginePreferences(platform.secure, 'js_source_meta');
  const verification = new EnginePreferences(platform.secure, 'js_source_website_verification');
  await Promise.all([meta.load(), verification.load()]);
  const stores = new Map<string, EnginePreferences>();
  const http: SourceHttp = { async execute(request) {
    checkSourceUrl(request.url);
    if (request.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const response = await platform.http.request({ url: request.url,
      method: request.method as 'GET' | 'POST', headers: request.headers,
      ...(request.body == null ? {} : { body: request.body }), timeoutMs: request.timeouts?.callMs ?? 30_000,
      maxResponseBytes: 32 * 1024 * 1024, ...(request.signal ? { signal: request.signal } : {}) });
    if (request.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const setCookie = Object.entries(response.headers).find(([key]) => key.toLowerCase() === 'set-cookie')?.[1];
    return { status: response.status, finalUrl: response.url, headers: response.headers, body: response.body,
      setCookies: setCookie?.split(/,(?=\s*[^;,=\s]+\s*=)/) ?? [] };
  } };
  const dialogs: DialogHostPort = {
    showInput: ({ title, imageBase64 }) => showSourceInput(title, imageBase64),
    showWebView: () => { throw new Error('站点验证请使用原生验证窗口'); },
    densityOf: () => 1, heightPixelsOf: () => window.innerHeight,
    defaultUserAgent: () => navigator.userAgent,
  };
  let deps: JsSourceRepoDeps = {
    files, http, metaPrefs: preferencePort(meta),
    systemDns: { lookup: async () => [] }, // URLSession performs system DNS and proxy resolution.
    proxy: { http, systemProxy: { resolve: () => null }, monotonicClock: () => performance.now(),
      schedulePoll: (tick, interval) => { const timer = setInterval(tick, interval); return () => clearInterval(timer); },
      log: (level, message) => { if (level === 'w') console.warn('[JsRepo]', message); },
      solveCloudflare: async (url, ua) => (await verifySourceWebsite(url, ua)).verified,
      isChallengeResponse: (status) => status === 403 || status === 503,
      cookieHeader: () => '', isCancelled: () => false, closeResponse() {} },
    createSource(params) {
      // Kotlin `if (userImported) "js_source_data_$sourceKey" else "js_source_data"`:
      // 本地源拿**独立的**私有状态桶，不与仓库源互相覆盖。
      const sourceKey = params.sourceKey;
      let store = stores.get(sourceKey);
      if (!store) {
        store = new EnginePreferences(platform.secure, `js_source_data.${sourceKey}`);
        stores.set(sourceKey, store);
      }
      const sourcePrefs = store;
      const cookies = JsCookieJar.open(preferencePort(sourcePrefs));
      const verify = async (url: string, userAgent: string): Promise<boolean> => {
        checkSourceUrl(url);
        const result = await verifySourceWebsite(url, userAgent);
        for (const cookie of result.cookies) {
          const domain = cookie.domain.replace(/^\./, '');
          cookies.saveSetCookies(`${cookie.secure ? 'https' : 'http'}://${domain}${cookie.path}`, [
            `${cookie.name}=${cookie.value}; Domain=${domain}; Path=${cookie.path}${cookie.secure ? '; Secure' : ''}${cookie.expires ? `; Expires=${new Date(cookie.expires).toUTCString()}` : ''}`,
          ]);
        }
        await sourcePrefs.flush();
        return result.verified;
      };
      return new JsComicSource({ files, dialogs, restrictedSourceHttp, verificationPrefs: preferencePort(verification),
        dom: createWorkerDomParser(), elapsedRealtime: () => performance.now(),
        delay: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        veneraRuntime: () => assets['venera/_venera_.js']!, verifyWebsite: verify,
        async readLoggedIn() {
          await sourcePrefs.load();
          return sourcePrefs.values[`logged_${sourceKey}`] === 'true';
        },
        cookieHeader: (url) => cookies.cookieHeader(url),
        imageProbe: { async loadBitmap(url, headers) {
          const response = await http.execute({ url, headers, method: 'GET' });
          if (response.status !== 200 || response.body === null) return null;
          const backend = createWorkerImageBackend();
          backend.prepare(response.body, await decodeImage(response.body));
          return backend.decode(response.body);
        } },
        createEngine: (runtimeJs, script, engineKey, insecureTls, imported) => new SourceWorkerEngine(platform,
          { sourceKey: engineKey, runtimeJs, script, insecureTls, assets,
            ...(imported ? { className: imported.className, importedScope: imported.scope, restrictedSourceHttp } : {}) }, sourcePrefs, showSourceInput),
      }, params.sourceKey, params.name, params.version, params.script, params.insecureTls, params.loginRequired,
      params.importedClassName ?? null, params.importedAccount ?? false, params.importedSearch ?? true);
    },
  };
  /** Kotlin `ImportedComicSources.Definition.source(context)` —— runtimeKey 即 sourceKey。 */
  const createImportedSource = (definition: ImportedSourceDefinition): JsComicSource => {
    const binding = importedSourceBinding(definition);
    return deps.createSource({
      sourceKey: binding.runtimeKey,
      name: binding.name,
      version: binding.version,
      script: definition.script,
      insecureTls: false,
      loginRequired: binding.account,
      importedClassName: binding.className,
      importedAccount: binding.account,
      importedSearch: binding.search,
    });
  };
  const register = async (sources: JsComicSource[]): Promise<void> => {
    const loaded = await mapWithConcurrency(4, sources, async (source) => {
      try { await stores.get(source.sourceKey)?.load(); return source; }
      catch { console.warn('[sources] 单个书源的私有状态无法读取，已保留其他书源', source.sourceKey); return null; }
    });
    for (const source of loaded) if (source) await manager.registerSource(source);
    await Promise.all([files.flush(), meta.flush(), verification.flush()]);
  };
  /**
   * 包内固化的源仓库：**必须在 loadCached 之前**装进缓存。
   *
   * 顺序踩过一次坑：先 `loadCached` 再 `installBundledRepo` 的话，首启缓存是空的，
   * `loadCached` 只拿到 6 个 js_extra，包内那 16 个虽然写进了磁盘却没被注册 ——
   * 表面「装好了」，实际源列表里没有。
   */
  const neededRepairBeforeSeed = JsSourceRepo.needsRepair(deps, true);
  try {
    const bundled = await JsSourceRepo.installBundledRepo(deps);
    if (bundled > 0) console.warn(`[sources] 已从包内安装 ${String(bundled)} 个漫画源`);
  } catch (error) {
    console.warn('[sources] 包内源安装失败，回退到联网安装', error instanceof Error ? error.message : error);
  }
  await register(await JsSourceRepo.loadCached(deps, true));
  // 本地导入源：先装宿主（安装/卸载/冷启动都靠它拿活的 manager + 工厂），
  // 再在仓库源注册完成之后做一次冷启动重载 —— Android `LibraryViewModel.kt:294`
  // 也是「所有书源装好后」才 `ImportedComicSources.load(application)`。
  setImportedComicSourceHost({ manager, create: createImportedSource, restrictedSourceHttp });
  try {
    await reloadImportedComicSources();
  } catch (error) {
    // 单个本地源损坏不能挡住仓库源（Kotlin `mapNotNull` 同义）。
    console.warn('[sources] 本地漫画源重载失败，已保留其他书源', error instanceof Error ? error.message : error);
  }
  let refreshing: Promise<void> | null = null;
  let sourceWrites: Promise<unknown> = Promise.resolve();
  let reloadDefinitions = false;
  const serial = <T>(operation: () => Promise<T>): Promise<T> => {
    const task = sourceWrites.catch(() => {}).then(async () => {
      if (reloadDefinitions) { files = await sourceFileStorage(platform.fs, assets); deps = { ...deps, files }; reloadDefinitions = false; }
      return operation();
    }); sourceWrites = task.catch(() => {}); return task;
  };
  const service: AppJsSources = { refresh(onStatus) {
    if (refreshing) return refreshing;
    refreshing = serial(async () => {
      const sources = await JsSourceRepo.install(deps, REPOSITORY, true, onStatus);
      const bundledExtraKeys = new Set(JsSourceRepo.LOCAL_EXTRA_SOURCES.map(([key]) => key));
      if (!sources.some((source) => !bundledExtraKeys.has(source.sourceKey)))
        throw new Error('源仓库更新失败，已保留现有书源，请检查网络后重试。');
      // Android `SourceViewModel.kt:refreshJsSources`: after a successful install,
      // unregister repository JS sources that the fresh catalog no longer contains.
      // Local imports (`isUserImported`) and bundled js_extra sources are never
      // removed, and registration happens first so a failed unregister cannot
      // drop the sources that were just refreshed.
      const freshIds = new Set(sources.map((source) => source.id));
      await register(sources);
      const stale = manager.allSources.value.filter((source) =>
        source instanceof JsComicSource && !source.isUserImported &&
        !freshIds.has(source.id) && !bundledExtraKeys.has(source.sourceKey));
      for (const source of stale) await manager.unregisterSource(source.id);
    }).finally(() => { refreshing = null; });
    return refreshing;
  },
  exportPortable: (warnings) => serial(async () => { await files.flush(); return JsSourceRepo.exportPortable(deps, warnings); }),
  importPortable: (scripts, replace) => serial(async () => { await JsSourceRepo.importPortable(deps, scripts, replace); await register(await JsSourceRepo.loadCached(deps, true)); }),
  createImportedSource,
  withDefinitionLease: (operation) => serial(async () => {
    await files.flush();
    // An isolated cache prevents rolled-back definitions from surviving in the
    // live repository's synchronous file mirror. Acquire this lease before the
    // SourceManager lease, matching refresh -> register's lock order.
    const scoped = { ...deps, files: await sourceFileStorage(platform.fs, assets) }; let active = true;
    const check = () => { if (!active) throw new Error('书源定义事务已结束'); };
    try { return await operation({ exportPortable: async (warnings) => { check(); return JsSourceRepo.exportPortable(scoped, warnings); }, importPortable: async (scripts, replace) => { check(); await JsSourceRepo.importPortable(scoped, scripts, replace); } }); }
    finally { active = false; reloadDefinitions = true; }
  }),
  };
  services.set(manager, service);
  // 首启按 Android 的顺序校验远端目录。包内源可用时后台更新。
  if (neededRepairBeforeSeed) {
    const refreshOnBoot = () => service.refresh().catch((error: unknown) => {
      console.warn('[sources] 漫画源仓库更新失败，已保留包内源', error instanceof Error ? error.message : error);
    });
    if (JsSourceRepo.needsRepair(deps, true)) {
      await Promise.race([refreshOnBoot(), new Promise<void>((resolve) => setTimeout(resolve, 25_000))]);
    } else {
      setTimeout(() => { void refreshOnBoot(); }, 0);
    }
  }
  return service;
}
