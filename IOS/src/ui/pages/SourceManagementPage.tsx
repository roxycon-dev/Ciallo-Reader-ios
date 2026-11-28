/**
 * Source management page — REWRITE of Android `ui/source/SourceManagementScreen.kt`
 * (1600 lines total / 1519 non-blank / 1311 code).
 *
 * The previous `SourceManagementPage.tsx` (664 lines) was a *partial* port that
 * hard-coded a 9-entry `INITIAL_SOURCES` table and stubbed every dialog. This rewrite
 * keeps the visual language (which the previous file already matched: header, quick
 * tiles, list card, dashed import row, modal shell) and replaces the data layer with
 * the real `SourceManager` / `SourceCapabilities` plumbing.
 *
 * Full-line map (Kotlin line → this file):
 *   1–143   package + imports → file header. (`HazeState`, `collectAsStateWithLifecycle`,
 *           `rememberLauncherForActivityResult`, `LocalClipboardManager`, `LocalUriHandler`
 *           are the Android-only bits that shape the adaptations below.)
 *  144–260  ① 设计令牌 → `components/source/SourceManagementParts.tsx` + `sources.css`
 *  261–749  ② SourceManagementScreen body:
 *   271–275    the four `collectAsStateWithLifecycle` flows → `useState` + the
 *              `SourceManager` StateFlow subscriptions below.
 *   300–309    the nine local `mutableStateOf` fields (`showSourceOrder`, paste/network/
 *              import-picker dialog flags, `loginSource`, `pasteJsonText`, `networkUrl`,
 *              `showDebugLog`, `debugLogText`) → same.
 *   —          ⚠️ Kotlin 无 `showNodeManagement`、也没有早返回分支：节点管理是另一条目的地
 *              （`MainActivity.kt:2077-2081` 的 `paperComposable("source_nodes")`；本页只拿 `onOpenNodeManagement`，L514 转 `onOpenNodeManager`）；下面的内联分支是无返回栈（`src/App.tsx` 差异 ③）下的刻意渲染差异。
 *   292–294    the `contentVisible` appear animation → the `.source-mgmt--enter` class.
 *   296–300    `loggedIn`, `showLoginDialog`, `loginMessage`, `loginLoading`,
 *              `hazeState` → same minus `hazeState`.
 *   303        `val zlibSource = allSources.firstOrNull { it.id == "zlibrary" } as? ZLibrarySource`
 *              → `firstOrNull(id === 'zlibrary')`.
 *   307–311    the cookie-based login probe (`CookieManager.getCookie(...).contains(
 *              "remix_userid") || … || zlibSource?.credentialStorage?.isLoggedIn()`)
 *              → `isZLibraryLoggedIn()` below, driven by the injected probe.
 *   313–319    `fileLauncher = rememberLauncherForActivityResult(GetContent())` →
 *              a hidden `<input type="file">` (documented adaptation).
 *   321–323    `snackbarHostState` + `BindAppToastHost` → `showToast` (the app-wide
 *              `@ui/toast` host, already wired in `App.tsx`).
 *   325–337    the `LaunchedEffect(importStatus)` toast routing (失败/错误 → snackbar,
 *              otherwise → toast) then `clearImportStatus()` → `reportImportStatus()`,
 *              driven by `importLocalSourceFile` (picker) and a mount-time read.
 *   339–358    the explicit type annotation + the group builder → `buildSourceGroups`.
 *   360–362    `collapsedGroupKeys` / `expandedGroupKeys` ("以组标题为 key，旋转屏幕后保留")
 *              → two `Set<string>` states.
 *   364–365    `exitUntilCollapsedScrollBehavior(rememberTopAppBarState())` +
 *              `statusBarsTop` → a scroll listener feeding `collapsedFraction`.
 *   367–513    the `AnimatedVisibility` → `GlassKitHost` → `Scaffold` → `LazyColumn`
 *              shell: `containerColor = Color.Transparent` (⚠️ M3 would otherwise hide
 *              the global wallpaper), the `snackbarHost`, the `GlassTopBarStrip` +
 *              `SourceCollapsingTopBar`, the `widthIn(max = pageContentMaxWidth)` list,
 *              and the three item groups: `quick_tiles`, `body_${group.title}`,
 *              `import_row`.
 *   451–466    the A-card wiring (login click, `viewModel.refreshJsSources()`,
 *              `SourceLog.dump()` → debug log dialog).
 *   468–502    the per-group wiring: `onToggleEnable` → `enableSource`/`disableSource`,
 *              `onOpenLogin`, `onOpenNodeManager`, `onDelete` → `removeSource`.
 *   504–509    the D import row → `showImportPicker = true`.
 *   515–561    the 书源调试日志 `AcrylicDialog` (copy-all / clear / close) → the modal shell.
 *   563–606    the 导入书源 picker `AcrylicDialog` (local file / paste JSON / network).
 *   608–641    the 粘贴 JSON 书源配置 dialog (200.dp textarea, "确定导入").
 *   643–697    the 网络导入书源 dialog with `SourceImporter.PRESET_SOURCE_URLS`.
 *   699–730    the `LibraryLoginDialog` block (email/password + zlibSource.login).
 *   732–748    the `loginSource?.let { ZLibraryLoginDialog(…) }` block, including the
 *              vomic-only `onRegister` closure.
 *
 * ADAPTATIONS (documented at each site):
 *   - `collectAsStateWithLifecycle` → `SourceManager`'s `StateFlow.subscribe`.
 *   - `rememberLauncherForActivityResult` → hidden `<input type="file">`.
 *   - `LibraryLoginDialog` (`com.example.library.*`) is not part of Module D; the
 *     Z-Library email/password form is inlined verbatim (L699–730) so the copy and
 *     the success/failure toasts match exactly.
 *   - `source.refreshJsSources()` / `importSourceFromUri/JsonString/Url` need the
 *     importer + network layer; they are declared on the injected `SourceManagementIo`
 *     interface. The local-file path additionally has to read the `File` here (the web
 *     layer has no `Uri`), but the text goes straight back into
 *     `io.importSourceFromUri` so parsing / script restrictions stay in one place.
 *   - Android 1.6.9 登录态（L1280-1281 `sourceAuthEpoch`、L1297-1305 每行异步
 *     `isLoggedIn()`、L1341-1351「需登录/已登录」「需验证/已验证」）→ 页面持有
 *     `authEpoch` 镜像 `@core/source/sourceViewModel` 的模块计数器；登录 / 注册 /
 *     验证成功都 +1，`SourceRow` 据此重查真实登录态。行内「登录 / 验证」胶囊的出现
 *     条件与 Kotlin 一致（含 `supportsImportedLogin` 的导入账号源），且 `onOpenLogin`
 *     收任意 `BookSource`（xbookcn 这类内置验证源也走同一个弹窗）。
 *   - Adult-source entries stay hidden: the easter egg lives in Module A
 *     (`SettingsTabScreen.kt` L686–702) and this page never renders them.
 *
 * REVIEW FIXES (source-management closure pass) —— 逐条按 Kotlin 原文修正：
 *   1. 导入方式面板的第二条是 `tr("导入小说书源 JSON 文件")`（Kotlin L576），
 *      不是泛指的「从本地文件导入」；同一面板里上面还有「导入漫画源 JS 文件」。
 *   2. 内联的 Z-Library 登录弹窗（`library/LibraryLoginDialog.kt`）原来用两个裸
 *      `<input placeholder>`，没有 label / 圆角 / 密码可见性：现改用与
 *      `ZLibraryLoginDialog` 同一个 `SourceCredentialFields`（L44），并补上
 *      `enabled = canSubmit`（L37）、`if (message.isNotBlank())` 的**无过滤**消息行
 *      （L45-47，旧实现把「登录中… / 登录成功」两条藏掉了）、以及无条件的
 *      「没有账号？去注册」（L57-69，域名取 `io.zlibraryDomain()`）。
 *   3. 导入状态文案：失败前缀按来源区分（`导入失败: …` / `网络导入失败: …`，
 *      Kotlin `SourceViewModel.kt` L150/L164/L179），半角冒号；网络导入发出前先写
 *      「正在从网络获取书源...」（L176）。见 `sourceManagementRuntime.ts`。
 *   4. 自定义源分组按 Kotlin L371-374 拆成「自定义漫画源 / 自定义小说源」两张卡，
 *      见 `SourceManagementParts.buildSourceGroups`。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { tr } from '@core/i18n';
import { showToast } from '@ui/toast';
import { useAppStore } from '@ui/state/appStore';
import {
  isComicSource,
  type SourceCapabilities,
} from '@core/source/sourceCapabilities';
import type { BookSource } from '@core/source/bookSource';
import { createLoginCredential } from '@core/source/loginCredential';
import { SourceResult } from '@core/source/sourceResult';
import { sourceAuthEpoch } from '@core/source/sourceViewModel';
import {
  PRESET_SOURCE_URLS,
  UPDATE_REPOSITORY,
  type SourceLogLike,
} from '@ui/components/source/sourceCapabilities';
import { SourceInfoDialog } from '@ui/components/source/SourceInfoDialog';
import {
  ZLibraryLoginDialog,
  type LoginCapableSource,
} from '@ui/components/source/ZLibraryLoginDialog';
import { SourceCredentialFields } from '@ui/components/source/SourceCredentialFields';
import { openExternalUrl } from '@ui/lib/openExternalUrl';
import {
  ZLibraryNodeManagementScreen,
  type ZLibraryNodeProbe,
  type ZLibraryNodeStore,
} from '@ui/components/source/ZLibraryNodeManagementScreen';
import {
  SourceCollapsingTopBar,
  SourceGroupCard,
  SourceImportEntryRow,
  SourceQuickTilesRow,
  buildSourceGroups,
} from '@ui/components/source/SourceManagementParts';
import {
  ComicSourceImportSheet,
  type ComicSourceImportPreview,
} from '@ui/components/source/ComicSourceImportSheet';
import {
  SourceOrderEntry,
  SourceOrderSheet,
} from '@ui/components/source/SourceOrderSheet';
import {
  createSourceOrdering,
  type SourceOrdering,
  type SourceSortMode,
} from '@core/source/sourceOrdering';
import type { ImportedSourceCandidate } from '@core/source/js/importedComicSources';
import '../../styles/sources.css';
import '../../styles/favorite.css';

/* ═══════════════════════════════════════════════════════════════════════
 * Injected I/O (Android `SourceViewModel` + `com.example.source.importer.*`
 * + `com.example.library.ZLibraryNodeManager`). Declared, not implemented.
 * ═══════════════════════════════════════════════════════════════════════ */

/** Android `SourceViewModel` — the page's whole I/O surface. */
export interface SourceManagementIo {
  /** Kotlin `viewModel.allSources` (StateFlow<List<BookSource>>). */
  allSources(): Promise<BookSource[]>;
  /** Kotlin `viewModel.activeSource` (StateFlow<BookSource?>). */
  activeSource(): Promise<BookSource | null>;
  /** Kotlin `viewModel.enabledStates` (StateFlow<Map<String, Boolean>>). */
  enabledStates(): Promise<Map<string, boolean>>;
  /** Kotlin `viewModel.isCustomSource(id)`. */
  isCustomSource(id: string): Promise<boolean>;
  enableSource(id: string): Promise<void>;
  disableSource(id: string): Promise<void>;
  removeSource(id: string): Promise<void>;
  /** Kotlin `viewModel.refreshJsSources()`. */
  refreshJsSources(): Promise<void>;
  /** Kotlin `viewModel.importSourceFromUri(uri)`. */
  importSourceFromUri(text: string): Promise<void>;
  /** Kotlin `viewModel.importSourceFromJsonString(json)`. */
  importSourceFromJsonString(json: string): Promise<void>;
  /** Kotlin `viewModel.importSourceFromUrl(url)`. */
  importSourceFromUrl(url: string): Promise<void>;
  /** Kotlin `viewModel.importStatus` (StateFlow<String?>). */
  importStatus(): Promise<string | null>;
  clearImportStatus(): Promise<void>;
  /** Kotlin `CookieManager` probe for the Z-Library login chip. */
  isZLibraryLoggedIn(domain: string): Promise<boolean>;
  /** Kotlin `ZLibraryNodeConfig.domain`. */
  zlibraryDomain(): string;
  /** Kotlin `com.example.source.SourceLog`. */
  sourceLog(): SourceLogLike;
  /** Kotlin `ZLibraryNodeManager` + the zlibrary network helpers. */
  nodeStore(): ZLibraryNodeStore;
  nodeProbe(): ZLibraryNodeProbe;
  /** Kotlin `BookSource as? ZLibrarySource` — the login-capable view of `zlibrary`. */
  zlibraryLoginSource(): LoginCapableSource | null;
  /** Kotlin `BookSource as? JsComicSource` — used by the comic-info dialog + register. */
  jsComicSource(id: string): LoginCapableSource | null;
  /** Kotlin `(src as? JsComicSource)?.register()` — the vomic in-site registration. */
  registerJsComicSource(id: string): Promise<void>;
  /**
   * 书源排序的三个入口（Android `SourceViewModel` L36-44 → `SourceManager`
   * L177-192）。**可选**：`sourceManager.ts` 的 `ordering` StateFlow /
   * `setSortMode` / `saveCustomOrder` 由存储层负责落地；装配层把这三个方法接上
   * 之前，页面用本地 `SourceOrdering` 走同一套 UI（排序只在本次会话生效）。
   * 有它们时页面只做转发，不在自己这里复制排序语义。
   */
  ordering?(): SourceOrdering;
  setSortMode?(mode: SourceSortMode): Promise<void>;
  saveCustomOrder?(ids: readonly string[]): Promise<void>;
}

/**
 * 本地 Venera 漫画源 JS 批量导入的注入契约 —— Android `SourceViewModel` 的
 * `previewComicSources` / `dismissComicImport` / `installComicSources` 三个方法
 * （`SourceViewModel.kt` L55-107）合到这里。
 *
 * 拆成两个**显式**步骤而不是「选完文件就装」：
 *   · `inspect` 只读文件、返回预览 —— 对应 `ImportedComicSources.inspect()`，
 *     永不执行脚本（AST only），并且**不写任何东西**；
 *   · `install` 拿到用户勾选的 id 集合才落盘 —— 对应 `ImportedComicSources.install()`，
 *     已装源按 `replace = candidate.installedVersion != null` 覆盖。
 *
 * `overflow` 是 `files.distinct().size - MAX_BATCH` 的部分：被截断、没检查过的文件数。
 * `install` 的 `failed` 是失败条数（Android 在同一句里还拼了失败源名，这里只有计数，
 * 因为契约不传名字）。
 *
 * 由**父组件**（`App.tsx` / 平台装配层）实现并注入；页面本身不碰文件系统与 JS 引擎。
 * 未注入时「导入漫画源 JS 文件」这一行整个不渲染 —— 点了必然失败的功能不该露出来。
 */
export interface ComicSourceImportIo {
  readonly availabilityNotice?: string | undefined;
  inspect(
    files: readonly File[],
  ): Promise<{ candidates: readonly ImportedSourceCandidate[]; overflow: number }>;
  install(
    candidates: readonly ImportedSourceCandidate[],
    selectedIds: ReadonlySet<string>,
  ): Promise<{ installed: number; failed: number }>;
}

/**
 * The default no-op I/O used when the page is rendered without a wired provider
 * (e.g. `App.tsx` mounts `<SourceManagementPage />` before the source layer is
 * initialised). Every call resolves to an empty result so the page renders its
 * real structure — three group cards, the import row, the dialogs — with empty data
 * instead of crashing. ⚠️ Android always has a live `SourceViewModel` here.
 */
export const NULL_SOURCE_IO: SourceManagementIo = {
  allSources: async () => [],
  activeSource: async () => null,
  enabledStates: async () => new Map<string, boolean>(),
  isCustomSource: async () => false,
  enableSource: async () => {},
  disableSource: async () => {},
  removeSource: async () => {},
  refreshJsSources: async () => {},
  importSourceFromUri: async () => {},
  importSourceFromJsonString: async () => {},
  importSourceFromUrl: async () => {},
  importStatus: async () => null,
  clearImportStatus: async () => {},
  isZLibraryLoggedIn: async () => false,
  zlibraryDomain: () => ZLIBRARY_DEFAULT_DOMAIN,
  sourceLog: () => ({ dump: () => '', clear: () => {} }),
  nodeStore: () => NULL_NODE_STORE,
  nodeProbe: () => NULL_NODE_PROBE,
  zlibraryLoginSource: () => null,
  jsComicSource: () => null,
  registerJsComicSource: async () => {
    throw new Error(tr('注册失败'));
  },
};

/** `ZLibraryNodeManager` stand-in with the Android defaults. */
const NULL_NODE_STORE: ZLibraryNodeStore = {
  DEFAULT_NODE: '1lib.sk',
  VERIFIED_LIVE_NODES: [],
  getScrapedNodes: async () => [],
  saveScrapedNodes: async () => {},
  getCustomNodes: async () => [],
  addCustomNode: async () => false,
  removeCustomNode: async () => {},
  getSelectedNode: async () => '1lib.sk',
  selectNode: async () => {},
  scrapeNodes: async () => [],
};

const NULL_NODE_PROBE: ZLibraryNodeProbe = {
  search: async () => ({ httpStatus: 0, finalPath: '', html: '', books: [] }),
  searchViaWebView: async () => ({ books: [], pageHasZlibMarkers: false, stillChallenged: false }),
};

/** `com.example.library.ZLibraryNodeConfig.domain` default (Android `DEFAULT_NODE` host). */
export const ZLIBRARY_DEFAULT_DOMAIN = 'z.wwkejishe.top';

type ModalKind = 'none' | 'debug' | 'import' | 'paste' | 'network' | 'login' | 'node';

/**
 * Kotlin L511-513 / L687-703 `loginSource: BookSource?`：
 *
 * ```kotlin
 * onOpenLogin = { source -> loginSource = source }
 * …
 * loginSource?.let { src -> ZLibraryLoginDialog(source = src, …) }
 * ```
 *
 * Kotlin 的 `loginSource` 是**任意可登录 `BookSource`**，登录弹窗直接拿它调
 * `src.login(...)`。iOS 的弹窗契约（`LoginCapableSource`）只要 id / name / login /
 * getRegistrationUrl 四个成员，所以这里把 `BookSource` 收窄即可 —— 不再要求它必须是
 * `JsComicSource`：xbookcn 这类**内置**源也走同一个弹窗（它在 Kotlin 里同样成立）。
 */
export function loginCapableFor(source: BookSource): LoginCapableSource {
  return {
    id: source.id,
    name: source.name,
    login: async (credential) =>
      SourceResult.map(await source.login(credential), () => null),
    getRegistrationUrl: () => source.getRegistrationUrl(),
  };
}

export function SourceManagementPage(
  props: { io?: SourceManagementIo; comicSourceImportIo?: ComicSourceImportIo } = {},
) {
  const goBack = useAppStore((s) => s.goBack);
  const io = props.io ?? NULL_SOURCE_IO;
  /**
   * Kotlin 的 `SourceViewModel.previewComicSources` / `installComicSources` 由父层注入。
   * 没注入 = 这台设备没有本地 JS 源平台能力 → 导入面板里**不出现**这一行（见 L566-574）。
   */
  const comicIo = props.comicSourceImportIo ?? null;

  const [allSources, setAllSources] = useState<BookSource[]>([]);
  const [activeSource, setActiveSource] = useState<BookSource | null>(null);
  const [enabledStates, setEnabledStates] = useState<Map<string, boolean>>(new Map());
  const [customIds, setCustomIds] = useState<ReadonlySet<string>>(new Set());

  const [showPasteDialog, setShowPasteDialog] = useState(false);
  const [showNetworkDialog, setShowNetworkDialog] = useState(false);
  const [showImportPicker, setShowImportPicker] = useState(false);
  const [loginSource, setLoginSource] = useState<LoginCapableSource | null>(null);
  const [showNodeManagement, setShowNodeManagement] = useState(false);
  const [pasteJsonText, setPasteJsonText] = useState('');
  const [networkUrl, setNetworkUrl] = useState('');
  const [showDebugLog, setShowDebugLog] = useState(false);
  const [debugLogText, setDebugLogText] = useState('');

  /**
   * L590-597 `comicImport?.let { ComicSourceImportSheet(preview = it, …) }`。
   *
   * `ComicImport(candidates = emptyList(), busy = true, overflow = 0)` 是 Android
   * `previewComicSources` 的第一步状态（SourceViewModel.kt L66）：**面板先以忙态出现**，
   * 再异步填候选。这里同样先置 `{candidates: [], busy: true, overflow: 0}`。
   */
  const [comicImport, setComicImport] = useState<ComicSourceImportPreview | null>(null);
  /** 本地 JS 文件选择器（Android `comicFileLauncher` = `OpenMultipleDocuments()`）。 */
  const comicFileRef = useRef<HTMLInputElement | null>(null);
  /** 忙态期间禁止再次开预览（Kotlin L65 `if (files.isEmpty() || busy) return`）。 */
  const comicBusyRef = useRef(false);

  const [loggedIn, setLoggedIn] = useState(false);
  const [showLoginDialog, setShowLoginDialog] = useState(false);
  const [loginMessage, setLoginMessage] = useState('');
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPass, setLoginPass] = useState('');

  /**
   * Kotlin L1280-1281 `sourceAuthEpoch = mutableIntStateOf(0)`：
   * 登录 / 注册 / 验证成功后 +1，通知所有 `SourceRow` 重新查询 `isLoggedIn()` ——
   * 静态能力位（`capabilities.requiresLogin`）不会随登录改变，只靠它刷新标签
   * 会永远停在「需登录」。
   *
   * 模块级的 `sourceAuthEpoch` 仍是唯一真值（跨页面挂载保留代数），本地 state 只是
   * 它的 React 镜像：自增时两边同步，挂载时从模块值起步。
   */
  const [authEpoch, setAuthEpoch] = useState(sourceAuthEpoch.intValue);
  const bumpAuthEpoch = useCallback((): void => {
    sourceAuthEpoch.intValue += 1;
    setAuthEpoch(sourceAuthEpoch.intValue);
  }, []);

  // L360–362: 折叠 / 「展开其余」状态：以组标题为 key
  const [collapsedGroupKeys, setCollapsedGroupKeys] = useState<ReadonlySet<string>>(new Set());
  const [expandedGroupKeys, setExpandedGroupKeys] = useState<ReadonlySet<string>>(new Set());

  // L364: `exitUntilCollapsedScrollBehavior(rememberTopAppBarState())`
  const [collapsedFraction, setCollapsedFraction] = useState(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [infoSource, setInfoSource] = useState<BookSource | null>(null);

  const modal: ModalKind = showDebugLog
    ? 'debug'
    : showImportPicker
      ? 'import'
      : showPasteDialog
        ? 'paste'
        : showNetworkDialog
          ? 'network'
          : showLoginDialog
            ? 'login'
            : showNodeManagement
              ? 'node'
              : 'none';

  /**
   * 卸载标记：导入是**异步**链（读文件 → 运行期导入 → 消费状态 → 重载列表），用户可能在
   * 中途返回上一页。Android 侧这些写操作都活在 `viewModelScope` 里、界面只是不再观察；
   * 这里对应「卸载后不再弹提示、不再 setState」。
   */
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadAll = useCallback(async (): Promise<void> => {
    const [sources, active, states] = await Promise.all([
      io.allSources(),
      io.activeSource(),
      io.enabledStates(),
    ]);
    if (!mountedRef.current) return;
    setAllSources(sources);
    setActiveSource(active);
    setEnabledStates(states);
    const customFlags = await Promise.all(sources.map((s) => io.isCustomSource(s.id)));
    if (!mountedRef.current) return;
    setCustomIds(new Set(sources.filter((_, i) => customFlags[i] === true).map((s) => s.id)));
  }, [io]);

  /**
   * L475-477 / L526-531：书源排序入口与面板。
   *
   * `ordering` 的权威来源是 `SourceManager.ordering`（经可选的 `io.ordering()`）；
   * 装配层还没接上这三个方法时回落到本地副本 —— 面板行为（模式切换 / 草稿排序 /
   * 保存顺序）完全一致，只是不落盘。`allSources` 已由 manager 按当前模式排好
   * （Kotlin `SourceManager.kt` L202 `_ordering.value.applyTo(...)`），页面不重复排序。
   */
  const [localOrdering, setLocalOrdering] = useState<SourceOrdering>(
    () => io.ordering?.() ?? createSourceOrdering(),
  );
  const [showSourceOrder, setShowSourceOrder] = useState(false);
  /**
   * 显示值永远取本地镜像：模式切换要在点击当帧见效，而 `manager.ordering` 是
   * StateFlow 快照（没有订阅就看不到下一次 emission）。
   *
   * 注入契约换人时（`io` 身份变化）在**渲染期**重新对齐一次，与
   * `ComicSourceImportSheet` 的 `remember(candidates)` 同一模式 —— 放在 effect 里
   * 会多一帧旧模式，且触发 `set-state-in-effect`。
   */
  const [orderingIo, setOrderingIo] = useState(io);
  if (orderingIo !== io) {
    setOrderingIo(io);
    setLocalOrdering(io.ordering?.() ?? createSourceOrdering());
  }
  const ordering = localOrdering;

  const changeSortMode = useCallback(
    (mode: SourceSortMode): void => {
      setLocalOrdering((prev) => ({ ...prev, mode }));
      if (io.setSortMode !== undefined) void io.setSortMode(mode).then(loadAll);
    },
    [io, loadAll],
  );

  const saveCustomOrder = useCallback(
    (ids: readonly string[]): void => {
      // Kotlin L181-183 `ids.distinct().filter(sourcesMap::containsKey)`。
      const known = new Set(allSources.map((source) => source.id));
      const ordered = [...new Set(ids)].filter((id) => known.has(id));
      // Kotlin `saveCustomOrder` 只改 customIds，不动 mode（mode 由 setSortMode 负责）。
      setLocalOrdering((prev) => ({ ...prev, customIds: ordered }));
      if (io.saveCustomOrder !== undefined) void io.saveCustomOrder(ordered).then(loadAll);
      // 不在这里关面板：面板自己 `closing = true` → 播完退场 → onDismiss（L166-168）。
    },
    [allSources, io, loadAll],
  );

  // L325–337: the import-status routing. Declared *before* the effect that calls it
  // so the closure captures a live binding (Android's `LaunchedEffect` has no such
  // ordering requirement, but React hook references must be initialised first).
  //
  // Kotlin L342-353：
  //   `失败 / 错误` → `snackbarHostState.showSnackbar`（错误卡），其余 → 中性 Toast；
  //   随后 `viewModel.clearImportStatus()` —— 状态**只消费一次**，否则下一次重组还会弹。
  // 重载列表放在消费之后：Android 侧是 `allSources` StateFlow 自己 emit，这里没有订阅，
  // 所以必须显式 `loadAll()`，新导入的条目才会出现在分组里。
  const reportImportStatus = useCallback(
    async (status: string | null): Promise<void> => {
      if (status === null) return;
      const failure = status.includes('失败') || status.includes('错误');
      // 卸载后只消费、不弹提示也不再 setState（Android 的宿主已离开组合）。
      if (mountedRef.current) showToast(status, failure ? { kind: 'error' } : undefined);
      await io.clearImportStatus();
      if (mountedRef.current) await loadAll();
    },
    [io, loadAll],
  );

  /**
   * 导入动作结束后的统一收尾（Kotlin L342-353 的 `LaunchedEffect(importStatus)`）。
   *
   * 顺序与 Android 一致：先读运行期状态 → 弹提示（失败/错误走错误卡）→ 清掉状态 →
   * 重载列表。三条导入路径（本地文件 / 粘贴 / 网络）都走这里，页面不各自复制一套。
   *
   * `error` 是动作本身抛出的异常（读文件失败、运行期未装配 / 注册抛错）。运行期正常时
   * 它会自己写 `_importStatus`（`导入失败: …` 或成功文案），那种情况以状态为准；只有
   * 状态为空才用异常文案兜底 —— 绝不静默吞掉失败。
   */
  const finishImport = useCallback(
    async (error: unknown = null): Promise<void> => {
      // 成功 / 运行期自报的失败都由 `_importStatus` 承载（成功文案、部分跳过、`导入失败: …`）。
      const status = await io.importStatus();
      if (status !== null) {
        await reportImportStatus(status);
        return;
      }
      if (error !== null) {
        if (mountedRef.current) {
          showToast(
            error instanceof Error && error.message !== ''
              ? error.message
              : tr('导入失败: 无法读取所选文件'),
            { kind: 'error' },
          );
        }
        await io.clearImportStatus();
        return;
      }
      // 运行期既没失败也没写状态（例如未装配的 I/O）：仍然刷新，条目可能已经变了。
      if (mountedRef.current) await loadAll();
    },
    [io, loadAll, reportImportStatus],
  );

  /**
   * 「从本地文件导入」的单文件链路（Kotlin L327-333 + L342-353）。
   *
   * Android：`GetContent` → `viewModel.importSourceFromUri(uri)`（自己读文件、自己写
   * `_importStatus`）→ `LaunchedEffect(importStatus)` 弹提示 + `clearImportStatus()`，
   * 列表由 `allSources` StateFlow 自行刷新。
   *
   * iOS 的 web 层只拿得到 `File`，`file.text()` 这一步必须在页面里完成；之后的解析、
   * 去重、脚本限制仍全部交给**同一条**运行期路径（`io.importSourceFromUri` →
   * `importBatchFromJsonString`），页面不复制任何导入语义。
   */
  const importLocalSourceFile = useCallback(
    async (file: File): Promise<void> => {
      let failure: unknown = null;
      try {
        const text = await file.text();
        await io.importSourceFromUri(text);
      } catch (error: unknown) {
        failure = error;
      }
      await finishImport(failure);
    },
    [io, finishImport],
  );

  // L271–275: the four `collectAsStateWithLifecycle` flows. The `setTimeout` keeps
  // the state writes out of the effect body itself (they are already async in Kotlin
  // via the `viewModelScope` + `StateFlow` emission).
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadAll();
    }, 0);
    return () => {
      window.clearTimeout(timer);
    };
  }, [loadAll]);

  // Kotlin L342-353 `LaunchedEffect(importStatus)`：首次读取发生在挂载时（上一次会话残留
  // 的状态也要弹出来）。页面**自己发起**的导入则在动作结束后显式取用，见 `finishImport`。
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const status = await io.importStatus();
      if (cancelled) return;
      await reportImportStatus(status);
    })();
    return () => {
      cancelled = true;
    };
  }, [io, reportImportStatus]);

  /**
   * L317 `val zlibSource = allSources.firstOrNull { it.id == "zlibrary" } as? ZLibrarySource`。
   * 提到登录态探针之前声明：Kotlin 那个 `LaunchedEffect(Unit, zlibSource)` 以**源实例**为 key。
   */
  const zlibSource = allSources.find((it) => it.id === 'zlibrary') ?? null;
  const hasZLibrary = zlibSource !== null;

  /**
   * L321-325 登录状态检测：
   *
   * ```kotlin
   * LaunchedEffect(Unit, zlibSource) {
   *     val cookies = CookieManager.getInstance().getCookie("https://${ZLibraryNodeConfig.domain}/") ?: ""
   *     loggedIn = cookies.contains("remix_userid") || cookies.contains("remix_userkey") ||
   *         zlibSource?.credentialStorage?.isLoggedIn() == true
   * }
   * ```
   *
   * key 里带 `zlibSource` 不是装饰：`allSources` 是**异步**加载的（页面可能先挂载、
   * 源随后才注册进来 —— 见 `NULL_SOURCE_IO` 的说明），源实例到达 / 被替换时必须重新探一次，
   * 否则「已登录」会一直停在挂载那一刻（多半是「未登录」）。
   */
  useEffect(() => {
    let cancelled = false;
    void io
      .isZLibraryLoggedIn(io.zlibraryDomain())
      .then((ok) => {
        if (!cancelled) setLoggedIn(ok);
      })
      .catch(() => {
        if (!cancelled) setLoggedIn(false);
      });
    return () => {
      cancelled = true;
    };
  }, [io, zlibSource]);

  // 折叠进度：给顶栏用（Kotlin `scrollBehavior.state.collapsedFraction`）
  const onScroll = useCallback((): void => {
    const el = scrollRef.current;
    if (el === null) return;
    // LargeTopAppBar 展开态高度 152 − 顶栏高度 48 = 104dp 的滚动距离
    const span = Math.max(1, 152 - 48);
    setCollapsedFraction(Math.max(0, Math.min(1, el.scrollTop / span)));
  }, []);

  // L339–358
  const customSources = useMemo(
    () => allSources.filter((s) => customIds.has(s.id)),
    [allSources, customIds],
  );
  const groups = useMemo(
    () => buildSourceGroups(allSources, customSources),
    [allSources, customSources],
  );

  const onToggleEnable = useCallback(
    (source: BookSource, enabled: boolean): void => {
      void (enabled ? io.enableSource(source.id) : io.disableSource(source.id)).then(loadAll);
    },
    [io, loadAll],
  );

  const onDelete = useCallback(
    (source: BookSource): void => {
      void io.removeSource(source.id).then(loadAll).catch((error: unknown) => {
        showToast(error instanceof Error ? error.message : tr('删除漫画源失败'));
      });
    },
    [io, loadAll],
  );

  /* ── 本地 Venera 漫画源 JS 批量导入（Android 1.6.9, SourceManagementScreen.kt L566-597） ── */

  /**
   * L593 `existing = allSources.associateBy { it.id }`。
   *
   * 面板只用到两个信息：**键集合**（默认勾选要排除已占用的 id）与
   * `existing[id] as? JsComicSource` 的 **version**（详情行 `替换现有版本` 的兜底）。
   * 所以这里把 `BookSource` 收窄成 `id → version | null` —— 非 JS 源没有 `version`。
   */
  const existingComicVersions = useMemo(() => {
    const map = new Map<string, string | null>();
    for (const source of allSources) {
      const version = (source as { version?: unknown }).version;
      map.set(source.id, typeof version === 'string' ? version : null);
    }
    return map;
  }, [allSources]);

  /** L334-336 `comicFileLauncher = rememberLauncherForActivityResult(OpenMultipleDocuments())`。 */
  const openComicFilePicker = useCallback((): void => {
    if (comicIo === null) return;
    if (comicBusyRef.current) return; // Kotlin L65 `if (files.isEmpty() || busy) return`
    comicFileRef.current?.click();
  }, [comicIo]);

  /**
   * L64-76 `previewComicSources(files)`：
   *
   * ```kotlin
   * if (files.isEmpty() || _comicImport.value?.busy == true) return
   * _comicImport.value = ComicImport()                 // busy = true, candidates = empty
   * val candidates = ImportedComicSources.inspect(...)
   * _comicImport.value = ComicImport(candidates, busy = false, overflow = …)
   * ```
   *
   * 面板先以**忙态**出现（`正在识别 JS 文件…`），识别完成后原地换成候选列表。
   */
  const previewComicSources = useCallback(
    (files: readonly File[]): void => {
      if (comicIo === null || files.length === 0 || comicBusyRef.current) return;
      comicBusyRef.current = true;
      setComicImport({ candidates: [], busy: true, overflow: 0 });
      void comicIo
        .inspect(files)
        .then((result) => {
          comicBusyRef.current = false;
          setComicImport({ candidates: result.candidates, busy: false, overflow: result.overflow });
        })
        .catch((error: unknown) => {
          comicBusyRef.current = false;
          setComicImport(null);
          // Android 的识别失败只会以 `importStatus` 的 `失败/错误` 文案落地（L342-353）。
          showToast(
            error instanceof Error && error.message !== ''
              ? error.message
              : tr('漫画源导入失败'),
            { kind: 'error' },
          );
        });
    },
    [comicIo],
  );

  /** L78-80 `dismissComicImport()`：忙态不许关（`if (busy == false) _comicImport.value = null`）。 */
  const dismissComicImport = useCallback((): void => {
    if (comicBusyRef.current) return;
    setComicImport(null);
  }, []);

  /**
   * L82-107 `installComicSources(ids)`：
   *
   * ```
   * busy = true → 逐个 install → _comicImport.value = null → _importStatus.value = 汇总文案
   * ```
   *
   * 汇总文案三条分支（L101-105）：全成功 / 全失败 / 部分失败。Kotlin 在失败分支后面还拼了
   * 失败源名（`failures.joinToString("、")`），注入契约只回失败**条数**，故不带名字。
   */
  const installComicSources = useCallback(
    (selected: ReadonlySet<string>): void => {
      const preview = comicImport;
      if (comicIo === null || preview === null || preview.busy || selected.size === 0) return;
      comicBusyRef.current = true;
      setComicImport({ ...preview, busy: true });
      void comicIo
        .install(preview.candidates, selected)
        .then((result) => {
          comicBusyRef.current = false;
          setComicImport(null);
          const status =
            result.failed === 0
              ? tr('已导入 %d 个漫画源').replace('%d', String(result.installed))
              : result.installed === 0
                ? tr('漫画源导入失败')
                : tr('已导入 %d 个漫画源，%d 个失败')
                    .replace('%d', String(result.installed))
                    .replace('%d', String(result.failed));
          showToast(status, {
            kind: result.failed === 0 ? 'toast' : 'error',
          });
          return loadAll();
        })
        .catch((error: unknown) => {
          comicBusyRef.current = false;
          setComicImport(null);
          showToast(
            error instanceof Error && error.message !== ''
              ? error.message
              : tr('漫画源导入失败'),
            { kind: 'error' },
          );
        });
    },
    [comicImport, comicIo, loadAll],
  );

  // L699–730: the inline Z-Library email/password login (`library/LibraryLoginDialog.kt`)
  const submitLibraryLogin = useCallback((): void => {
    setLoginLoading(true);
    // Kotlin L660 `loginMessage = tr("登录中…")` —— 过词表，不是裸字面量。
    setLoginMessage(tr('登录中…'));
    const src = io.zlibraryLoginSource();
    if (src === null) {
      setLoginLoading(false);
      setLoginMessage(tr('Z-Library 源不可用'));
      return;
    }
    // L713: `LoginCredential(username = email, password = pass)` — the Kotlin data
    // class defaults (`cookie = null`, `extraData = emptyMap()`) come from the factory.
    const credential = createLoginCredential({ username: loginEmail, password: loginPass });
    void src
      .login(credential)
      .then((result) => {
        setLoginLoading(false);
        if (result.kind === 'success') {
          // Kotlin L671 `loginMessage = tr("登录成功")`
          setLoginMessage(tr('登录成功'));
          setLoggedIn(true);
          // Kotlin L673 `sourceAuthEpoch.intValue++`
          bumpAuthEpoch();
          setShowLoginDialog(false);
        } else {
          setLoginMessage(result.exception.message || tr('登录失败，请检查账号密码'));
        }
      })
      .catch((e: unknown) => {
        setLoginLoading(false);
        setLoginMessage(e instanceof Error && e.message !== '' ? e.message : tr('登录失败，请检查账号密码'));
      });
  }, [io, loginEmail, loginPass, bumpAuthEpoch]);

  /**
   * Kotlin `LibraryLoginDialog.kt` L37 `canSubmit = !loading && email.isNotBlank() && password.isNotBlank()`
   * —— 主按钮的 `enabled` 就是它，不是「只在提交中禁用」。
   */
  const libraryLoginCanSubmit =
    !loginLoading && loginEmail.trim() !== '' && loginPass.trim() !== '';

  /**
   * `LibraryLoginDialog.kt` L57-69「没有账号？去注册」：
   *
   * ```kotlin
   * val url = "https://${ZLibraryNodeConfig.domain}/registration"
   * runCatching { startActivity(Intent(ACTION_VIEW, Uri.parse(url))) }
   *     .onFailure { AppToast.makeText(context, tr("无法打开注册页面"), …) }
   * ```
   *
   * 域名取注入的 `io.zlibraryDomain()`（= `ZLibraryNodeConfig.domain`，即「节点管理」
   * 里选中的那个节点），**不是**硬编码的默认域 —— 换节点后注册页要跟着换。
   * `openExternalUrl` 只会 reject，不会同步抛，所以 `.then(noop, toast)`。
   */
  const openLibraryRegistration = useCallback((): void => {
    const url = `https://${io.zlibraryDomain()}/registration`;
    void openExternalUrl(url).then(
      () => {},
      () => showToast(tr('无法打开注册页面'), { kind: 'error' }),
    );
  }, [io]);

  if (showNodeManagement) {
    // Kotlin 没有这个状态：节点管理是 MainActivity.kt:2077-2081 的 source_nodes 纸页目的地；iOS 无返回栈，故内联
    return (
      <ZLibraryNodeManagementScreen
        onBack={() => setShowNodeManagement(false)}
        store={io.nodeStore()}
        probe={io.nodeProbe()}
      />
    );
  }

  return (
    <div className="source-mgmt source-mgmt--enter" role="region" aria-label={tr('书源')}>
      {/* L419–434: GlassTopBarStrip + SourceCollapsingTopBar */}
      <SourceCollapsingTopBar
        collapsedFraction={collapsedFraction}
        onBack={() => goBack()}
      />

      <div className="source-mgmt-scroll" ref={scrollRef} onScroll={onScroll}>
        {/* ── A 快捷入口卡 ── */}
        <SourceQuickTilesRow
          hasZLibrary={hasZLibrary}
          loggedIn={loggedIn}
          onLoginClick={() => {
            setLoginMessage('');
            setShowLoginDialog(true);
          }}
          onRefreshVenera={() => {
            void io.refreshJsSources().then(() => {
              return loadAll();
            }).catch((error: unknown) => {
              showToast(error instanceof Error ? error.message : '书源更新失败，请重试');
            });
          }}
          onOpenDebugLog={() => {
            setDebugLogText(io.sourceLog().dump());
            setShowDebugLog(true);
          }}
        />

        {/* ── L475-477 书源排序入口（快捷入口卡之后、分组之前） ── */}
        <SourceOrderEntry mode={ordering.mode} onClick={() => setShowSourceOrder(true)} />

        {/* ── B / C（+ 自定义）分组 ── */}
        {groups.map((group) => (
          <SourceGroupCard
            key={group.title}
            group={group}
            expanded={!collapsedGroupKeys.has(group.title)}
            showAll={expandedGroupKeys.has(group.title)}
            onToggleExpand={() => {
              setCollapsedGroupKeys((prev) =>
                prev.has(group.title) ? without(prev, group.title) : with_(prev, group.title),
              );
            }}
            onToggleShowAll={() => {
              setExpandedGroupKeys((prev) =>
                prev.has(group.title) ? without(prev, group.title) : with_(prev, group.title),
              );
            }}
            activeSourceId={activeSource?.id ?? null}
            enabledStates={enabledStates}
            authEpoch={authEpoch}
            onToggleEnable={onToggleEnable}
            onOpenLogin={(source) => {
              // Kotlin L511-513 `onOpenLogin = { source -> loginSource = source }` —— 传的是
              // 行里的 `BookSource` 本身，不限于 `JsComicSource`（xbookcn / js_mycomic 这类
              // 「验证型」源也要能打开弹窗）。注入的 `jsComicSource` 若给了 JS 源视图就用它，
              // 没给（内置源或未装配）就把 `BookSource` 收窄成同一契约。
              setLoginSource(io.jsComicSource(source.id) ?? loginCapableFor(source));
            }}
            onOpenNodeManager={() => setShowNodeManagement(true)}
            onDelete={onDelete}
            onOpenInfo={(source) => setInfoSource(source)}
          />
        ))}

        {/* ── D 导入行 ── */}
        <SourceImportEntryRow onClick={() => setShowImportPicker(true)} />
      </div>

      <input
        ref={fileRef}
        type="file"
        accept="*/*"
        className="settings-file-input"
        aria-label="选择书源文件"
        onChange={(event) => {
          const file = event.target.files?.[0];
          // 先清空 value：同一个文件连选两次也要触发 change（重试路径）。
          event.target.value = '';
          if (file === undefined) return;
          void importLocalSourceFile(file);
        }}
      />

      {/*
        独立的**多选** JS 选择器（Android `OpenMultipleDocuments()`，L334-336）。
        与上面单文件 JSON 的 `fileLauncher` 完全分开：两条路径的 accept 与后续处理都不同。
      */}
      {comicIo === null ? null : (
        <input
          ref={comicFileRef}
          type="file"
          multiple
          accept="*/*,.js,text/javascript,application/javascript"
          className="settings-file-input"
          aria-label={tr('导入漫画源 JS 文件')}
          data-testid="comic-source-file-input"
          onChange={(event) => {
            const picked = event.target.files;
            const files = picked === null ? [] : Array.from(picked);
            // `event.target.value = ''`：同一个文件连选两次也要触发 change。
            event.target.value = '';
            if (files.length === 0) return;
            previewComicSources(files);
          }}
        />
      )}

      {/* ── L515–561: 书源调试日志 ── */}
      {modal === 'debug' ? (
        <div className="source-mgmt-modal-backdrop" onClick={() => setShowDebugLog(false)}>
          <div className="source-mgmt-modal" onClick={(e) => e.stopPropagation()}>
            <h3 className="source-mgmt-modal-title">{tr('书源调试日志')}</h3>
            <p className="source-mgmt-modal-desc">
              每次搜索/目录/正文请求的完整记录。反馈问题时请点击「复制全部」并把内容发给开发者。
            </p>
            <div className="source-mgmt-modal-list">{debugLogText}</div>
            <div className="source-mgmt-modal-actions">
              <button
                type="button"
                className="source-mgmt-modal-btn source-mgmt-modal-btn--ghost"
                onClick={() => {
                  io.sourceLog().clear();
                  setDebugLogText('（已清空）');
                }}
              >
                {tr('清空')}
              </button>
              <button
                type="button"
                className="source-mgmt-modal-btn source-mgmt-modal-btn--ghost"
                onClick={() => setShowDebugLog(false)}
              >
                {tr('关闭')}
              </button>
              <button
                type="button"
                className="source-mgmt-modal-btn source-mgmt-modal-btn--primary"
                onClick={() => {
                  const write = navigator.clipboard?.writeText(debugLogText);
                  if (write === undefined) {
                    showToast(tr('日志已复制到剪贴板'));
                    return;
                  }
                  void write.then(
                    () => showToast(tr('日志已复制到剪贴板')),
                    () => showToast(tr('日志已复制到剪贴板')),
                  );
                }}
              >
                复制全部
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* ── L563–606: 导入书源（三条路径收敛到一个面板） ── */}
      {modal === 'import' ? (
        <div className="source-mgmt-modal-backdrop" onClick={() => setShowImportPicker(false)}>
          <div className="source-mgmt-modal" onClick={(e) => e.stopPropagation()}>
            <h3 className="source-mgmt-modal-title">{tr('导入书源')}</h3>
            <p className="source-mgmt-modal-desc">
              支持「阅读」书源 JSON：单源文件、粘贴配置、或直接拉取社区合集。
            </p>
            {/*
              L568-574：`导入漫画源 JS 文件` 是 1.6.9 新增的第四条路径，排在第一条
              （`selected = true` + `WenkuSymbol.FolderOpen`）。它走**独立的**
              `OpenMultipleDocuments()` 选择器（多选），与下面单文件 JSON 那条互不影响。
              平台未注入 `comicSourceImportIo` 时整行不渲染。
            */}
            {comicIo === null ? null : (
              <button
                type="button"
                className="source-mgmt-modal-option source-mgmt-modal-option--comic"
                onClick={() => {
                  setShowImportPicker(false);
                  openComicFilePicker();
                }}
              >
                {tr('导入漫画源 JS 文件')}
              </button>
            )}
            {/*
              Kotlin L575-578 —— 第二条导入路径是
              `WenkuTextButton(tr("导入小说书源 JSON 文件"), { fileLauncher.launch(...) })`：
              文案不是泛指的「从本地文件导入」。同一个面板里上面还有一条
              「导入漫画源 JS 文件」，两条都写「本地文件」会让人分不清选哪个。
            */}
            <button
              type="button"
              className="source-mgmt-modal-option"
              onClick={() => {
                setShowImportPicker(false);
                fileRef.current?.click();
              }}
            >
              {tr('导入小说书源 JSON 文件')}
            </button>
            <button
              type="button"
              className="source-mgmt-modal-option"
              onClick={() => {
                setShowImportPicker(false);
                setShowPasteDialog(true);
              }}
            >
              粘贴 JSON 配置
            </button>
            <button
              type="button"
              className="source-mgmt-modal-option"
              onClick={() => {
                setShowImportPicker(false);
                setShowNetworkDialog(true);
              }}
            >
              {tr('网络导入书源')}
            </button>
            <div className="source-mgmt-modal-actions">
              <button
                type="button"
                className="source-mgmt-modal-btn source-mgmt-modal-btn--ghost"
                onClick={() => setShowImportPicker(false)}
              >
                {tr('取消')}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* ── L608–641: 粘贴 JSON 书源配置 ── */}
      {modal === 'paste' ? (
        <div className="source-mgmt-modal-backdrop" onClick={() => setShowPasteDialog(false)}>
          <div className="source-mgmt-modal" onClick={(e) => e.stopPropagation()}>
            <h3 className="source-mgmt-modal-title">{tr('粘贴 JSON 书源配置')}</h3>
            <textarea
              className="source-mgmt-modal-textarea"
              value={pasteJsonText}
              onChange={(event) => setPasteJsonText(event.target.value)}
              placeholder={'{\n  "name": "我的书源",\n  "search": { ... }\n}'}
              aria-label="书源 JSON"
            />
            <div className="source-mgmt-modal-actions">
              <button
                type="button"
                className="source-mgmt-modal-btn source-mgmt-modal-btn--ghost"
                onClick={() => setShowPasteDialog(false)}
              >
                {tr('取消')}
              </button>
              <button
                type="button"
                className="source-mgmt-modal-btn source-mgmt-modal-btn--primary"
                onClick={() => {
                  if (pasteJsonText.trim() === '') return;
                  const text = pasteJsonText;
                  // Kotlin L609-614：点下即清空输入并关面板，导入本身在 `viewModelScope` 里跑。
                  setPasteJsonText('');
                  setShowPasteDialog(false);
                  void io.importSourceFromJsonString(text).then(
                    () => finishImport(),
                    (error: unknown) => finishImport(error),
                  );
                }}
              >
                确定导入
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* ── L643–697: 网络导入书源 ── */}
      {modal === 'network' ? (
        <div className="source-mgmt-modal-backdrop" onClick={() => setShowNetworkDialog(false)}>
          <div className="source-mgmt-modal" onClick={(e) => e.stopPropagation()}>
            <h3 className="source-mgmt-modal-title">{tr('网络导入书源')}</h3>
            <p className="source-mgmt-modal-desc">
              粘贴任意「阅读」书源合集 JSON 地址（shuyuan 文件），系统会自动转换并批量导入，不兼容的会跳过。
            </p>
            <input
              className="source-mgmt-modal-field"
              value={networkUrl}
              onChange={(event) => setNetworkUrl(event.target.value)}
              placeholder="https://.../shuyuan"
              aria-label="书源合集地址"
            />
            <p className="source-mgmt-modal-sublabel">快速选择社区源：</p>
            {PRESET_SOURCE_URLS.map(([url, label]) => (
              <button
                key={url}
                type="button"
                className="source-mgmt-modal-option source-mgmt-modal-option--link"
                onClick={() => setNetworkUrl(url)}
              >
                {label}
              </button>
            ))}
            <div className="source-mgmt-modal-actions">
              <button
                type="button"
                className="source-mgmt-modal-btn source-mgmt-modal-btn--ghost"
                onClick={() => setShowNetworkDialog(false)}
              >
                {tr('取消')}
              </button>
              <button
                type="button"
                className="source-mgmt-modal-btn source-mgmt-modal-btn--primary"
                onClick={() => {
                  if (networkUrl.trim() === '') return;
                  const url = networkUrl.trim();
                  // Kotlin L643-648：点下即清空地址并关面板，请求在 `viewModelScope` 里跑。
                  setNetworkUrl('');
                  setShowNetworkDialog(false);
                  void io.importSourceFromUrl(url).then(
                    () => finishImport(),
                    (error: unknown) => finishImport(error),
                  );
                }}
              >
                开始导入
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* ── L699–730: the inlined LibraryLoginDialog (Z-Library) ── */}
      {modal === 'login' ? (
        <div
          className="source-mgmt-modal-backdrop"
          onClick={() => {
            if (!loginLoading) setShowLoginDialog(false);
          }}
        >
          <div
            className="source-mgmt-modal"
            role="dialog"
            aria-modal="true"
            aria-label={tr('登录 Z-Library')}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="source-mgmt-modal-title">{tr('登录 Z-Library')}</h3>
            {/*
              `LibraryLoginDialog.kt` L44 `SourceCredentialFields(email, …, password, …, !loading, submit)`
              —— 与 `ZLibraryLoginDialog` 共用同一个组件：label「邮箱 / 账号」「密码」、
              16dp 圆角、12dp 间距、密码可见性切换、密码框 Enter = 提交。
              原来这里是两个只有 placeholder 的裸 `<input>`，既没有 label（读屏念不出字段名）
              也没有可见性切换，跟同一个页面里另一个登录弹窗长得不一样。
            */}
            <SourceCredentialFields
              username={loginEmail}
              onUsernameChange={setLoginEmail}
              password={loginPass}
              onPasswordChange={setLoginPass}
              enabled={!loginLoading}
              onSubmit={submitLibraryLogin}
            />
            {/*
              L45-47 `if (message.isNotBlank()) Text(message, …)` —— 消息**不按内容过滤**：
              「登录中…」「登录成功」同样是消息，旧实现在这里把两条都藏掉了。
            */}
            {loginMessage !== '' ? (
              <p className="source-mgmt-modal-desc" role="status">
                {loginMessage}
              </p>
            ) : null}
            {loginLoading ? (
              <div
                className="source-mgmt-modal-progress"
                role="progressbar"
                aria-label={tr('登录中')}
                style={{
                  height: 4,
                  borderRadius: 2,
                  background: 'rgba(16,185,129,0.2)',
                  overflow: 'hidden',
                  marginBottom: 10,
                }}
              >
                <div style={{ height: '100%', width: '40%', background: '#10B981' }} />
              </div>
            ) : null}
            <div className="source-mgmt-modal-actions">
              <button
                type="button"
                className="source-mgmt-modal-btn source-mgmt-modal-btn--ghost"
                disabled={loginLoading}
                onClick={() => {
                  if (!loginLoading) setShowLoginDialog(false);
                }}
              >
                {tr('取消')}
              </button>
              <button
                type="button"
                className="source-mgmt-modal-btn source-mgmt-modal-btn--primary"
                // L37 `enabled = canSubmit`
                disabled={!libraryLoginCanSubmit}
                onClick={submitLibraryLogin}
              >
                {loginLoading ? tr('登录中') : tr('确认登录')}
              </button>
            </div>
            {/* `LibraryLoginDialog.kt` L57-69：无条件的「没有账号？去注册」。 */}
            <button
              type="button"
              className="source-mgmt-modal-option source-mgmt-modal-option--link"
              disabled={loginLoading}
              onClick={openLibraryRegistration}
            >
              没有账号？去注册
            </button>
          </div>
        </div>
      ) : null}

      {/* ── L732–748: ZLibraryLoginDialog for a non-zlibrary login-capable source ── */}
      {loginSource !== null ? (
        <ZLibraryLoginDialog
          source={loginSource}
          onDismiss={() => setLoginSource(null)}
          onSuccess={() => {
            setLoginSource(null);
            // Kotlin L691 `onSuccess = { loginSource = null; sourceAuthEpoch.intValue++ }`
            // —— 登录与站内注册（注册成功后会走同一个 onSuccess）都让行重新查询登录态。
            bumpAuthEpoch();
          }}
          // vomic 支持站内注册：登录窗口下方出现「注册新账号」（弹窗链驱动）
          onRegister={
            loginSource.id === 'js_vomic'
              ? async () => {
                  // Kotlin L740–745: `val result = (src as? JsComicSource)?.register()
                  // ?: throw IllegalStateException("源不可用")` then a `SourceResult.Error`
                  // becomes `throw Exception(result.exception.message ?: "注册失败")`.
                  if (io.jsComicSource(loginSource.id) === null) throw new Error(tr('源不可用'));
                  await io.registerJsComicSource(loginSource.id);
                }
              : null
          }
        />
      ) : null}

      {/* ── L1367–1368: the comic-source info dialog ── */}
      {infoSource !== null ? (
        <SourceInfoDialog
          source={infoSource}
          capabilities={infoSource.capabilities as SourceCapabilities}
          enabled={enabledStates.get(infoSource.id) ?? true}
          isJsComicSource={io.jsComicSource(infoSource.id) !== null}
          onDismiss={() => setInfoSource(null)}
        />
      ) : null}

      {/*
        L526-531: `if (showSourceOrder) SourceOrderSheet(ordering, allSources) { … }`
        —— 与「导入方式」等面板并列，独立于它们出现。
      */}
      {showSourceOrder ? (
        <SourceOrderSheet
          ordering={ordering}
          sources={allSources}
          onDismiss={() => setShowSourceOrder(false)}
          onMode={changeSortMode}
          onSave={saveCustomOrder}
        />
      ) : null}

      {/*
        L590-597: `comicImport?.let { ComicSourceImportSheet(preview = it, existing =
        allSources.associateBy { it.id }, onDismiss = viewModel::dismissComicImport,
        onInstall = viewModel::installComicSources) }`。

        与导入方式面板**并列**（不是它的子面板）：选完文件后 picker 已经关了，
        预览面板独立出现；忙态期间它自己禁掉关闭手势。
      */}
      {comicImport === null ? null : (
        <ComicSourceImportSheet
          preview={comicImport}
          existing={existingComicVersions}
          availabilityNotice={comicIo?.availabilityNotice}
          onDismiss={dismissComicImport}
          onInstall={installComicSources}
        />
      )}
    </div>
  );
}

function with_(set: ReadonlySet<string>, key: string): ReadonlySet<string> {
  return new Set([...set, key]);
}

function without(set: ReadonlySet<string>, key: string): ReadonlySet<string> {
  const next = new Set(set);
  next.delete(key);
  return next;
}

export { UPDATE_REPOSITORY, isComicSource };
