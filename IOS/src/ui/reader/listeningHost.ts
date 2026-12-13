/**
 * 听书面板的宿主装配（`ReaderScreen.kt:1918-1929` 的九个实参在 iOS 侧的来源）。
 *
 * Kotlin 里 `ReaderScreen` 直接持有 `TtsManager`（由 `ReaderApplication` 注入）。
 * iOS 侧 `TtsManager` 的九个依赖分属不同端口，本文件负责**在 UI 层一次拼齐**：
 *   · `prefs`      → `reader_listening` 这一份 SharedPreferences 的 localStorage 投影
 *   · `network`    → `NetworkSpeech`（HTTP 走 `@platform` 的 `HttpClient`，WebSocket 走三层端口）
 *   · `engine`     → `@platform` 的 `TtsEngine`
 *   · `players`    → `SpeechClipPlayerPort`（native 优先，否则 `HTMLAudioElement`）
 *   · `files`      → `FileSystemApi`（临时音频落在 `reader-speech` 目录）
 *   · `focus`      → `navigator.mediaSession` 的播放态上报（Android 音频焦点的等价物）
 *   · `foreground` → `ttsMediaSession` 的 `setPlaying` / `setMetadata`，**外加**
 *                    `TtsPlaybackService` 的 ack（`start` → `serviceStarted(session)`）
 *   · `scheduler`  → `setTimeout`（`Handler.postDelayed` 的等价物）
 *   · `diagnostics`→ 控制台告警（`StartupDiagnostics.record` 的等价物）
 *
 * ⚠️ `foreground.start` **必须**回调 `TtsManager.serviceStarted(session)`：它是
 * `startWhenReady()` 的唯一入口（= Kotlin 里前台服务 `onStartCommand` 的 `serviceStarted(id)`）。
 * 少了这一跳，`play()` 之后状态会永久停在 `preparing`，一段音频也合成不出来 ——
 * 见 `createListeningForegroundPort()`。
 *
 * 为什么不在 `PlatformBundle` 里加字段：`TtsManager` 是**唯一**消费者，而
 * `PlatformBundle` 被 30+ 个测试以字面量构造（加必填字段会一次性改 30 处）。
 * 这里用 `getPlatform()` 已有端口 + 本地工厂拼装，不影响既有装配契约。
 *
 * 续章（`MainActivity.kt:1460-1462` → `MainViewModel.kt:614-635` → `TtsManager.kt:190-197`）
 * 的装配在文件末尾 `createReaderListeningContinuation`；纯逻辑在
 * `./localListeningContinuation`（仓储与 `indent` 由调用方按「每次起播」传入）。
 */
import { NetworkSpeech } from '@core/data/networkSpeech';
import { TtsManager } from '@core/data/ttsManager';
import type {
  ListeningPreferences,
  TtsClipFileSystem,
  TtsForegroundPort,
  TtsManagerDeps,
} from '@core/data/ttsManager';
import type { TtsMediaHost } from '@platform/web/ttsMediaSession';
import type { FileSystemApi, SpeechClipPlayerPort } from '@platform/interfaces';
import { getPlatform, getPlatformKind } from '@platform/index';
import type { PlatformBundle } from '@platform/index';
import { createWebSpeechSocketPort } from '@platform/web/speechWebSocket';
import { createWebSpeechClipPlayerPort } from '@platform/web/speechClipPlayer';
import { createTtsMediaHost } from '@platform/web/ttsMediaSession';
import { createListeningManager } from './listeningManagerAdapter';
import {
  createLocalListeningContinuation,
  type LocalListeningContinuation,
} from './localListeningContinuation';
import type { BookRepository } from '@core/library/bookRepository';
import type { ListeningPanelManager } from './listeningPanelTypes';

/** L34 `getSharedPreferences("reader_listening", Context.MODE_PRIVATE)` 的 localStorage 键。 */
export const LISTENING_PREFS_KEY = 'reader_listening';

/** Kotlin `SharedPreferences` 的最小同步投影（localStorage 后端）。 */
export function createListeningPreferences(storage?: Storage): ListeningPreferences {
  const store = storage ?? (typeof localStorage === 'undefined' ? null : localStorage);
  const read = (key: string): string | null => {
    if (store === null) return null;
    try {
      return store.getItem(`${LISTENING_PREFS_KEY}:${key}`);
    } catch {
      return null;
    }
  };
  const write = (key: string, value: string): void => {
    if (store === null) return;
    try {
      store.setItem(`${LISTENING_PREFS_KEY}:${key}`, value);
    } catch {
      // 配额满 / 隐私模式：与 Kotlin `apply()` 失败同样静默（下次读回落默认值）
    }
  };
  const drop = (key: string): void => {
    if (store === null) return;
    try {
      store.removeItem(`${LISTENING_PREFS_KEY}:${key}`);
    } catch {
      // 同上
    }
  };
  return {
    getString: (key, fallback) => read(key) ?? fallback,
    getInt: (key, fallback) => {
      const raw = read(key);
      if (raw === null) return fallback;
      const value = Number.parseInt(raw, 10);
      return Number.isFinite(value) ? value : fallback;
    },
    getBoolean: (key, fallback) => {
      const raw = read(key);
      if (raw === null) return fallback;
      return raw === 'true';
    },
    putString: (key, value) => write(key, value),
    putInt: (key, value) => write(key, String(value)),
    putBoolean: (key, value) => write(key, value ? 'true' : 'false'),
    remove: (key) => drop(key),
  };
}

/** 合成音频临时文件的目录名（`TtsManager.kt:55` `File(app.cacheDir, "reader-speech")`）。 */
export const LISTENING_CLIP_DIR = 'reader-speech';

/**
 * 合成片段的落盘投影。
 *
 * ⚠️ `createTemp` 返回的是**app 私有逻辑路径**（`cache/reader-speech/clip-….mp3`，
 * Capacitor `Directory.Data` 下的相对名），不是 URL —— WKWebView 里把它塞进
 * `audio.src` 会变成一次请求 `https://<app>/cache/reader-speech/…mp3` 的 404。
 * 播放器因此必须拿到同一个 FS 的 `readFile`（见下方 `players` 的装配）。
 */
export function createListeningClipFiles(fs: FileSystemApi): TtsClipFileSystem {
  const dir = `cache/${LISTENING_CLIP_DIR}`;
  let counter = 0;
  const ensureDir = async (): Promise<void> => {
    try {
      await fs.writeFile(`${dir}/.keep`, new Uint8Array(0));
    } catch {
      // 目录已存在 / 宿主不支持目录标记：写入时才真正报错
    }
  };
  return {
    async createTemp(suffix: string): Promise<string> {
      counter += 1;
      await ensureDir();
      return `${dir}/clip-${String(Date.now())}-${String(counter)}${suffix}`;
    },
    write: (path, bytes) => fs.writeFile(path, bytes),
    delete: (path) => fs.delete(path).catch(() => undefined),
    length: async (path) => {
      // 元数据优先：`size` 只 stat，不把整段合成音频读进 JS 再解码。
      // `cacheBytes()` 每次淘汰都要遍历整个缓存，`readFile` 在这里是纯浪费。
      if (fs.size !== undefined) {
        try {
          return await fs.size(path);
        } catch {
          // 缺失 / 不是普通文件 —— 与原先 `readFile` 抛错时一样返回 0
          // （`storeClip` 据此删掉失效条目）。真正的 API 都实现了 `size`，
          // 不为了这一种情况再退回一次整文件读。
          return 0;
        }
      }
      // 宿主没有 `size`：保留原来的字节计数语义。
      try {
        const bytes = await fs.readFile(path);
        return bytes.length;
      } catch {
        return 0;
      }
    },
  };
}

/**
 * 播放器端口的装配：**必须**与 `createListeningClipFiles` 共用同一个 FS 实例。
 *
 * 这条绑定就是本文件存在的那条 bug 的修复点 —— 少了 `readClipFile`，
 * `audio.src` 会被写成一个 app 私有逻辑路径，WKWebView 当相对 URL 去请求 404。
 */
export function createListeningPlayers(fs: FileSystemApi): SpeechClipPlayerPort {
  return createWebSpeechClipPlayerPort({ readClipFile: (path) => fs.readFile(path) });
}

/**
 * 朗读端口装配参数（只为测试留缝，生产路径零参数）。
 *
 * `fs` 默认取 `getPlatform().fs`；测试注入内存 FS 后，`files` 与 `players` 会
 * 共用**同一个** FS 实例 —— 这正是需要证明的那条链路：写进去的字节能被读出来。
 */
export interface ListeningHostPorts {
  readonly fs?: FileSystemApi;
  readonly players?: SpeechClipPlayerPort;
}

/**
 * 前台服务的归属槽（Kotlin `TtsPlaybackService.kt:27,153` 的 `owner` / `companion.manager`）。
 *
 * 为什么需要这一层间接：`TtsManager.play()` 是先 `foreground.start(session)`、再由服务回调
 * `serviceStarted(id)`；而本文件里 deps 先于 manager 构造，闭包拿不到实例。槽位在
 * `createListeningManager()` 里被填成**刚建好的那一个** manager，因此 ack 永远只会交给
 * 同一个实例 —— 这正是 Kotlin 里 `manager?.takeIf { it.ownsService(id) }` 的语义。
 */
export interface ListeningServiceBinding {
  current: TtsManager | null;
}

/** 一次进程内只建一个 `TtsManager`（Kotlin 侧同样由 Application 注入单例）。 */
let cached: TtsManager | null = null;
let cachedPanel: ListeningPanelManager | null = null;
/** 生产单例的归属槽（测试各自建自己的那一个，不会互相污染）。 */
const serviceBinding: ListeningServiceBinding = { current: null };

/**
 * 前台服务端口（`TtsPlaybackService.kt:35-76` 的 `onStartCommand` 投影）。
 *
 * Kotlin 的链路是两跳：`startForegroundService(intent)` → **另一个组件**在
 * `onStartCommand` 里 `manager?.takeIf { it.ownsService(id) }?.let { serviceStarted(id) }`。
 * 这里把「第二跳」补上：`start(session)` 只登记待 ack，真正的 `serviceStarted(id)` 在
 * 微任务里执行 —— 与 IPC 一样**不同步**（同步回灌会赶在 `play()` 的 `preparing` 落定前后
 * 抢跑，`ownsService()` 于是直接判 false），但仍在同一个事件循环轮次内完成，不依赖计时器。
 *
 * 三层作废（对应 Kotlin 服务侧的三处判据）：
 *   · `binding.current !== owner` —— 实例换了（重置 / 重建），绝不给别人 ack；
 *   · `pending !== session`     —— 已 `stop()` 或被更新的 `start()` 取代（`stopSelfResult`）；
 *   · `serviceStarted()` 自己  —— `ownsService(id)` 再核一次「这个 id 还是当前会话吗」。
 *
 * `stop()` 保留「服务结束」的全部副作用：媒体会话落回 paused（= `stopService` +
 * `onDestroy` 的 `mediaSession.release()` 语义），并撤销尚未送达的 ack。
 */
function createListeningForegroundPort(
  media: TtsMediaHost,
  binding: ListeningServiceBinding,
): TtsForegroundPort {
  /** 尚未送达的 ack（Kotlin `startId`）：`0` 表示没有在飞的前台启动。 */
  let pending = 0;
  return {
    start(session: number): void {
      const owner = binding.current;
      // 没有绑定过 manager：等价 Kotlin `requestedOwner == null` → `stopSelfResult`，不 ack。
      if (owner === null) return;
      pending = session;
      queueMicrotask(() => {
        if (pending !== session) return;
        if (binding.current !== owner) return;
        pending = 0;
        // 归属与 `playing || preparing` 由 manager 自己复核（`ownsService`）。
        owner.serviceStarted(session);
      });
    },
    stop(): void {
      // 迟到的 `startService` 不许把已停掉的服务重新拉起。
      pending = 0;
      media.setPlaying(false);
    },
  };
}

/**
 * 拼出 `TtsManager` 的全部依赖（`getListeningManager` 的纯装配部分）。
 *
 * 单独导出是为了让测试能直接摸到装配结果，而不是去猜字符串：
 * `deps.files` 写下去的字节能不能被 `deps.players` 读出来，才是这条链路的判据。
 *
 * `players` 必须拿到与 `files` **同一份** FS：`files` 产出的是 app 私有逻辑路径，
 * 播放器要把那份字节读出来再变成 WKWebView 可解码的 object URL。装配拆成两道时
 * （`createWebSpeechClipPlayerPort()` 不带 `readClipFile`），`audio.src` 会被写成
 * 一个不存在的 HTTP 地址 —— 合成音频永远播不出来。
 */
export function createListeningManagerDeps(
  platform: PlatformBundle,
  ports: ListeningHostPorts = {},
  binding: ListeningServiceBinding = serviceBinding,
): TtsManagerDeps {
  const fs = ports.fs ?? platform.fs;
  const media = createTtsMediaHost(
    () => binding.current?.pause(),
    getPlatformKind() === 'ios-native' ? 'native-audio-session' : 'pause-on-hide',
  );
  return {
    prefs: createListeningPreferences(),
    network: new NetworkSpeech({
      http: {
        async request(spec) {
          const response = await platform.http.request({
            url: spec.url,
            method: spec.method,
            headers: { ...spec.headers },
            ...(spec.body === undefined ? {} : { body: spec.body }),
            ...(spec.maxBytes === undefined ? {} : { maxResponseBytes: spec.maxBytes }),
          });
          return { status: response.status, body: response.body, headers: { ...response.headers } };
        },
      },
      webSocket: createWebSpeechSocketPort(),
    }),
    engine: platform.tts,
    players: ports.players ?? createListeningPlayers(fs),
    files: createListeningClipFiles(fs),
    focus: {
      request: () => {
        media.setPlaying(true);
        return true;
      },
      abandon: () => media.setPlaying(false),
    },
    foreground: createListeningForegroundPort(media, binding),
    media,
    scheduler: {
      post: (delayMs, action) => setTimeout(action, delayMs),
      cancel: (handle) => {
        if (typeof handle === 'number') clearTimeout(handle);
      },
    },
    diagnostics: { record: (tag, error) => console.warn(`[${tag}]`, error) },
  };
}

/** 取（或首次构建）听书管理器。 */
export function getListeningManager(ports: ListeningHostPorts = {}): TtsManager {
  if (cached !== null) return cached;
  cached = createListeningHostManager({ ...ports, binding: serviceBinding });
  return cached;
}

/** `createListeningHostManager` 的装配实参（`platform` / `binding` 只为测试留缝）。 */
export interface ListeningHostManagerOptions extends ListeningHostPorts {
  /** 不传则 `getPlatform()`（生产路径）。 */
  readonly platform?: PlatformBundle;
  /** 不传则新建一个私有槽位；生产单例用模块级的 `serviceBinding`。 */
  readonly binding?: ListeningServiceBinding;
}

/**
 * 建一个 manager 并把归属槽指向**它自己**（`TtsPlaybackService.companion.manager` 的对应）。
 *
 * `binding` 只为测试留缝：注入自己的槽位后，用例既能验「ack 落到同一个实例」，
 * 也能验「实例换掉 + 迟到的 ack 被丢弃」而不必碰生产单例。
 */
export function createListeningHostManager(
  options: ListeningHostManagerOptions = {},
): TtsManager {
  const binding: ListeningServiceBinding = options.binding ?? { current: null };
  const platform = options.platform ?? getPlatform();
  const manager = new TtsManager(createListeningManagerDeps(platform, options, binding));
  // 先建好实例再绑定：`foreground.start` 一定晚于本次赋值，ack 因此永远有主。
  binding.current = manager;
  return manager;
}

/** 取（或首次构建）面板接口。 */
export function getListeningPanelManager(): ListeningPanelManager {
  if (cachedPanel !== null) return cachedPanel;
  const manager = getListeningManager();
  cachedPanel = createListeningManager({
    manager,
    refreshVoices: async () => {
      await manager.refreshVoices();
    },
  });
  return cachedPanel;
}

/** `ReaderScreen.kt:1548` 起播时的三个实参（+ 归属校验 + 仓储）。 */
export interface ReaderListeningContinuationArgs {
  /** `selectedBook?.id`；没有选中书时传 `null`（Kotlin `selectedBook?.let` 不给 loader）。 */
  readonly bookId: number | null;
  readonly bookTitle: string;
  /** `prefs.firstLineIndent`（Kotlin `listeningContinuation?.invoke(firstLineIndent)`）。 */
  readonly indent: boolean;
  /**
   * 仓储由**调用方**注入（`ReaderPage` 用 `appStore.getBookRepository()`）：
   * 本文件不 import `@ui/state/appStore`，否则 `appStore` → 阅读器页 → 本文件的
   * 依赖环会把「取管理器」拖成模块级副作用（见 `ReaderPage` 顶部那段警告）。
   */
  readonly repository: BookRepository | null;
  /**
   * 归属校验：当前选中的仍是这本书吗（默认可省）。切书 / 退出阅读器后旧 loader 的
   * 结果会因此作废，**不会**被当成下一章播出去。
   */
  readonly isCurrent?: () => boolean;
}

/**
 * `MainActivity.kt:1460-1462` 的等价装配：
 * ```kotlin
 * listeningContinuation = { indent -> selectedBook?.let {
 *     viewModel.localListeningContinuation(it.id, it.title, indent) } }
 * ```
 *
 * 与 Kotlin 一样是**每次起播现做**（`indent` 是实参，不是缓存键）：返回 `null` 时调用方
 * 必须把 `undefined` 传给 `TtsManager.play`（第 5 个实参），让管理器回落到「无 loader」的
 * 15s + `completion` 路径（`ttsManager.ts` `advance()` L821-830）。
 *
 * 仓储未就绪时返回 `null`，不抛 —— 与 `ReaderPage.loadChapterWindow` 的回落一致。
 */
export function createReaderListeningContinuation(
  args: ReaderListeningContinuationArgs,
): LocalListeningContinuation | null {
  const repository = args.repository;
  if (repository === null) return null;
  return createLocalListeningContinuation({
    bookId: args.bookId,
    bookTitle: args.bookTitle,
    mapping: null,
    indent: args.indent,
    readChapters: (bookId, orders) => repository.getChaptersByOrders(bookId, [...orders]),
    readMetadata: (bookId) => repository.getChaptersMetadataList(bookId),
    ...(args.isCurrent === undefined ? {} : { isCurrent: args.isCurrent }),
  });
}

/** 测试用：丢弃单例（Kotlin 侧随进程存活，这里只在用例间重置）。 */
export function resetListeningManager(): void {
  const previous = cached;
  // 先解绑再释放：释放期间 `foreground.stop()` 之后的任何迟到 ack 都不再有归属。
  serviceBinding.current = null;
  cached = null;
  cachedPanel = null;
  previous?.release();
}
