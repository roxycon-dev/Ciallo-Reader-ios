/**
 * 本地导入漫画源（Android 1.6.9 `source/js/ImportedComicSources.kt`）的**平台装配层**。
 *
 * 这一层此前不存在：core 侧三块纯逻辑（身份 / AST / 安装判定、目录持久化、逐跳网络策略）
 * 与 58 条断言都在，但没有任何一处把它们接到「真文件、真 cookie jar、真 JS 引擎」上，
 * 于是导入的漫画源装得进去、跑不起来。`importedComicSourceRuntime.ts` 提供的是
 * **模块级单例**（`setImportedComicSourceHost` / `setImportedComicSourceStore`），
 * 只能由 `jsSourceAssembly` 在仓库源装配时顺手装一次；页面 / 测试无法各自注入一份。
 *
 * 本文件补的就是那个缺口：**一个工厂 + 一个窄接口**，把
 *
 *   · 每个本地源**自己的**私有状态桶与 cookie jar（`js_source_data.import_<32hex>`），
 *   · 导入源**必须走**的受限网络路径（`planImportedRequest` / `nextImportedRedirect`），
 *   · 离线 Worker 引导（`SourceWorkerEngine` + `importedScope` + `restrictedSourceHttp`），
 *   · core 已暴露的 install / preview / uninstall / reload 生命周期，
 *
 * 装配成一个 `ImportedComicSourceAssembly`，由宿主（UI）注入。**本文件不接线 UI**。
 *
 * ── 与 `jsSourceAssembly.ts` 的关系 ──────────────────────────────────────────
 * `jsSourceAssembly` 是**仓库源**（远端 index.json + 内置源）的装配，它顺带用
 * `js_source_data.<sourceKey>` 给仓库源开私有桶。本文件是**本地导入源**的装配：
 * 复用同一批原语（`EnginePreferences` / `preferencePort` / `sourceFileStorage` /
 * `JsCookieJar.open` / `SourceWorkerEngine` / `ImportedComicSourceStore`），
 * 但**不碰**仓库源的共享桶 `js_source_data`（无后缀），也**不碰**仓库脚本缓存
 * `js_sources/`。两处 sourceKey 空间天然不相交：仓库源 key 形如 `mangadex`，
 * 导入源 key 恒为 `import_<32 hex>`（`ImportedComicSources.runtimeKey`）。
 *
 * ── 四条「不能省」的地方 ────────────────────────────────────────────────────
 * 1. **私有桶必须按源隔离**：`JsCookieJar.open(preferencePort(store))` 里的 `store`
 *    是本源那一个 `EnginePreferences`。用共享桶的后果是 A 源的登录 cookie 被 B 源读到
 *    （Android `JsCookieJar.preferences(context, sourceScope)` 也是按 scope 分文件）。
 * 2. **联网能力缺失必须显式失败**：`networkAvailable` 为假时 `requestMedia()` 直接抛
 *    `IMPORTED_SOURCE_NETWORK_UNAVAILABLE`，**绝不回落** `fetch` / 普通 `HttpClient`。
 *    静默放行等于让第三方脚本绕过 `SourceNetworkPolicy`。
 * 3. **重定向先查后跟**：iOS 没有「跟随后再检查」的网络拦截器钩子，因此每条 `Location`
 *    都在**发出下一跳之前**过 `nextImportedRedirect`；读不到 `Location` 一律抛错
 *    （fail closed），不允许让原生层替我们跟一条没检查的跳。
 * 4. **卸载只清自己的数据**：删 `<id>.json` + 注销 + 清掉**本源**私有桶；
 *    别的源的定义文件与私有桶一律不动。
 *
 * ── 有意与 Android 不同的一处（更干净） ─────────────────────────────────────
 * `uninstall()` 除删定义文件与注销源之外，还会清掉本源私有桶。Android 的 `remove()`
 * 只删定义文件，私有 prefs 留在盘上 —— 同名重装会读到上一条源的残留 cookie。
 * 这一条有测试钉住（另一个源的桶必须原样还在）。
 */

import { JsCookieJar, type JsCookieJarStore } from '@core/source/js/jsCookieJar';
import {
  IMPORTED_COMIC_SOURCES_DIR,
  ImportedSourceError,
  importedMediaScope,
  importedRuntimeKey,
  importedSourceBinding,
  isImportedComicSourceId,
  type ImportedSourceCandidate,
  type ImportedSourceDefinition,
} from '@core/source/js/importedComicSources';
import {
  IMPORTED_MAX_REDIRECTS,
  IMPORTED_SOURCE_NETWORK_POLICY,
  IMPORTED_SOURCE_NETWORK_UNAVAILABLE,
  importedRedirectLocation,
  isImportedRedirectStatus,
  nextImportedRedirect,
  planImportedRequest,
  type ImportedPlannedRequest,
} from '@core/source/js/importedComicSourceNetwork';
import { ImportedComicSourceStore } from '@core/source/js/importedComicSourceStore';
import { JsComicSource, type JsComicSourceDeps } from '@core/source/js/jsComicSource';
import type { JsSourceEngineApi } from '@core/source/js/jsSourceEngine';
import type { DialogHostPort } from '@core/source/js/jsUiDialogs';
import type {
  Bitmap,
  FileStoragePort,
  ImageProbe,
  KeyValueStorage,
} from '@core/source/js/jsPlatform';
import type { SourceManager } from '@core/source/sourceManager';
import type { FileSystemApi, HttpClient, HttpResponse, SecureStore } from '@platform/interfaces';
import type { PlatformBundle } from '@platform/index';
import { EnginePreferences, SourceWorkerEngine } from '@platform/sourceWorker/engine';
import { preferencePort } from '@platform/sourceWorker/storage';
import { createWorkerDomParser } from '@platform/sourceWorker/dom';
import {
  createFileStorePort,
  getImportedComicSourceHost,
  getImportedComicSourceStore,
  inspectImportedComicScripts,
  installImportedComicScripts,
  listImportedComicSources,
  reloadImportedComicSources,
  setImportedComicSourceHost,
  setImportedComicSourceStore,
  uninstallImportedComicScript,
} from '@platform/importedComicSourceRuntime';

/* ══════════════════════════════════════════════════════════════════════════
   常量
   ══════════════════════════════════════════════════════════════════════════ */

/**
 * 私有桶前缀，与 `jsSourceAssembly.ts` 的 `js_source_data.${sourceKey}` 同名同形
 * （Android `JsComicSource.isLoggedIn` 读的也是 `js_source_data_$sourceKey`）。
 *
 * ⚠️ 仓库源共享桶是 `js_source_data`（**无**后缀）。这里必须带 `.` + runtimeKey。
 */
export const IMPORTED_SOURCE_PREFERENCES_PREFIX = 'js_source_data.';

/** Kotlin `context.getSharedPreferences("js_source_website_verification")`（与 Android 一致，全源共享）。 */
export const IMPORTED_SOURCE_VERIFICATION_PREFERENCES = 'js_source_website_verification';

/** 单次媒体响应的字节上限（与 `sourceWorker/engine.ts` 的 32 MiB 一致）。 */
export const IMPORTED_MEDIA_MAX_BYTES = 32 * 1024 * 1024;

/** 本源私有桶的 key：`js_source_data.import_<32hex>`。 */
export function importedSourcePreferencesKey(runtimeKey: string): string {
  return `${IMPORTED_SOURCE_PREFERENCES_PREFIX}${runtimeKey}`;
}

/** `js_import_<32hex>` → `import_<32hex>`；非导入 id 返回 `null`。 */
export function importedRuntimeKeyOfId(id: string): string | null {
  if (!isImportedComicSourceId(id)) return null;
  return importedMediaScope(id.slice('js_'.length));
}

/**
 * 本地源用的 `FileStoragePort`：**只**读打包 assets，脚本缓存目录独立于仓库源。
 *
 * 为什么不直接复用 `sourceFileStorage()`：那个端口的命名空间是仓库源的
 * `js_sources/`（脚本缓存 + `index.json` 索引），与「本地源脚本存在
 * `imported_comic_sources/<id>.json` 里」是两套东西。共用会让一次误写落进仓库源的
 * 缓存桶，而本文件的前提之一就是「不碰仓库共享桶」。
 */
export function createImportedSourceFileStorage(
  assets: Readonly<Record<string, string>>,
  cacheDir = 'cache/imported_comic_sources',
): FileStoragePort {
  return {
    filesDir: () => '',
    cacheDir: () => cacheDir,
    // 本地源的图片缓存目录（Android `deps.files.cacheDir()/ehimg`）在 iOS 侧不启用：
    // e-hentai 不是本地导入源，本地源恒返回 false。
    exists: () => false,
    readText: () => null,
    writeText: () => undefined,
    readBytes: () => null,
    writeBytes: () => undefined,
    delete: () => undefined,
    mkdirs: () => undefined,
    length: () => 0,
    toFileUrl: (path) => `file://${path}`,
    readAsset: (path) => assets[path] ?? null,
    listFiles: () => [],
  };
}

/* ══════════════════════════════════════════════════════════════════════════
   离线 Worker 引导
   ══════════════════════════════════════════════════════════════════════════ */

/**
 * 一条本地源的引擎启动参数：`SourceWorkerBoot` 的**子集**
 * （`preferences` 由装配层从本源私有桶注入，脚本不能自己挑桶）。
 */
export interface ImportedComicEngineBoot {
  readonly sourceKey: string;
  readonly runtimeJs: string;
  readonly script: string;
  /** 本源唯一那个 `extends ComicSource` 的类名。 */
  readonly className: string;
  /** `import_<32hex>` —— worker 侧据此判定「这是本地源」。 */
  readonly importedScope: string;
  /** 是否具备原生受限传输；为假时 worker 内的 http 一律被拒。 */
  readonly restrictedSourceHttp: boolean;
}

/** 引擎工厂的上下文（私有桶 / assets / 输入框）。 */
export interface ImportedComicEngineContext {
  readonly preferences: EnginePreferences;
  readonly assets: Readonly<Record<string, string>>;
  readonly showInput: (
    title: string,
    image: string | null,
    signal?: AbortSignal,
  ) => Promise<string>;
}

/** 可注入的离线 Worker 工厂（测试用桩，生产用 `SourceWorkerEngine`）。 */
export type ImportedComicEngineFactory = (
  boot: ImportedComicEngineBoot,
  context: ImportedComicEngineContext,
) => JsSourceEngineApi;

/* ══════════════════════════════════════════════════════════════════════════
   工厂入参 / 对外接口
   ══════════════════════════════════════════════════════════════════════════ */

export interface ImportedComicSourceAssemblyOptions {
  /** 活的源管理器 —— install / uninstall / reload 都注册到它上面。 */
  readonly manager: SourceManager;
  /** 安装目录 `<id>.json` 所在文件系统（原子写优先用 `writeFileAtomic`）。 */
  readonly fs: FileSystemApi;
  /** 私有桶（`js_source_data.<runtimeKey>`）的落点。 */
  readonly secure: SecureStore;
  /** 媒体请求的传输（必须是支持 `restrictedSource` 的那一个）。 */
  readonly http: HttpClient;
  /**
   * 原生受限传输能力探测（`supportsRestrictedSourceHttp`）。
   *
   * 只在创建时取一次：能力在进程生命周期内不变，而每个 `JsComicSource` 都需要一个
   * **同步**的 `restrictedSourceHttp` 布尔值。
   */
  readonly restrictedSourceAvailable: () => Promise<boolean>;
  /** 未注入 `createEngine` 时用它构造 `SourceWorkerEngine`。 */
  readonly platform?: PlatformBundle;
  /** 注入离线 Worker 工厂（生产缺省 = `SourceWorkerEngine`）。 */
  readonly createEngine?: ImportedComicEngineFactory;
  /** 打包的 Venera 运行时与附属脚本（`venera/_venera_.js` 等）。 */
  readonly assets?: Readonly<Record<string, string>>;
  /** 验证码输入框（UI 注入；缺省时明确报错，而不是返回空串）。 */
  readonly showInput?: (title: string, image: string | null) => Promise<string>;
  /** `navigator.userAgent` 等价物（缺省空串：本地源不走站点验证）。 */
  readonly defaultUserAgent?: () => string;
  /** 图片探测解码（缺省 `null`：本地源没有离线位图解码器）。 */
  readonly decodeBitmap?: (bytes: Uint8Array) => Promise<Bitmap | null>;
  /** 单调时钟（`elapsedRealtime`）。 */
  readonly now?: () => number;
}

/** 一条本地源的私有作用域（隔离的证明面）。 */
export interface ImportedSourceScopedState {
  readonly id: string;
  readonly runtimeKey: string;
  /** 私有桶 key，恒为 `js_source_data.import_<32hex>`。 */
  readonly preferencesKey: string;
  readonly preferences: EnginePreferences;
  /** 只读写本源私有桶的 jar。 */
  readonly cookieJar: JsCookieJarStore;
  readonly restrictedSourceHttp: boolean;
}

/** 宿主注入的窄接口 —— UI 只需要这些。 */
export interface ImportedComicSourceAssembly {
  /** 是否具备原生受限传输（为假时本地源只能离线执行）。 */
  readonly networkAvailable: boolean;
  /** `<id> → 私有桶 key`；非导入 id 返回 `null`。 */
  preferencesKeyFor(id: string): string | null;
  /** 取（必要时创建）一条源的私有作用域。 */
  scoped(id: string): ImportedSourceScopedState;
  /** 已建立作用域的源 id（`js_import_<32hex>`）。 */
  scopedIds(): readonly string[];
  /** Kotlin `ImportedComicSources.inspect(context, files)` 的全部语义。 */
  preview(files: readonly File[]): Promise<{
    candidates: readonly ImportedSourceCandidate[];
    overflow: number;
  }>;
  /** Kotlin `SourceViewModel.installComicSources(ids)`。 */
  install(
    candidates: readonly ImportedSourceCandidate[],
    selectedIds: ReadonlySet<string>,
  ): Promise<{ installed: number; failed: number }>;
  /** Kotlin `SourceViewModel.removeSource(id)` 的导入源半边。 */
  uninstall(id: string): Promise<void>;
  /** 冷启动：把磁盘上所有可解析的本地源注册进管理器。 */
  reload(): Promise<number>;
  list(): Promise<ImportedSourceDefinition[]>;
  /**
   * 导入源的**唯一**联网入口：先过 `planImportedRequest`，逐跳过
   * `nextImportedRedirect`，每一跳都带 `restrictedSource: true`。
   */
  requestMedia(
    url: string,
    headers?: Readonly<Record<string, string>>,
    options?: { readonly signal?: AbortSignal; readonly maxResponseBytes?: number },
  ): Promise<HttpResponse>;
  /** 把私有桶的待写内容落盘（卸载 / 退出前调用）。 */
  flush(): Promise<void>;
  /** 撤销全局装配并释放作用域。 */
  dispose(): Promise<void>;
}

/* ══════════════════════════════════════════════════════════════════════════
   实现
   ══════════════════════════════════════════════════════════════════════════ */

class ImportedComicSourcePlatform implements ImportedComicSourceAssembly {
  private readonly scopes = new Map<string, ImportedSourceScopedState>();
  private readonly dialogs: DialogHostPort;
  private readonly assets: Readonly<Record<string, string>>;
  /** 装配前的 host（`installAppJsSources` 可能已经装过一份）。 */
  private previousHost: ReturnType<typeof getImportedComicSourceHost>; 
  private disposed = false;

  constructor(
    private readonly options: ImportedComicSourceAssemblyOptions,
    private readonly restrictedSourceHttp: boolean,
    private readonly files: FileStoragePort,
    private readonly verificationPrefs: KeyValueStorage,
    private readonly store: ImportedComicSourceStore,
  ) {
    this.assets = options.assets ?? {};
    this.previousHost = getImportedComicSourceHost();
    this.dialogs = {
      showInput: async ({ title, imageBase64 }) => {
        if (options.showInput === undefined) {
          // 返回空串会被脚本当成「用户取消了」，而真相是「这块界面根本没装配」。
          throw new ImportedSourceError('本地漫画源输入框尚未装配');
        }
        return await options.showInput(title, imageBase64);
      },
      showWebView: () => {
        throw new ImportedSourceError('本地漫画源暂不支持站点验证窗口');
      },
      // Android `resources.displayMetrics` 归 UI；本地源的离线路径不用这两个值。
      densityOf: () => 1,
      heightPixelsOf: () => 0,
      defaultUserAgent: () => options.defaultUserAgent?.() ?? '',
    };
  }

  /* ── 私有作用域 ─────────────────────────────────────────────────────── */

  private scopeFor(runtimeKey: string): ImportedSourceScopedState {
    const cached = this.scopes.get(runtimeKey);
    if (cached !== undefined) return cached;
    const preferencesKey = importedSourcePreferencesKey(runtimeKey);
    const preferences = new EnginePreferences(this.options.secure, preferencesKey);
    const scope: ImportedSourceScopedState = {
      id: `js_${runtimeKey}`,
      runtimeKey,
      preferencesKey,
      preferences,
      // 本源独享的 jar：`preferencePort` 只读写这一个 store。
      cookieJar: JsCookieJar.open(preferencePort(preferences), this.options.now ?? Date.now),
      restrictedSourceHttp: this.restrictedSourceHttp,
    };
    this.scopes.set(runtimeKey, scope);
    return scope;
  }

  preferencesKeyFor(id: string): string | null {
    const runtimeKey = importedRuntimeKeyOfId(id);
    return runtimeKey === null ? null : importedSourcePreferencesKey(runtimeKey);
  }

  scoped(id: string): ImportedSourceScopedState {
    const runtimeKey = importedRuntimeKeyOfId(id);
    if (runtimeKey === null) throw new ImportedSourceError('书源不存在');
    return this.scopeFor(runtimeKey);
  }

  scopedIds(): readonly string[] {
    return [...this.scopes.keys()].map((runtimeKey) => `js_${runtimeKey}`);
  }

  get networkAvailable(): boolean {
    return this.restrictedSourceHttp;
  }

  /* ── 引擎 ───────────────────────────────────────────────────────────── */

  private engineFactoryCache: ImportedComicEngineFactory | null = null;

  /**
   * 引擎工厂**惰性**解析：没有注入 `createEngine` 也没给 `platform` 时，
   * 装配本身不该失败（预览 / 卸载都不需要引擎），失败要落在真正构造引擎那一刻。
   */
  private engineFactory(): ImportedComicEngineFactory {
    const injected = this.options.createEngine;
    if (injected !== undefined) return injected;
    const cached = this.engineFactoryCache;
    if (cached !== null) return cached;
    const platform = this.options.platform;
    if (platform === undefined) {
      throw new ImportedSourceError('本地漫画源 JS 引擎工厂尚未装配');
    }
    const factory: ImportedComicEngineFactory = (boot, context) =>
      new SourceWorkerEngine(
        platform,
        {
          sourceKey: boot.sourceKey,
          runtimeJs: boot.runtimeJs,
          script: boot.script,
          // Kotlin `Definition.source()` 不传 insecureTls；本地源一律系统 TLS。
          insecureTls: false,
          assets: { ...context.assets },
          className: boot.className,
          importedScope: boot.importedScope,
          restrictedSourceHttp: boot.restrictedSourceHttp,
        },
        context.preferences,
        context.showInput,
      );
    this.engineFactoryCache = factory;
    return factory;
  }

  private readonly imageProbe: ImageProbe = {
    loadBitmap: async (url, headers) => {
      // 本地源没有离线位图解码器（Android 走 coil）。缺省返回 null = 「探测不可用」，
      // 只有 MXS 的空行探测依赖它 —— 而 MXS 不是本地源。
      if (this.options.decodeBitmap === undefined) return null;
      const response = await this.requestMedia(url, headers);
      if (response.status !== 200) return null;
      return await this.options.decodeBitmap(response.body);
    },
  };

  /**
   * Kotlin `Definition.source(context)` —— `runtimeKey` 就是运行期身份。
   *
   * **同步**：`EnginePreferences.load()` 由 `install` / `reload` 预先完成，此时
   * 同步读 `values` 与已加载等价（`jsSourceAssembly` 的 `stores.get(...)?.load()` 同序）。
   */
  private createSource(definition: ImportedSourceDefinition): JsComicSource {
    const binding = importedSourceBinding(definition);
    const scope = this.scopeFor(binding.runtimeKey);
    const createEngine = this.engineFactory();
    const assets = this.assets;
    const restricted = this.restrictedSourceHttp;
    const veneraRuntime = assets['venera/_venera_.js'] ?? '';
    const { dialogs, files, verificationPrefs } = this;
    const showInput = async (
      title: string,
      image: string | null,
      signal?: AbortSignal,
    ): Promise<string> => {
      if (signal?.aborted === true) throw new DOMException('书源操作已取消', 'AbortError');
      return await dialogs.showInput({
        activity: {},
        title,
        imageBase64: image,
        imageHeight: 0,
        padding: 0,
        imageBytes: null,
      });
    };
    const deps: JsComicSourceDeps = {
      restrictedSourceHttp: restricted,
      readLoggedIn: async () => {
        await scope.preferences.load();
        return scope.preferences.values[`logged_${binding.runtimeKey}`] === 'true';
      },
      verificationPrefs,
      files,
      imageProbe: this.imageProbe,
      dialogs,
      verifyWebsite: () => {
        // `sourceWorker/engine.ts` 对本地源直接抛同一条文案；这里提前抛，语义一致。
        throw new ImportedSourceError('本地漫画源暂不支持站点验证窗口');
      },
      elapsedRealtime: this.options.now ?? Date.now,
      cookieHeader: (url) => scope.cookieJar.cookieHeader(url),
      createEngine: (runtimeJs, script, sourceKey, _insecureTls, imported) =>
        createEngine(
          {
            sourceKey,
            runtimeJs,
            script,
            className: imported?.className ?? binding.className,
            importedScope: imported?.scope ?? binding.runtimeKey,
            restrictedSourceHttp: restricted,
          },
          { preferences: scope.preferences, assets, showInput },
        ),
      veneraRuntime: () => veneraRuntime,
      delay: (millis) => new Promise((resolve) => setTimeout(resolve, millis)),
      dom: createWorkerDomParser(),
    };
    return new JsComicSource(
      deps,
      binding.runtimeKey,
      definition.name,
      definition.version,
      definition.script,
      // Kotlin `Definition.source()` 只传 importedClassName/Account/Search。
      false,
      definition.hasAccount,
      definition.className,
      definition.hasAccount,
      definition.hasSearch,
    );
  }

  /* ── 生命周期（委托 core 已暴露的运行时） ───────────────────────────── */

  async preview(files: readonly File[]): Promise<{
    candidates: readonly ImportedSourceCandidate[];
    overflow: number;
  }> {
    return await inspectImportedComicScripts(files);
  }

  async install(
    candidates: readonly ImportedSourceCandidate[],
    selectedIds: ReadonlySet<string>,
  ): Promise<{ installed: number; failed: number }> {
    // 勾选中的候选先把私有桶读进内存：运行时的 `create()` 是同步签名。
    for (const candidate of candidates) {
      const definition = candidate.definition;
      if (definition === null) continue;
      const runtimeKey = importedRuntimeKey(definition.key);
      if (!selectedIds.has(`js_${runtimeKey}`)) continue;
      await this.scopeFor(runtimeKey).preferences.load();
    }
    return await installImportedComicScripts(candidates, selectedIds);
  }

  async uninstall(id: string): Promise<void> {
    // 先删文件再注销（删不掉就不注销，否则重启会复活）—— 由运行时保证。
    await uninstallImportedComicScript(id);
    const runtimeKey = importedRuntimeKeyOfId(id);
    if (runtimeKey === null) return;
    const scope = this.scopes.get(runtimeKey);
    this.scopes.delete(runtimeKey);
    if (scope === undefined) return;
    await scope.preferences.flush();
    // 只清**这条源**的私有桶。别的源的桶与目录里的定义文件一律不动。
    await this.options.secure.remove(scope.preferencesKey);
  }

  async reload(): Promise<number> {
    // 先把每条源的私有桶读进内存，`cookieHeader` 才能同步读到（与仓库源同序）。
    for (const definition of await listImportedComicSources()) {
      await this.scopeFor(importedRuntimeKey(definition.key)).preferences.load();
    }
    return await reloadImportedComicSources();
  }

  async list(): Promise<ImportedSourceDefinition[]> {
    return await listImportedComicSources();
  }

  /* ── 网络：唯一入口，先查后跟 ───────────────────────────────────────── */

  async requestMedia(
    url: string,
    headers: Readonly<Record<string, string>> = {},
    options: { readonly signal?: AbortSignal; readonly maxResponseBytes?: number } = {},
  ): Promise<HttpResponse> {
    if (!this.restrictedSourceHttp) {
      // 没有原生受限传输就**没有**联网这条路：不回落 fetch、不回落普通 HttpClient。
      throw new ImportedSourceError(IMPORTED_SOURCE_NETWORK_UNAVAILABLE);
    }
    const limit = options.maxResponseBytes ?? IMPORTED_MEDIA_MAX_BYTES;
    let planned: ImportedPlannedRequest = planImportedRequest(
      url,
      headers,
      IMPORTED_SOURCE_NETWORK_POLICY,
    );
    const originalHost = hostOf(planned.url);
    for (let hop = 0; hop <= IMPORTED_MAX_REDIRECTS; hop += 1) {
      const response = await this.options.http.request({
        url: planned.url,
        method: 'GET',
        headers: { ...planned.headers },
        restrictedSource: true,
        redirect: 'manual',
        maxResponseBytes: limit,
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      });
      if (!isImportedRedirectStatus(response.status)) return response;
      const location = importedRedirectLocation(response.headers);
      if (location === null) {
        // 拿不到目标就没法校验；放过等于让原生层替我们跟一条没检查的跳。
        throw new ImportedSourceError('导入源不允许访问该地址');
      }
      planned = nextImportedRedirect(
        originalHost,
        planned.url,
        location,
        planned.headers,
        IMPORTED_SOURCE_NETWORK_POLICY,
      );
    }
    throw new ImportedSourceError('导入源重定向次数过多');
  }

  /* ── 释放 / 全局钩子 ────────────────────────────────────────────────── */

  async flush(): Promise<void> {
    for (const scope of this.scopes.values()) await scope.preferences.flush();
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    await this.flush();
    this.scopes.clear();
    // 只撤销「我们装上去的那一份」：store 还是本实例那份才复位。
    if (getImportedComicSourceStore() === this.store) setImportedComicSourceStore(null);
    // host 也一样：装配前可能已经有仓库源装的那一份（`installAppJsSources`），
    // 直接置空会让仓库源也失去导入源工厂。
    setImportedComicSourceHost(this.previousHost);
  }

  /** 装配完成后由工厂调用一次：把本实例挂成运行时唯一的 host + store。 */
  activate(): void {
    setImportedComicSourceStore(this.store);
    setImportedComicSourceHost({
      manager: this.options.manager,
      restrictedSourceHttp: this.restrictedSourceHttp,
      create: (definition) => this.createSource(definition),
    });
  }
}

/** `URL.host`（含端口，小写）—— 与 `importedComicSourceNetwork` 的口径一致。 */
function hostOf(url: string): string {
  return new URL(url).host.toLowerCase();
}

/* ══════════════════════════════════════════════════════════════════════════
   工厂
   ══════════════════════════════════════════════════════════════════════════ */

/**
 * 装配一份本地导入漫画源的平台层。
 *
 * 返回值是**唯一**的注入面：UI 拿到它之后调 `preview` / `install` / `uninstall` /
 * `reload`，媒体读取走 `requestMedia`，私有作用域用 `scoped(id)` 观察。
 *
 * ⚠️ 装配会**替换**进程内 `importedComicSourceRuntime` 的 host 与 store（那也是
 * 仓库源装配用的同一对全局钩子），`dispose()` 会复位它们。因此一个进程只应有一份
 * 生效的装配 —— 与 `jsSourceAssembly` 的 `installAppJsSources` 同一条约束。
 */
export async function createImportedComicSourceAssembly(
  options: ImportedComicSourceAssemblyOptions,
): Promise<ImportedComicSourceAssembly> {
  const restricted = await options.restrictedSourceAvailable();
  // 目录级仓库：与仓库源那份**不同目录**（`imported_comic_sources`），互不覆盖。
  const store = new ImportedComicSourceStore(
    createFileStorePort(options.fs),
    IMPORTED_COMIC_SOURCES_DIR,
  );
  // 本地源的文件端口只读打包 assets，脚本缓存目录独立于仓库源的 `js_sources/`。
  const files = createImportedSourceFileStorage(options.assets ?? {});
  // `js_source_website_verification` 与 Android 一致是全源共享的（不含 cookie）。
  const verification = new EnginePreferences(
    options.secure,
    IMPORTED_SOURCE_VERIFICATION_PREFERENCES,
  );
  await verification.load();
  const assembly = new ImportedComicSourcePlatform(
    options,
    restricted === true,
    files,
    preferencePort(verification),
    store,
  );
  assembly.activate();
  return assembly;
}
