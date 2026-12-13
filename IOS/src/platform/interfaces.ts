/**
 * Platform interfaces — implementations live in platform/web-mock and platform/ios-native.
 * core/ depends only on these types.
 *
 * 铁律（项目约定）：平台不可移植能力一律「声明注入接口 + 未接线时显式抛错」，
 * **不静默降级**。下面每个接口都标了它对应的 Android 调用点，便于对拍。
 */

/* ══════════════ 设备能力端口（Android 侧逐条对应，见下方注释） ══════════════ */

/**
 * Android `javax.crypto.Cipher` / `SecretKeySpec` / `IvParameterSpec`
 * —— `library/MhttuImageDecryptor.kt:23-29`（`AES/CBC/PKCS5Padding`）。
 *
 * ⚠️ 与 `@core/source/js/jsPlatform` 里那个**同步** `CryptoPort` 是两回事：
 * 那个对应书源 JS 运行时（Kotlin `MessageDigest`/`Mac` 全同步），本接口是给 core 的
 * 图片/数据解密用的，WebCrypto 天然异步。两者名字相似但语义与消费方都不同，故分开命名。
 *
 * 为什么不直接用 WebCrypto：`src/core/**` 禁止 import 平台模块（见本文件顶部铁律与
 * `eslint.config.js` 的 `no-restricted-imports`），所以 core 只声明这个端口，由
 * `platform/web/webCrypto.ts` 提供实现。WKWebView 与浏览器都原生带 `crypto.subtle`，
 * 因此**一份实现通吃 web 与 iOS**，不需要 Capacitor 插件。
 *
 * ⚠️ 与 Kotlin 的差异：Java 的 `Cipher.doFinal` 是**同步**的，而 `subtle.decrypt` 是
 * Promise。因此调用链（`libraryImageBytes.decryptIfNeeded` → `ComicLocalImporter` 逐页管线
 * → `OnlineComicReaderScreen` 的图片处理）在本项目里是 async 的。这是平台 API 的必然差异，
 * 不是行为差异 —— 见 `docs/PARITY_EXCEPTIONS.md` E83。
 *
 * Java 的 `PKCS5Padding` 对 AES 而言就是 PKCS#7，正是 WebCrypto `AES-CBC` 自动去填充的语义。
 */
export interface AsyncCryptoPort {
  /**
   * Android `Cipher.getInstance("AES/CBC/PKCS5Padding")` +
   * `cipher.init(DECRYPT_MODE, SecretKeySpec(key, "AES"), IvParameterSpec(iv))` +
   * `cipher.doFinal(ciphertext)`。
   *
   * @param key 16 / 24 / 32 字节（AES-128/192/256）。漫蛙图床用 32 字节 → AES-256。
   * @param iv 恰好 16 字节。
   * @returns 解密后的字节；**失败必须 reject 或抛错，不许静默返回密文**
   *         （Kotlin 的 `catch { data }` 由调用方的 `catch` 负责，见 `decryptIfNeeded`）。
   */
  decryptAesCbc(
    key: Uint8Array,
    iv: Uint8Array,
    ciphertext: Uint8Array,
  ): Promise<Uint8Array>;
}

/**
 * Android `android.content.ClipboardManager.setText` / Compose
 * `LocalClipboardManager.current.setText(AnnotatedString(text))`
 * —— `ui/components/AppErrorSnackbar.kt:40`、
 * `ui/source/SourceManagementScreen.kt:516`、`ui/help/LibraryHelpBottomSheet.kt:254`。
 * ⚠️ 原先没有端口：`src/ui/**` 直接调 `navigator.clipboard`，绕过了注入约定。
 */
export interface ClipboardPort {
  /** Android `clipboard.setPrimaryClip(ClipData.newPlainText(null, text))`。 */
  writeText(text: string): Promise<void>;
}

/**
 * Android `Vibrator` / `HapticsGate` —— `ui/feedback/Motion.kt:119-163`
 * （`VibrationEffect.createOneShot` / `predefined(EFFECT_CLICK|HEAVY_CLICK|TICK)`）。
 * iOS Safari/WKWebView **没有**标准触感 API，`navigator.vibrate` 只在部分平台存在。
 * @returns 是否真的触发了触感（false = 本平台无此能力，差异已登记 E28/E47）。
 */
export interface HapticsPort {
  /** Android `HapticFeedbackType` 阶梯 → 时长（ms）。 */
  impact(millis: number): boolean;
}

/**
 * Android `Intent.ACTION_SEND` + `Intent.createChooser(intent, title)` + `startActivity`
 * —— `ui/StatisticsScreen.kt:524-528`（"分享阅读报告"）、
 * `ui/HomeScreen.kt:2292-2297`（"分享"）。
 * 文件分享（`BookShareHelper.kt:79-89`，带 FileProvider URI）走 `BookSharePort`。
 */
export interface ShareTextPort {
  /** Android `Intent.EXTRA_SUBJECT` / `EXTRA_TEXT` + chooser 标题。 */
  shareText(options: { title: string; text: string }): Promise<void>;
}

/**
 * Android `activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)`
 * —— `ui/ReaderScreen.kt:686-706`（`DisposableEffect(prefs.keepScreenOn)`）。
 * Web 无标准常亮 API 的等价物是 Screen Wake Lock API（iOS 需 16.4+）。
 * ⚠️ 原先**只有** `ReaderPrefs.keepScreenOn` 这个设置项，没有任何接入点，
 * `docs/PARITY_EXCEPTIONS.md` 的 E52「已声明接入点」与事实不符。
 */
export interface ScreenAwakePort {
  /** Android `addFlags` / `clearFlags(FLAG_KEEP_SCREEN_ON)`. */
  setEnabled(enabled: boolean): Promise<void>;
}

/**
 * Android `WindowCompat.getInsetsController(window, decorView)` →
 * `controller.hide(WindowInsetsCompat.Type.systemBars() / statusBars())`
 * （`ui/ReaderScreen.kt:709-726` 退出恢复 + `ui/comic/ComicReaderCore.kt:400-423`
 * `BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE` + `hide(systemBars())`）。
 * ⚠️ 原先**只有** `ReaderScreen.kt` 的「退出恢复」一行 `show()`、`ComicReaderCore` 的
 * `hide()` 语义，**没有任何 iOS 调用方**，且 `@capacitor/status-bar@8.0.4`
 * 全仓零 import（见 E62）。`setHidden(true)` 在浏览器/WKWebView 的「网页标签」语境里
 * 没有 OS 状态栏可隐藏 —— web-mock 显式抛错（不静默降级），沉浸由 CSS `safe-area` 提供。
 */
export interface StatusBarPort {
  /** Android `controller.hide(statusBars())` / `show(statusBars())`。 */
  setHidden(hidden: boolean): Promise<void>;
}

/**
 * Android `ProcessLifecycleOwner` + `LifecycleEventObserver`
 * —— `ui/ReadingTimerEffect.kt:91-107`（`ON_START` → `active = true`；
 * `ON_STOP` → `active = false` + `endCurrentSession()`）。
 *
 * 权威落点**不是** `document.visibilityState`：Kotlin 依赖的是
 * `androidx.lifecycle` 的进程级 ON_START/ON_STOP 观察者。在 WKWebView 里
 * `visibilityState` 只反映「页面标签是否可见」，**不覆盖** iOS 的
 * 「控制中心下拉 / 来电 / 锁屏 / 切到别的 App 再回来」这一整类原生
 * 前后台切换 —— 那是 `@capacitor/app` 的 `appStateChange`
 * （iOS 侧接 `UIApplication.willResignActive` / `didBecomeActive`）。
 *
 * ⚠️ 未接线前 `src/ui/pages/ReaderPage.tsx` 的 `useReadingTimer` 直接读
 * `document.visibilityState`，与 Kotlin 生命周期语义不等价（见 E67）。
 */
export interface AppLifecyclePort {
  /** 当前是否在前台（等价 Kotlin `Lifecycle.currentState.isAtLeast(STARTED)`）。 */
  isForeground(): boolean;
  /**
   * 订阅前后台切换，返回退订函数。
   * 回调参数 `true` = 前台（Kotlin `ON_START`），`false` = 后台（`ON_STOP`）。
   * 对应 Kotlin `lifecycle.addObserver(observer)` / `removeObserver(observer)`。
   */
  subscribe(onChange: (foreground: boolean) => void): () => void;
}

/** 系统报告的连接状态。不能据此判断外网或某个书源是否可用。 */
export interface NetworkStatus {
  connected: boolean;
  connectionType: 'wifi' | 'cellular' | 'none' | 'unknown';
}

/**
 * Android `ConnectivityManager` + `NetworkCapabilities` —— `ui/comic/ComicPageLoader.kt:696-703`
 * ```kotlin
 * private fun wifiConnectedOrUnmetered(): Boolean {
 *     val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return true
 *     val net = cm.activeNetwork ?: return false
 *     val caps = cm.getNetworkCapabilities(net) ?: return true
 *     return caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ||
 *         caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)
 * }
 * ```
 * 落点是「仅 Wi-Fi 预加载」开关（`preload_wifi_only`）——开启后非 Wi-Fi/计费网络下
 * 不预取在线页，本地页不受影响，当前页永远加载（Kotlin L719-722 的过滤语义）。
 *
 * ⚠️ 逐条保留 Kotlin 的三个兜底默认值（`?: true` / `?: false` / `?: true`），
 * 它们决定「拿不到系统信息时到底放行还是拦截」，不能统一成一种。
 */
export interface NetworkPort {
  /** 只读取系统状态，不发起网络请求。平台不支持或读取失败时不推断在线状态。 */
  getStatus?(): Promise<NetworkStatus | null>;
  /** Local reachability changes only; no active network probe. */
  subscribeStatus?(changed: (status: NetworkStatus) => void): Promise<() => void>;
  /**
   * 是否处于 Wi-Fi 或**不计费**网络。
   * 无法探测时按 Kotlin 的兜底语义返回 `true`（放行，宁可多下也不卡住阅读）。
   */
  wifiConnectedOrUnmetered(): Promise<boolean>;
}

/**
 * Android `StatFs(filesDir)` + `StorageManager.getAllocatableBytes`
 * —— `ui/CacheManagementScreen.kt:347`（`Build.VERSION.SDK_INT >= O` 时的系统总量）
 * 与 `:360`（`StatFs` 拿 `availableBytes` / `totalBytes`）。
 */
export interface StorageStatsPort {
  /** 返回卷的可用/总字节数；平台拿不到时**抛错**（不返回 0，避免 UI 静默隐藏整行）。 */
  volumeStats(): Promise<{ freeBytes: number; totalBytes: number }>;
}

/**
 * Android `context.packageManager.getPackageInfo(context.packageName, 0).versionName`
 * —— `ui/SettingsTabScreen.kt:1360`（"关于"里的版本号 + `updateChecker.check(versionName)`）。
 * iOS 侧的 `CFBundleShortVersionString` 由 `MARKETING_VERSION` 决定，与安卓的
 * `versionName` 是两套号，必须显式接线。
 */
export interface AppInfoPort {
  /** Android `PackageInfo.versionName`（kotlin：`BuildConfig.VERSION_NAME` 兜底）。 */
  versionName(): Promise<string>;
}

/**
 * Android `ActivityResultContracts.CreateDocument(mime)` / `OpenDocument()` /
 * `GetContent()` / `PickVisualMedia()` —— `ui/SettingsTabScreen.kt:143/160/246/280`、
 * `ui/ReaderScreen.kt:408/432`、`MainActivity.kt:388`、
 * `ui/source/SourceManagementScreen.kt:313`、`god/GodMomentSheet.kt:326`、
 * `ui/AppUpdateDialog.kt:74`。
 * ⚠️ 原先**没有端口**：`src/ui/**` 每处各自手搓一个隐藏 `<input type="file">`，
 * 导出路径（`CreateDocument`）根本没有对应实现。
 */
export interface DocumentPort {
  /** Android `GetContent()` / `OpenDocument()` / `PickVisualMedia(ImageOnly)`。 */
  pickFile(options: { accept?: string; multiple?: boolean; allowPartial?: boolean }): Promise<PickedFile[]>;
  /** Read a batch one book at a time without sending every selected file through the bridge at once. */
  pickBookFiles?(accept: string): Promise<PendingBookFile[]>;
  /** Android `CreateDocument(mime)` —— 导出（备份 ZIP、APK…）。 */
  saveFile(file: { fileName: string; mime: string; bytes: Uint8Array }): Promise<void>;
}

export interface PendingBookFile {
  name: string;
  read(): Promise<PickedFile>;
  /** Idempotent; also release any unread entries if a batch stops early. */
  release(): Promise<void>;
}

/** `DocumentPort.pickFile` 返回的一条记录（对齐 SAF 的 uri + DISPLAY_NAME 查询）。 */
export interface PickedFile {
  /** Android `OpenableColumns.DISPLAY_NAME` 的查询结果。 */
  name: string;
  /** Android `content://` URI 的替代物：一条已经 read 出来的字节。 */
  bytes: Uint8Array;
  /** Android `contentResolver.getType(uri)`。 */
  mime: string;
  /** Per-file read failure from a picker opened with allowPartial. */
  readError?: string;
}

export interface HttpHeader {
  [name: string]: string;
}

export interface HttpRequest {
  maxResponseBytes?: number;
  signal?: AbortSignal | undefined;
  redirect?: 'follow' | 'manual' | 'error';
  /** Explicit per-request opt-in for an untrusted certificate on this HTTPS host only. */
  insecureTls?: boolean;
  /**
   * Restricted-source request (locally imported comic scripts). Native only:
   * implementations must fail closed instead of falling back to `fetch`, must
   * refuse bundled/relative paths, and must not combine with `insecureTls`.
   *
   * The Capacitor adapter also sets this flag when it sees the internal
   * `X-Ciallo-Imported-Source` marker, which it validates and strips before
   * the request reaches the wire.
   */
  restrictedSource?: boolean;
  url: string;
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS';
  headers?: HttpHeader;
  body?: string | Uint8Array;
  timeoutMs?: number;
}

export interface HttpResponse {
  status: number;
  headers: HttpHeader;
  body: Uint8Array;
  url: string;
}

export interface HttpClient {
  /** Local capability check only; absent means no isolated public-only transport. */
  supportsRestrictedSourceHttp?(): Promise<boolean>;
  request(req: HttpRequest): Promise<HttpResponse>;
  consume?<T>(req: HttpRequest, consumer: (response: HttpStreamResponse) => Promise<T>): Promise<T>;
}
export interface HttpStreamResponse { status: number; headers: HttpHeader; url: string; size: number; chunks: AsyncIterable<Uint8Array>; }

export type SqlValue = string | number | null | Uint8Array;

export interface SQLiteDatabase {
  open(options: { name: string }): Promise<void>;
  execute(sql: string, params?: SqlValue[]): Promise<{ rowsAffected: number; lastInsertRowId?: number }>;
  query<T>(sql: string, params?: SqlValue[]): Promise<T[]>;
  close(): Promise<void>;
  transaction?<T>(operation: (database: SqliteExecutor) => Promise<T>): Promise<T>;
}
export type SqliteExecutor = Pick<SQLiteDatabase, 'execute' | 'query'>;

/* ══════════════ 软键盘 / 屏幕方向 / 外部浏览器 / 设备信息 ══════════════ */

/**
 * Android `WindowInsets.ime` —— `library/LibraryScreen.kt:626-632`：
 * ```kotlin
 * // ── 键盘避让：用 imeAnimationTarget（动画的**目标值**）而不是 ime（逐帧插值）──
 * // ime 在输入法升起/收起的 ~250ms 里逐帧变化，于是下方内容每帧都要重新测量与布局
 * // —— 这正是「点搜索框弹键盘卡」的根因：卡的不是玻璃，是每帧重排。
 * // 目标值只在动画开始/结束各变一次，**最终布局与 imePadding 完全一致**（视觉零差异），
 * // 代价仅是不再跟随键盘做逐帧位移。
 * .windowInsetsPadding(WindowInsets.imeAnimationTarget)
 * ```
 *
 * ⚠️ 端口的形状就是照这句注释设计的：回调只在**动画开始/结束**各触发一次
 * （`willShow` / `willHide`），**不提供逐帧插值**，从类型层面杜绝调用方写逐帧重排。
 * 另有 `AndroidManifest.xml` 的 `android:windowSoftInputMode="adjustResize"`
 * （注释明确点名 `adjustPan` 的 OEM ROM 会盖住底部面板输入框）→
 * iOS 对应 `KeyboardResize.Body`。
 */
export interface KeyboardPort {
  /** 当前是否可见（等价 Kotlin `WindowInsets.isImeVisible`）。未订阅时按 0 高度推断。 */
  isVisible(): boolean;
  /**
   * 键盘高度（px/dp）。等价 Kotlin `WindowInsets.ime.getBottom(density)`，
   * 键盘不可见时为 `0`。**只在动画开始/结束变化**（见类注释）。
   */
  height(): number;
  /**
   * 订阅键盘显隐，返回退订函数。
   * 回调参数 = 变化**之后**的 `{ visible, height }`。
   * 对应 Kotlin 的 `Modifier.imePadding()` 随 `imeAnimationTarget` 变化而重组。
   */
  subscribe(onChange: (state: { visible: boolean; height: number }) => void): () => void;
  /**
   * Android `android:windowSoftInputMode="adjustResize"`。
   * iOS 侧 `KeyboardResize.Body` 是等价物；Web 侧抛错（浏览器不提供此控制）。
   */
  setResizeMode(mode: 'body' | 'native' | 'none'): Promise<void>;
}

/**
 * Android `Activity.requestedOrientation` —— `MainActivity.kt:398-405`：
 * ```kotlin
 * DisposableEffect(orientationLock) {
 *     requestedOrientation = when (orientationLock) {
 *         1 -> ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
 *         2 -> ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
 *         else -> ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
 *     }
 *     onDispose {}
 * }
 * ```
 * 设置项来自 `MainViewModel.kt:411 updateScreenOrientationLock(mode)`，
 * 键 `screen_orientation_lock`（`SettingsPage` 的「方向锁定」三选一：
 * 0 跟随系统 / 1 锁定竖屏 / 2 锁定横屏）。
 *
 * ⚠️ iOS **没有**公开的「按值锁方向」API：`Info.plist` 的
 * `UISupportedInterfaceOrientations` 是**静态**声明，必须用
 * `UIWindowScene.requestGeometryUpdate(UIWindowScene.GeometryPreferences.iOS(…))`
 * （iOS 16+，CapApp-SPM 的 deployment target 正是 iOS 16）才能运行时改。
 * 因此原生实现走自写插件（`ios-native/orientationPlugin.swift`），
 * 而不是 `@capacitor/device`（它只提供 `getInfo`，没有方向控制）—— 见 `DevicePort`。
 */
export interface OrientationLockPort {
  /**
   * 设置方向锁。`0` = 跟随系统（= `SCREEN_ORIENTATION_UNSPECIFIED`），
   * `1` = 竖屏，`2` = 横屏。**逐条保留 Kotlin 的三个分支**。
   */
  setLock(mode: 0 | 1 | 2): Promise<void>;
}

/**
 * Android `Intent(Intent.ACTION_VIEW, Uri.parse(url))` + `startActivity` ——
 * `library/LibraryLoginDialog.kt:246`（「去注册」）、
 * `source/ZLibraryLoginDialog.kt:328`（「去注册」）、
 * `SettingsTabScreen.kt` 的 `LocalUriHandler.openUri`（GitHub 发布页 / 项目主页）。
 * iOS 对应 `@capacitor/browser`（`SFSafariViewController`）。
 *
 * ⚠️ **不要**继续用 `window.open(url, '_blank')`：WKWebView 里它被
 * `WKUIDelegate` 拦截后**既不报错也不导航**（用户点了没反应），
 * 是静默失败 —— 违反「不静默降级」铁律。web-mock 仍用 `window.open`
 * （浏览器语境下它是真能力），但会检查返回的 `Window | null`，
 * 被拦截时**显式抛错**由调用方 toast（Kotlin 的「无法打开注册页面」）。
 */
export interface ExternalBrowserPort {
  /** Android `startActivity(Intent(ACTION_VIEW, uri))`。 */
  open(url: string): Promise<void>;
  /** Android 无对应物（`CustomTabsIntent` 不由本App 发起）；仅用于关掉可能残留的浏览器页。 */
  close(): Promise<void>;
}

/**
 * Android `android.os.Build` —— 分散在 `AppUpdateDownload.kt:131/137/147/152`
 * （`SDK_INT >= 28` → `GET_SIGNING_CERTIFICATES` / `signingInfo`；`>= 26` → `canRequestPackageInstalls`）、
 * `AppUpdateInstaller.kt:20/24`（`>= 26` 未知来源安装开关）、
 * `Motion.kt:140/157`（`>= O` `VibrationEffect` / `>= S` `HapticFeedbackConstants`）、
 * `ui/components/LiquidGlass.kt:69`（`>= S` 实时模糊 / 液态玻璃）、
 * `ui/reader/NovelImageFullscreen.kt:182`（`>= Q`）。
 *
 * iOS 对应 `@capacitor/device` 的 `getInfo()`：`osVersion` / `platform` /
 * `model` / `manufacturer` / `isVirtual`，另有把 iOS 版本压成整数的
 * `iOSVersion`（`"16.3.1"` → `160301`），便于做 `>= 16` 这类门槛判断。
 *
 * ⚠️ 这里**不**把 Android 的 `SDK_INT` 语义原样搬过来：`SDK_INT` 是 API level，
 * 与 iOS 版本号不是同一条刻度，跨平台比较会得出错误结论。端口只暴露
 * 「本机的 OS 版本 + 平台 + 型号」，由调用方按**本平台**的刻度判断。
 */
export interface DevicePort {
  /**
   * 对应 Android `Build.VERSION.SDK_INT` 系列判断在**本平台**的等价物：
   * `osVersion` 是原始版本串（iOS `"16.3.1"`），
   * `osVersionCode` 是压平的整数（`"16.3.1"` → `160301`），
   * 两者都提供是因为 Kotlin 的门槛判断（如 `>= 26`）需要整数比较。
   */
  info(): Promise<{
    /** Android `Build.MODEL`。 */
    model: string;
    /** Android `Build.MANUFACTURER`。Web 恒为 `''`。 */
    manufacturer: string;
    /** Android `Build.VERSION.RELEASE`（如 `"14"`）的等价物。 */
    osVersion: string;
    /** 压平成整数，便于做门槛比较（见类注释）。Web 恒为 `0`。 */
    osVersionCode: number;
    /** `'ios' | 'android' | 'web'`。 */
    platform: string;
    /** Android `Build.FINGERPRINT` 语义的模拟器判定。 */
    isVirtual: boolean;
  }>;
}

export interface SecureStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

export interface FileSystemApi {
  size?(path: string): Promise<number>;
  /**
   * Read-only modification time, epoch milliseconds (`java.io.File.lastModified()` /
   * Android `DocumentsContract.Document.COLUMN_LAST_MODIFIED`).
   *
   * Optional: only hosts whose storage already reports a timestamp implement it
   * (iOS `Filesystem.stat().mtime`, the memory mock). Callers must have a
   * deterministic fallback when it is missing or throws — see
   * `core/backup/autoBackupStore.ts` 「落点差异 3」.
   */
  lastModified?(path: string): Promise<number>;
  readRange?(path: string, offset: number, length: number): Promise<Uint8Array>;
  sha256?(path: string): Promise<Uint8Array>;
  move?(from: string, to: string): Promise<void>;
  /** Copy a regular file on the host, creating parents without bridging its contents. */
  copyFile?(from: string, to: string): Promise<void>;
  readFile(path: string): Promise<Uint8Array>;
  writeFile(path: string, data: Uint8Array): Promise<void>;
  /** Atomic replacement for small, irreplaceable user configuration files. */
  writeFileAtomic?(path: string, data: Uint8Array): Promise<void>;
  /** Append bytes without reading the existing file back into JavaScript memory. */
  appendFile?(path: string, data: Uint8Array): Promise<void>;
  exists(path: string): Promise<boolean>;
  delete(path: string): Promise<void>;
  list(dir: string): Promise<string[]>;
}

export interface TtsVoice {
  identifier: string;
  name: string;
  language: string;
}

export interface TtsSpeakOptions {
  rate?: number;
  pitch?: number;
  lang?: string;
  voice?: string;
}

/** 由系统引擎持有的临时音频。播放完毕、放弃或被替换时均由调用方释放。 */
export interface TtsSynthesizedClip {
  /** 与 SpeechClipPlayer.setDataSource 兼容的 app 私有路径。 */
  readonly path: string;
  release(): Promise<void> | void;
}

export interface TtsEngine {
  speak(text: string, options?: TtsSpeakOptions): Promise<void>;
  /** 可选的离线合成，不直接发声。不支持时继续使用 speak。 */
  synthesizeClip?(text: string, options?: TtsSpeakOptions & { volume?: number }): Promise<TtsSynthesizedClip>;
  /** 只取消未完成的合成，不停止直接朗读，也不删除已交付的片段。 */
  cancelSynthesis?(): Promise<void>;
  stop(): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  getVoices(): Promise<TtsVoice[]>;
}

/* ══════════════════════════════════════════════════════════════════════════
 * 以下 5 个端口为 E61 新增。
 *
 * 背景（`docs/PARITY_EXCEPTIONS.md` E61）：`src/core/**` 此前直接使用
 * `window` / `document` / `localStorage` / `new Audio()` / `HTMLAudioElement`，
 * 违反「core 是纯 TypeScript、不依赖任何宿主」的硬约定 —— 后果是
 * ① 核心层单测**必须**依赖 jsdom 才跑得起来；② core 无法移植到
 * Node worker / 小程序壳等非浏览器宿主。
 *
 * 之所以能补：Kotlin 侧这些能力都有**明确的 Android API 落点**
 * （`MediaPlayer`、`AccessibilityManager`、`Configuration.screenWidthDp`、
 * `SharedPreferences`），落点写在各端口的 JSDoc 里。
 *
 * 注意 `new Set()` 之类的「无主集合」也必须提为模块级常量 ——
 * 见 `MediaQueryPort` 说明里关于引用语义的坑。
 * ══════════════════════════════════════════════════════════════════════════ */

/**
 * 音频播放句柄（Android `android.media.MediaPlayer` / `SoundPool` 的抽象）。
 *
 * Android 落点：
 *   - 环境音：`ComicSceneEngine.kt:70` `MediaPlayer()` 循环播放 assets
 *   - 翻页音：`GlassKit.kt` / `ui/reader/**` 的音效池
 *
 * 刻意**不用** `HTMLAudioElement`：core 不能引用 DOM 类型。
 * 端口实现方（`capabilities.ts` 的 Web 版）自行持有 `HTMLAudioElement`，
 * core 只看到下面这几个纯 TS 成员。
 */
export interface MediaHandle {
  /** 是否已可播放（Web 侧对应 `readyState >= 2`）。 */
  isReady(): boolean;
  /** 开始/恢复到播放。失败以 rejection 表达（Android 的 `start()` 会抛）。 */
  play(): Promise<void>;
  /** 暂停。 */
  pause(): void;
  /** 循环播放开关。 */
  setLoop(loop: boolean): void;
  /** 音量，`0..1`。Android 侧两端都做 clamp。 */
  setVolume(volume: number): void;
  /** 播放头（秒）。翻页音每次重置为 0。 */
  setPosition(seconds: number): void;
  /** 释放底层资源。对应 Android `release()`。 */
  release(): void;
}

/** 资源是否已加载完成（翻页音靠它决定「预热是否结束」）。 */
export type MediaReadyListener = (ready: boolean) => void;

/**
 * 音频资源工厂（Android `MediaPlayer.create` / `SoundPool.load` 的抽象）。
 */
export interface MediaPlayerPort {
  /**
   * `url: null` 表示「该资源不存在」，此时返回 `null` 而**不抛错** ——
   * 对应 Kotlin `ComicSceneEngine.kt:45 assetOf(scene)` 返回 `null` 的分支。
   */
  create(url: string, options?: { loop?: boolean; volume?: number }): MediaHandle | null;
}

/**
 * 媒体查询（Android `AccessibilityManager` / Compose `LocalConfiguration` 的抽象）。
 *
 * Android 落点：`GlassKit.kt:300 flag("reduce_transparency")`、
 * `Motion.kt` 的 reduce-motion 判定。
 */
export interface MediaQueryPort {
  /**
   * 查询是否命中。`query` 用标准媒体查询语法（`'(prefers-reduced-motion: reduce)'`）。
   *
   * 宿主不支持时返回 `false`（不是抛错）—— 对应 Kotlin
   * `catch (e: Throwable) { 1f }` 那一支的错误兜底。
   */
  matches(query: string): boolean;
}

/**
 * 视口尺寸（Android `Configuration.screenWidthDp / screenHeightDp` 的抽象）。
 */
export interface ViewportPort {
  /** 宽度（CSS px ≈ dp）。 */
  width(): number;
  /** 高度（CSS px ≈ dp）。 */
  height(): number;
}

/**
 * 极简键值存储（Android `SharedPreferences` 的同步语义抽象）。
 *
 * 只给 core 提供**同步**读写 —— 现有调用方（`godRankingSettings.ts`）是
 * 同步的 Kotlin `DataStore` 替代实现，改成 async 会牵动 UI 同步更新逻辑。
 */
export interface KeyValueStore {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

/**
 * 离屏 2D 位图（Android `Bitmap.createBitmap` + `Canvas` 的抽象）。
 *
 * 只暴露 `filmGrainDataUrl` 真正需要的能力：生成 `ImageData`、逐像素写入、
 * 导出成 data URL。刻意**不做**通用画布 API —— core 用不上，
 * 端口越小越不容易被 core 反向污染。
 */
export interface OffscreenBitmapPort {
  /**
   * 用 `rgba` 回调逐像素填充一张正方形位图，返回可直接放进 CSS 的 data URL。
   * 宿主无法提供（如 Node worker）时返回 `null`。
   */
  createDataUrl(size: number, fill: (set: (x: number, y: number, r: number, g: number, b: number, a: number) => void) => void): string | null;
}

/* ══════════════ 进程退出历史（Android API 30 `ApplicationExitInfo`） ══════════════ */

/**
 * 一条**由系统记录的**进程退出原因 —— Android
 * `ActivityManager.getHistoricalProcessExitReasons(packageName, 0, 8)` 返回的
 * `ApplicationExitInfo` 投影。
 *
 * 这是 `data/ProcessExitDiagnostics.kt:10-26` 唯一的数据来源。Kotlin 侧它由系统
 * 直接给出，覆盖「被杀 / 崩溃 / 被系统回收」这些**应用自己看不到**的事件，
 * 所以不能拿自家面包屑顶替。字段与 `ApplicationExitInfo` 逐一对齐，单位照 Kotlin
 * 日志里的写法（`pssKiB` / `rssKiB` 都是 KiB，不是字节）。
 *
 * `trace` 是**已经读出的文本**而不是 `InputStream`：Android 侧
 * `StartupDiagnostics.readLimited(input, 128 * 1024)` 负责截断，端口把「读流」
 * 留在平台层，core 只做脱敏与拼接。
 */
export interface ProcessExitRecord {
  /** `ApplicationExitInfo.getTimestamp()`（epoch 毫秒）。 */
  readonly timestamp: number;
  /** `getPid()`。 */
  readonly pid: number;
  /** `getProcessName()`。 */
  readonly processName: string;
  /** `getReason()` —— `REASON_*` 的整数值。 */
  readonly reason: number;
  /** `getStatus()`。 */
  readonly status: number;
  /** `getImportance()`。 */
  readonly importance: number;
  /** `getPss()` —— **KiB**。 */
  readonly pssKiB: number;
  /** `getRss()` —— **KiB**。 */
  readonly rssKiB: number;
  /** `getDescription()`；可空（Kotlin `?.orEmpty()`）。 */
  readonly description: string | null;
  /** `getTraceInputStream()` 的内容；可空。 */
  readonly trace: string | null;
}

/**
 * 系统进程退出历史（Android `ActivityManager` 那一段能力的端口）。
 *
 * Android 自 API 30 起才有这个 API；iOS 没有同名 API，但宿主**能**自己攒一份
 * （`MXMetricPayload` 的 hang / crash 段、自建崩溃日志、上次启动的落盘记录都可以
 * 映射成同一结构）。所以这是「必须有实现」的端口而不是「本平台没有」：
 * 拿不到记录时返回**空数组**，core 走 Kotlin 自己的
 * `"No process exit records available."` 分支 —— 那条分支本来就在 Kotlin 里。
 */
export interface ProcessExitHistoryPort {
  /**
   * 最近至多 `maxRecords` 条退出记录，**新的在前**（与
   * `getHistoricalProcessExitReasons` 的顺序一致）。读不到时返回空数组，不抛错。
   */
  read(maxRecords: number): Promise<readonly ProcessExitRecord[]>;
}



/* ══════════════════ 互传通知（Android `TransferService` 的常驻通知） ══════════════════ */

/**
 * 一条互传通知的内容 —— 由 `@core/transfer/transferNotification` 的
 * `transferNotificationContent(state)` 算好（标题/正文/进度/ongoing/取消按钮/**何时撤下**
 * 全在那里判定），平台层只负责「塞进本平台的通知 API」。
 */
export interface TransferNotificationPayload {
  readonly id: number;
  readonly channelId: string;
  readonly channelName: string;
  readonly channelImportance: number;
  readonly title: string;
  readonly text: string;
  readonly alertOnce: boolean;
  readonly ongoing: boolean;
  readonly progressMax: number;
  readonly progressValue: number;
  readonly indeterminate: boolean;
  readonly showCancelAction: boolean;
}

/**
 * Android `transfer/TransferService.kt`：进程内前台服务 + 常驻进度通知 + 「取消」动作。
 *
 * 三个平台各自的落地：
 *   · Android 原生构建 —— `ServiceCompat.startForeground` + `NotificationCompat`；
 *   · iOS 原生宿主 —— `UNUserNotificationCenter`（有时间限制，长传输可能被系统收走，
 *     所以 `publish` 返回是否真的挂上了）；
 *   · Web —— 浏览器没有常驻通知，落到应用内横幅（同一份 payload，同一套字段）。
 *
 * `publish` 返回 `false` 表示**没能挂上**（插件缺失 / 用户拒授权 / 平台不支持），
 * 调用方据此决定是否退到应用内横幅 —— 不静默假装成功。
 */
export interface TransferNotificationPort {
  /** Kotlin L38-40：`startForeground(...) + notify(notificationId, …)`。 */
  publish(payload: TransferNotificationPayload): Promise<boolean>;
  /** Kotlin L41：`stopForeground(STOP_FOREGROUND_REMOVE)`。 */
  clear(id: number): Promise<void>;
  /** Kotlin L45 的「取消」动作被点击时回调（宿主把点击接到 `TransferManager.cancel()`）。 */
  onCancel(listener: () => void): () => void;
}

/* ══════════════════ 朗读合成音频播放（Android `MediaPlayer`） ══════════════════ */

/**
 * 一个已打开音频文件的播放句柄 —— `data/TtsManager.kt` 的 `playClip(file)` 用它播合成结果。
 *
 * Android 落点：`TtsManager.kt:324-352` 的 `MediaPlayer()` +
 * `setAudioAttributes` / `setDataSource` / `setOnPreparedListener` /
 * `setOnCompletionListener` / `setOnErrorListener` / `prepareAsync`。
 *
 * 刻意不在 core 里 new `Audio()`：core 不能碰 DOM，播放器一律走本端口。
 */
export interface SpeechClipPlayer {
  /**
   * Android `setDataSource(path) + prepareAsync()` 的合并：**返回时长（毫秒）**，
   * 等价 `setOnPreparedListener` 里的 `it.duration`（`TtsManager.kt:332`）。
   */
  setDataSource(path: string): Promise<number>;
  /** Android `player.currentPosition`（毫秒）。 */
  currentPosition(): number;
  /** Android `player.duration`（毫秒）。 */
  duration(): number;
  /** Android `player.start()`。 */
  start(): Promise<void>;
  /** Android `player.pause()`。 */
  pause(): void;
  /** Android `seekTo(ms, SEEK_CLOSEST)`；`exact` 对应 `SEEK_PREVIOUS_SYNC` 之外的默认。 */
  seekTo(ms: number, mode: 'closest' | 'exact'): void;
  /** Android `player.release()`。 */
  release(): void;
  /** Android `setOnCompletionListener`。 */
  onCompletion(listener: () => void): void;
  /** 宿主实际暂停了当前音频；不含主动 pause/release 或自然结束，不推断中断原因。 */
  onExternalPause?(listener: () => void): void;
  /** Android `setOnErrorListener`。 */
  onError(listener: (error: Error) => void): void;
}

/** `MediaPlayer()` 的工厂（每次 `playClip` 新建一个）。 */
export interface SpeechClipPlayerPort {
  create(): SpeechClipPlayer;
  /**
   * 本端口是否支持「先把下一段备好」的预载（`MediaPlayer.setNextMediaPlayer` 的等价物）。
   *
   * ⚠️ **可选且必须显式声明 `true`**：缺省 = 不支持。消费者（`TtsManager` 的片段预取）
   * 在缺省时必须保持现状（只预取文件、不预建播放器）—— 不能把「没声明」读成「支持」，
   * 否则原生 `AVAudioPlayer` 那条只有一个播放槽的实现会被误用。
   *
   * 声明 `true` 的前提（实现方自行保证）：`create()` 出来的两个实例**互不干扰**，
   * 各自持有独立媒体元素/解码器，任一方 `release()` 不影响另一方。
   */
  readonly supportsPreloading?: boolean;
}

/* ══════════════════ Edge Read Aloud 的 WebSocket 通道 ══════════════════ */

/**
 * WebSocket 句柄 —— `data/NetworkSpeech.kt:83-128` 的 `okhttp3.WebSocket`。
 *
 * Android 侧用 OkHttp（能设 `Origin` / `Cookie` 头）；浏览器 `WebSocket` 不能设自定义头，
 * 所以 `web` 实现会在 JSDoc 里如实标注差异（详见 `platform/web/speechWebSocket.ts`）。
 */
export interface SpeechWebSocket {
  /** `webSocket.send(text)`。 */
  send(text: string): void;
  /** `webSocket.close(1000, null)`。 */
  close(code: number, reason: string): void;
  /** `webSocket.cancel()`。 */
  cancel(): void;
}

/** 一次会话的回调（`okhttp3.WebSocketListener` 的投影）。 */
export interface SpeechWebSocketHandlers {
  /** `onOpen(webSocket, response)`。 */
  onOpen(): void;
  /** `onMessage(webSocket, text)`。 */
  onTextMessage(text: string): void;
  /** `onMessage(webSocket, bytes)`。 */
  onBinaryMessage(bytes: Uint8Array): void;
  /** `onClosed(webSocket, code, reason)`。 */
  onClosed(code: number, reason: string): void;
  /** `onFailure(webSocket, t, response)` —— `response` 可空（连接根本没建立时）。 */
  onFailure(
    error: Error,
    response: { readonly status: number; readonly headers: Readonly<Record<string, string>> } | null,
  ): void;
}

/**
 * 建 WebSocket 的端口。
 *
 * 三层落地：
 *   · `platform/web/speechWebSocket.ts`     —— 浏览器 `WebSocket`（不能带自定义头）
 *   · `platform/ios-native/speechWebSocket.ts` —— Capacitor 插件 `ReaderSpeechSocket`（能带）
 *   · `platform/web-mock/speechWebSocket.ts` —— 假 socket（测试驱动）
 */
export interface SpeechWebSocketPort {
  open(url: string, headers: Readonly<Record<string, string>>, handlers: SpeechWebSocketHandlers): SpeechWebSocket;
}

/* ══════════════════ 隐藏浏览器内核取页（Android `WebView`） ══════════════════ */

/**
 * 隐藏浏览器内核加载一页并取回 `document.documentElement.outerHTML` ——
 * `source/js/WebViewPageLoader.kt:57-158` 的 `WebView` 部分。
 *
 * Android 落点：`object WebViewPageLoader.loadHtml(...)`（无界面 `WebView` +
 * `WebViewClient.onPageFinished` + 700ms 轮询 + `evaluateJavascript`）。
 * iOS 落点：`WKWebView`（`platform/ios-native/hiddenPageLoader.ts`）。
 * Web 落点：`<iframe sandbox>` + `postMessage`（`platform/web/hiddenPageLoader.ts`）。
 */
export interface HiddenPageLoadRequest {
  readonly url: string;
  /** Kotlin `settings.userAgentString = userAgent`。 */
  readonly userAgent: string;
  /** L137 `latch.await(timeoutMs, MILLISECONDS)`。 */
  readonly timeoutMs: number;
  /** L112 `wv.layout(0, 0, 1080, 1920)`。 */
  readonly viewport: { readonly width: number; readonly height: number };
  /** L131 `main.postDelayed({ … }, 700)`：首次轮询的延迟。 */
  readonly pollStartMs: number;
  /** L129 `main.postDelayed(this, 500)`：轮询间隔。 */
  readonly pollIntervalMs: number;
  /** L91-93 的取 HTML 脚本。 */
  readonly outerHtmlScript: string;
  /**
   * L95-98 的成功判据（宿主每拿到一次 HTML 就调一次；返回 `true` 即停止并返回该 HTML）。
   *
   * 判据放在 core（`pageAccepted`），宿主只负责「取 → 问 → 停」。
   */
  readonly accept: (html: string) => boolean;
}

/**
 * 隐藏浏览器内核端口。`loadPage` 在超时或放弃时 resolve `null`（不抛错）。
 *
 * ⚠️ `onReceivedHttpError`（L104-110）在 Kotlin 里是**空实现**：主帧 403/503 时挑战脚本
 * 可能随后异步过门，所以实现方**不得**在 HTTP 错误上提前 resolve `null`。
 */
export interface HiddenPageLoaderPort {
  loadPage(request: HiddenPageLoadRequest): Promise<string | null>;
}
/* ══════════════════════════════════════════════════════════════════════════════
   PDF 页面渲染（`data/ComicParser.kt:52-70` 的 `PdfRenderer` 分支）

   Kotlin 用 `android.graphics.pdf.PdfRenderer` 逐页栅格化：每页建 ARGB_8888 位图、
   擦成白底、按 `RENDER_MODE_FOR_DISPLAY` 渲染、压成 JPEG q85 落盘。

   Web 侧**没有任何等价能力**：`<embed type="application/pdf">` 拿不到像素，
   浏览器也不暴露页面栅格化 API。因此这是一个**注入端口**，由平台实现承担：
     · iOS  → `ReaderPdfPlugin.swift`（PDFKit `PDFPage.thumbnail(of:for:)`）
     · Web  → 显式抛 `PDF_RENDER_UNAVAILABLE`（**不伪造推理**，与本工程其它
               「平台不可用」端口的处理一致，见 `createStatusBarPort`）
   ══════════════════════════════════════════════════════════════════════════════ */

/** Kotlin `PdfRenderer` 的页面渲染模式上限（`ComicParser.kt:64` `require(pageCount <= 10_000)`）。 */
export const PDF_MAX_PAGES = 10_000;

/** Kotlin `ComicParser.kt:58` 的缩放：`minOf(1080f / page.width, 1920f / page.height, 2f)`。 */
export const PDF_TARGET_WIDTH = 1080;
export const PDF_TARGET_HEIGHT = 1920;
export const PDF_MAX_SCALE = 2;

export interface PdfPageRequest {
  /** 源文件（`comics_<uuid>/original/<name>` 那份字节）。 */
  readonly path: string;
}

export interface PdfPageImage {
  /** 从 0 起的页号（Kotlin `for (i in 0 until renderer.pageCount)`）。 */
  readonly index: number;
  /** 该页的**原始**尺寸（pt / px 由实现决定，只用于算 scale）。 */
  readonly width: number;
  readonly height: number;
  /** JPEG 字节（Kotlin `Bitmap.CompressFormat.JPEG, 85`）。 */
  readonly jpeg: Uint8Array;
}

export interface PdfRenderPort {
  /**
   * 逐页栅格化。实现方**必须**在超过 `PDF_MAX_PAGES` 时抛错（与 Kotlin `require` 同语义），
   * 并在每页之后给出落盘机会 —— 返回的是**懒序列**，调用方 `await` 一页才渲染一页，
   * 这样长 PDF 不会把整本图占在内存里（Kotlin 那边是逐页 `bitmap.recycle()`）。
   */
  renderPages(request: PdfPageRequest): AsyncIterable<PdfPageImage>;
}
