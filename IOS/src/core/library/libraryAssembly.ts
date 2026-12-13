import { ZLibrarySource } from '@core/source/zlibrary/zLibrarySource';
import { SourceResult } from '@core/source/sourceResult';
import { NetworkError } from '@core/source/sourceException';
/**
 * `LibraryViewModel` 的宿主装配 —— 对应 Android
 * `com.example.library.LibraryViewModel` 的构造函数（`LibraryViewModel.kt:57-73`）：
 *
 * ```kotlin
 * class LibraryViewModel(application: Application) : AndroidViewModel(application) {
 *     val sourceManager = SourceManager(SharedPreferencesSourceStorage(application))   // L59
 *     val downloadManager = DownloadManager(application)                             // L62
 *     private val database = AppDatabase.getDatabase(application)                    // L67
 *     private val repository = BookRepository(application, database.bookDao())        // L68
 *     val prefs = com.example.data.PreferencesManager(application)                   // L73
 *     …
 * }
 * ```
 *
 * ## 为什么需要这个文件（E94）
 *
 * `libraryViewModel.ts`（1400+ 行）与它的全部依赖都已逐行移植、都有单测，但
 * `core/library/libraryRuntime.ts:52` 的 `setLibraryRuntime()` **全仓零调用方**，
 * 于是 `LibraryPage.tsx:2546` 的 `emptyRuntimeViewModel()`（18 个端口全是返回空值的桩）
 * 成了生产路径 —— 书库页的搜索、聚合搜索、关键词扩展、下载队列、书源管理、
 * 设置读取在 iOS 上全是空壳。
 *
 * 本模块是那个缺失的装配点。它**注入平台端口**（DB / FS / Settings / SecureStore / Http），
 * 不直接 import Capacitor，所以 `src/core/**` 仍然满足
 * `eslint.config.js` 的 `no-restricted-imports`（REVIEW_PROTOCOL 硬规则 3）。
 *
 * 装配顺序照 Kotlin L59→L73：SourceManager → DownloadManager → BookRepository → PreferencesManager。
 */

import { SourceManager } from '@core/source/sourceManager';
import type { SourceStorage } from '@core/source/sourceManager';
import { SharedPreferencesSourceStorage } from '@core/source/storage/sharedPreferencesSourceStorage';
import type { SourceConfigFilePort, SourcePrefsPort } from '@core/source/storage/sourceStorage';
import { DownloadManager, originalBookId, type DownloadConnectivity } from '@core/download/downloadManager';
import { generatedNovelSource, writeSourceNovelEpub } from '@core/download/sourceNovelEpub';
import { writeAliceSwEpub } from '@core/download/aliceSwEpub';
import { AliceSwSource } from '@core/source/impl/aliceSwSource';
import type { DownloadTaskStore } from '@core/download/downloadTaskRepository';
import { DownloadProgressBroadcaster } from '@core/download/downloadProgressBroadcaster';
import { createDownloadTaskRepository } from '@core/download/downloadTaskRepository';
import { NovelDownloadStore } from '@core/download/novelDownloadStore';
import { BookRepository, registerBookRepositoryDefaults } from '@core/library/bookRepository';
import type { DatabaseLike } from '@core/library/bookRepository';
import { createAsyncBookRepositoryFileSystem, stripFileScheme } from '@core/library/bookRepositoryDisk';
import type { BookRow, DownloadTaskRow } from '@core/library/bookTypes';
import { createFavoriteRepository } from '@core/library/favoriteRepository';
import type { FavoriteRepository } from '@core/library/favoriteRepository';
import type { FavoriteDao } from '@core/library/favoriteDao';
import type { ComicSourceResolver } from '@core/library/comicSourceTypes';
import type { BookshelfApi, DownloadedCoverApi, DownloadWorkerDeps } from '@core/download/downloadWorker';
import type { BackgroundBookDownload, NovelBookImporter } from '@core/download/downloadWorker';
import { ReadingRecordMetadata } from '@core/library/libraryReadingRecords';
import type {
  LibraryLocalBook,
  ReadingRecordMetadataPrefs,
} from '@core/library/libraryReadingRecords';
import { PreferencesManager, SettingsRepository } from '@core/settings/settingsRepository';
import { createSearchBook } from '@core/source/searchBook';
import type { BookSource } from '@core/source/bookSource';
import { LibraryViewModel, type LibraryViewModelDeps } from './libraryViewModel';
import type { KeywordUpdate } from '@core/source/keyword/keywordModels';
import { createBookDeletionDownloadGuard, getLibraryRuntime, setLibraryRuntime, type LibraryRuntime } from './libraryRuntime';
import type { FileSystemApi, HttpClient, SecureStore, SQLiteDatabase } from '@platform/interfaces';

/**
 * 平台端口 + 少量宿主决策。全部依赖注入 —— core 不碰 Capacitor。
 */
export interface LibraryAssemblyPorts {
  /** Shared with the source-management screen and online readers. */
  readonly sourceManager?: SourceManager;
  readonly novelImporter?: NovelBookImporter;
  readonly db: SQLiteDatabase;
  readonly fs: FileSystemApi;
  readonly http: HttpClient;
  readonly secrets: SecureStore;
  /** 书源配置的 SharedPreferences 端口（`SourcePrefsPort`）。 */
  readonly sourcePrefs: SourcePrefsPort;
  /** 书源配置文件读写（`source_configs/<sha256>.json`）。 */
  readonly sourceConfigs: SourceConfigFilePort;
  /** `DownloadManager.novels` 的偏好端口。 */
  readonly novelPrefs: {
    getString(key: string): Promise<string | null>;
    putString(key: string, value: string): Promise<boolean>;
    remove(key: string): Promise<void>;
  };
  /** `ReadingRecordMetadata` 的偏好端口。 */
  readonly recordMetadataPrefs: ReadingRecordMetadataPrefs;
  /** Android `AppDatabase.getDatabase(app).favoriteDao()` —— `FavoriteRepository` 需要它。 */
  readonly favoriteDao: FavoriteDao;
  /** Android `comicSourceOf` —— 收藏项回填书源名。 */
  readonly comicSourceOf: ComicSourceResolver;
  /** Android `downloadsDir`（`DownloadManager(application)` 内部解析的目录）。 */
  readonly downloadsDir: string;
  readonly getUsableSpace?: () => Promise<number>;
  readonly backgroundBookDownload?: BackgroundBookDownload;
  readonly downloadConnectivity?: DownloadConnectivity;
  readonly resolveZLibraryChallenge?: NonNullable<DownloadWorkerDeps['resolveZLibraryChallenge']>;
  /** 内置书源注册（Android `AppDatabase.ensureBundledTitlesImported` 的近亲）。 */
  readonly registerBuiltinSources?: () => Promise<void>;
  /**
   * E60：Android `LibraryViewModel.kt:412-413`
   * `private val keywordRepository by lazy { KeywordRepository(application) }`。
   *
   * 六个 keyword 模块虽已逐行移植，但此前**没有任何调用方**，
   * 导致 `deps.keywordObserve` 恒为 `undefined` —— 多语言搜索时
   * `keywordFlow` 在 `libraryViewModel.ts:892` 直接 return，
   * 关键词扩展预览永远产不出词。
   *
   * 宿主应传 `buildKeywordObserve(ports)`（`core/source/keyword/keywordAssembly.ts`），
   * 它内部保留 Kotlin `by lazy` 语义：首次搜索时才建仓储。
   */
  readonly keywordObserve?: (keyword: string, forceRefresh: boolean, signal?: AbortSignal) => AsyncIterable<KeywordUpdate>;
  /** Android `com.example.ui.warmComicPage(url, headers)`。 */
  readonly warmComicPage?: (url: string, headers: Record<string, string>) => Promise<void>;
  /** Android `ZLibraryNodeConfig.domain`。 */
  readonly zlibraryNodeDomain?: () => string;
  /** Android `source is ZLibrarySource` 判定。 */
  readonly isZLibrarySource?: (source: BookSource) => boolean;
  readonly openSourceLogin?: (source: BookSource) => void;
  /** Android `SourceLog.log(name, msg)`。 */
  readonly sourceLog?: (name: string, message: string) => void;
  /** Android `Log.i/w`。 */
  readonly log?: (message: string) => void;
  /** Android `AppToast.makeText(...).show()`。 */
  readonly toast?: (message: string) => void;
}

/** 已装配好的对象图，宿主可按需取用（测试与调试用）。 */
export interface LibraryAssembly {
  readonly viewModel: LibraryViewModel;
  readonly createSearchSession: () => LibraryViewModel;
  readonly sourceManager: SourceManager;
  readonly downloadManager: DownloadManager;
  readonly repository: BookRepository;
  readonly favorites: FavoriteRepository;
  readonly prefs: PreferencesManager;
  readonly recordMetadata: ReadingRecordMetadata;
  readonly broadcaster: DownloadProgressBroadcaster;
  readonly downloadTasks: DownloadTaskStore;
}

/**
 * 装配 `LibraryViewModel`。
 *
 * 每一段都标注了它对应 Android 构造函数的哪一行 —— 便于逐行对拍。
 */
export function createLibraryAssembly(ports: LibraryAssemblyPorts): LibraryAssembly {
  // ── Android L59: SourceManager(SharedPreferencesSourceStorage(application)) ──
  const configFiles: SourceConfigFilePort = ports.sourceConfigs;
  const storage: SourceStorage = new SharedPreferencesSourceStorage({
    prefs: ports.sourcePrefs,
    files: configFiles,
  });
  const sourceManager = ports.sourceManager ?? new SourceManager(storage);

  // ── Android L62/L67: DownloadManager(application) ──
  //   `dao` ← `AppDatabase.getDatabase(app).downloadTaskDao()`
  const downloadTasks: DownloadTaskStore = createDownloadTaskRepository(ports.db);
  const broadcaster = new DownloadProgressBroadcaster();
  const novels = new NovelDownloadStore(ports.novelPrefs);
  const settingsRepo = new SettingsRepository(ports.db);
  const prefs = new PreferencesManager(settingsRepo);
  // Android L67/L68: BookRepository(application, database.bookDao())
  //
  // `BookRepository.deleteBook`（Kotlin L618-656）与 `booksDiskBytes`（L662-693）在
  // `Dispatchers.IO` 上直接摸 `context.filesDir`；iOS 只有 Promise 版 `Filesystem`，
  // 所以经 `AsyncBookRepositoryFileSystem` 端口注入（`bookRepositoryDisk.ts` 把
  // `FileSystemApi` 适配成 `File` 语义，`src/core` 不碰 Capacitor）。
  const repositoryFs = createAsyncBookRepositoryFileSystem(ports.fs);
  // Kotlin L621-624 / L680-683 的两段匹配：路径相等，或
  // `book.sourceId==task.sourceId && book.comicId==DownloadManager.originalBookId(...)`。
  const matchBookTasks = (
    book: BookRow,
    tasks: readonly DownloadTaskRow[],
  ): readonly DownloadTaskRow[] => {
    const bookPath = stripFileScheme(book.filePath ?? '');
    return tasks.filter(
      (task) =>
        (bookPath !== '' && stripFileScheme(task.filePath ?? '') === bookPath) ||
        (book.sourceId !== null &&
          book.comicId !== null &&
          book.sourceId === task.sourceId &&
          book.comicId === originalBookId(task.id, task.sourceId)),
    );
  };
  // `ui/state/appStore.ts#bootstrapLibrary` 建的是**另一个** `BookRepository`
  // （`getBookRepository()` 交给 HomePage 的那个），它早于本装配执行、拿不到构造参数，
  // 所以端口同时登记为模块级缺省，`deleteBook` / `booksDiskBytes` 调用时再取。
  registerBookRepositoryDefaults({
    fs: repositoryFs,
    secrets: ports.secrets,
    broadcaster,
    matchTasks: matchBookTasks,
  });
  const repository = new BookRepository({
    db: ports.db as unknown as DatabaseLike,
    settings: prefs,
    fs: repositoryFs,
    secrets: ports.secrets,
    broadcaster,
    matchTasks: matchBookTasks,
    ...(ports.log === undefined
      ? {}
      : { log: (tag: string, message: string) => ports.log?.(`${tag}: ${message}`) }),
  });
  // `BookshelfApi` (downloadWorker.ts) 需要两个方法；`BookRepository` 的返回行
  // 结构（`BOOK_COLUMNS`）本来就含 filePath / sourceId / comicId，窄化即可。
  const bookshelf: BookshelfApi = {
    getAllBooksSync: () => repository.getAllBooksSync(),
    getBookBySourceResource: (sourceId, bookId) =>
      repository.getBookBySourceResource(sourceId, bookId).then((row) =>
        // `BookshelfApi` 只要 `{ filePath: string }`；本地书一定有 filePath，
        // 远程导入的书（filePath 为 null）在这里被当作「不可分享」剔除，
        // 与 Kotlin `BookShareHelper.resolveShareTarget` 的判定一致。
        row === null || row.filePath === null ? null : { filePath: row.filePath },
      ),
  };
  const downloadManager = new DownloadManager({
    http: ports.http,
    ...(ports.downloadConnectivity ? { connectivity: ports.downloadConnectivity } : {}),
    fs: ports.fs,
    secrets: ports.secrets,
    novels,
    downloadsDir: ports.downloadsDir,
    dao: downloadTasks,
    books: bookshelf,
    broadcaster,
    worker: {
      /**
       * Android `db.bookDao()`（`DownloadWorker.kt:332-345`）：
       *   · `getBookBySourceResource(sourceId, bookId)` 拿刚入库那本书的 id / filePath / coverUri；
       *   · `@Query("UPDATE books SET coverUri = :cover WHERE id = :id AND filePath = :filePath")`
       *     必须返回受影响行数，调用方据此判断「这本书还在原处」。
       *
       * 只走 `BookRepository` + `ports.db` 这两个已批准的落点，不碰平台 API、不绕书源信任。
       */
      covers: {
        importedBook: async (sourceId, bookId) => {
          const row = await repository.getBookBySourceResource(sourceId, bookId);
          if (row === null || row.id === undefined || row.filePath === null) return null;
          return { id: row.id, filePath: row.filePath, coverUri: row.coverUri };
        },
        async updateDownloadedCover(id, filePath, coverPath) {
          const result = await ports.db.execute(
            'UPDATE books SET "coverUri" = ? WHERE "id" = ? AND "filePath" = ?',
            [coverPath, id, filePath],
          );
          return result.rowsAffected;
        },
      } satisfies DownloadedCoverApi,
      ...(ports.resolveZLibraryChallenge ? { resolveZLibraryChallenge: ports.resolveZLibraryChallenge } : {}),
      recoverZLibraryDownload(task, excluded) {
        const source = sourceManager.getSource(task.sourceId);
        if (!(source instanceof ZLibrarySource)) return Promise.resolve(SourceResult.Error(new NetworkError('Z-Library 书源已停用')));
        const book = createSearchBook({ id: originalBookId(task.id, task.sourceId), sourceId: task.sourceId,
          title: task.title, author: task.author, format: task.format, cover: task.coverUrl });
        return source.recoverDownloadInfo(book, task.format, excluded);
      },
      ...(ports.backgroundBookDownload ? { background: ports.backgroundBookDownload } : {}),
      ...(ports.getUsableSpace ? { getUsableSpace: ports.getUsableSpace } : {}),
      ...(ports.novelImporter === undefined ? {} : { importer: ports.novelImporter }),
      async generateBook(task, temp, progress, signal) {
        const source = sourceManager.getSource(task.sourceId);
        if (source instanceof AliceSwSource) {
          await writeAliceSwEpub(source, task.downloadUrl, temp, { fs: ports.fs, progress, ...(signal ? { signal } : {}) });
          return true;
        }
        if (!generatedNovelSource(source)) return false;
        const pending = await novels.pending(task.id);
        const id = source.getEpubBookId(task.downloadUrl);
        if (pending && (pending.book.id !== id || pending.book.sourceId !== source.id)) throw new Error('章节下载信息已变更');
        const local = pending?.replace ? await repository.getBookBySourceResource(source.id, id) : null;
        if (local && !local.filePath) throw new Error('原书路径不可用，已保留原书');
        await writeSourceNovelEpub(source, task.downloadUrl, temp, {
          fs: ports.fs, http: ports.http, progress, keepReadable: true,
          ...(signal ? { signal } : {}),
          ...(pending?.chapterIds ? { chapterIds: pending.chapterIds } : {}),
          ...(local?.filePath ? { previous: local.filePath } : {}),
        });
        return true;
      },
    },
    ...(ports.log === undefined ? {} : { log: ports.log }),
  });

  // ── Android `ReadingRecordMetadata(prefs)` ──
  const recordMetadata = new ReadingRecordMetadata(ports.recordMetadataPrefs);

  // ── 收藏：Android `FavoriteRepository(getDatabase(app).favoriteDao(), comicSourceOf)`
  //    `LibraryViewModel.getAllFavoritesSync()` 的数据来源。──
  // `fs` 在 `FavoriteRepositoryOptions` 里是可选的；`exactOptionalPropertyTypes` 下
  // 用条件展开会把它带上 `undefined`，所以分开构造。
  const favorites: FavoriteRepository =
    ports.fs === undefined
      ? createFavoriteRepository({ dao: ports.favoriteDao, comicSourceOf: ports.comicSourceOf })
      : createFavoriteRepository({
          dao: ports.favoriteDao,
          comicSourceOf: ports.comicSourceOf,
          fs: ports.fs,
        });

  // ── `LibraryViewModel(application)` 的 deps 装配 ──
  const deps: LibraryViewModelDeps = {
    // Android L73 `prefs = PreferencesManager(application)`。
    // `PreferencesManager` 只有 `hasSeenWelcome()` 这样的 getter，setter 走
    // `SettingsRepository.setBoolean(key, v)` —— 键名照抄各自的实现。
    prefs: {
      hasSeenWelcome: () => prefs.hasSeenWelcome(),
      setHasSeenWelcome: (v) => settingsRepo.setBoolean('has_seen_welcome', v),
      hasConfiguredSource: () => prefs.hasConfiguredSource(),
      setHasConfiguredSource: (v) => settingsRepo.setBoolean('has_configured_source', v),
      hasImportedLocalBook: () => prefs.hasImportedLocalBook(),
      setHasImportedLocalBook: (v) => settingsRepo.setBoolean('has_imported_local_book', v),
      multiLanguageSearch: () => prefs.multiLanguageSearch(),
      setMultiLanguageSearch: (v) => settingsRepo.setBoolean('multi_language_search', v),
      multiLanguageOnlineLookup: () => prefs.multiLanguageOnlineLookup(),
      setMultiLanguageOnlineLookup: (v) => prefs.setMultiLanguageOnlineLookup(v),
      searchHistory: () => prefs.searchHistory(),
      setSearchHistory: (v) => prefs.setSearchHistory(v),
    },
    sources: {
      initialize: () => sourceManager.initialize(),
      activeSource: () => sourceManager.activeSource.value,
      availableSources: () => sourceManager.availableSources.value,
      getSource: (id: string) => sourceManager.getSource(id),
      setActiveSource: (id: string) => sourceManager.setActiveSource(id),
      // `SourceManager.activeSource` 是 `StateFlow`，订阅走它自己的 `subscribe`。
      subscribeActiveSource: (listener) => sourceManager.activeSource.subscribe(listener),
      // Kotlin L120-122 `onLoaded = { source, elapsed ->
      //   viewModelScope.launch { sourceManager.recordSourceLoad(source, elapsed) } }`。
      //
      // 这是**测速回流**的唯一落点：`SourceSearchCoordinator` 只在真正成功的抓取后
      // 回调（缓存命中 / 合流 / 取消 / 失败都不算），这里再交给 `SourceManager`
      // 做 3:1 滑动平均并写进 `SourceOrdering.speedMillis`（排序模式 SPEED 用它）。
      // 此前该端口缺省 → `libraryViewModel.ts#recordSourceLoad` 恒定 early-return，
      // iOS 上的测速永远是空表。
      //
      // 用箭头函数包一层而不是直接传方法引用：`recordSourceLoad` 内部走
      // `this.mutex` / `this._ordering`，脱离实例会丢 `this`。
      // 与 `getSource` / `setActiveSource` 一样只**转发**，不动选中的书源，
      // 也不重建 `activeSource` / `availableSources` 这两个流程（保持同一个缓存实例）。
      recordSourceLoad: (source, elapsedMillis) =>
        sourceManager.recordSourceLoad(source, elapsedMillis),
    },
    downloads: {
      downloadStates: () => new Map(broadcaster.states),
      // `DownloadProgressBroadcaster.Listener` 收 `ReadonlyMap`，端口签名要 `Map`，
      // 快照已经是新 Map，直接转发。
      subscribeDownloadStates: (listener) =>
        broadcaster.subscribe(() => listener(new Map(broadcaster.states))),
      // Android `BackupManager.restoreBackupArchive` L31 读的是 `getAllTasksSync()`；
      // TS 侧的 `DownloadTaskStore.getAllTasks()` 就是它的等价物。
      allTasks: async () => (await downloadTasks.getAllTasks()).filter((task) => task.format !== 'comic'),
      enqueueDownload: (request, referer, headers) =>
        downloadManager.enqueueDownload(request, referer, headers),
      pauseDownload: (bookId) => downloadManager.pauseDownload(bookId),
      resumeDownload: (bookId) => downloadManager.resumeDownload(bookId),
      cancelDownload: (bookId) => downloadManager.cancelDownload(bookId),
    },
    repository: {
      // `BookRepository` 的行结构（`BOOK_COLUMNS`）与 `LibraryLocalBook` 一致，
      // 泛型不同而已 —— 窄化一次即可。
      getAllBooksSync: () => repository.getAllBooksSync() as Promise<LibraryLocalBook[]>,
      getBookBySourceResource: (sourceId, bookId) =>
        repository.getBookBySourceResource(sourceId, bookId) as Promise<LibraryLocalBook | null>,
      // `FavoriteEntity` → `LibraryRecordFavorite`：后者是前者在
      // `LibraryViewModel` 侧的窄化视图，字段逐一对应（前 5 个），逐字段显式映射
      // 而不是类型断言 —— 断言会在字段漂移时静默出错。
      getAllFavoritesSync: async () =>
        (await favorites.favorites()).map((f) => ({
          sourceId: f.sourceId,
          comicId: f.comicId,
          title: f.title,
          author: f.author,
          coverUrl: f.coverUrl,
          localThumbPath: f.localThumbPath,
        })),
    },
    novels: {
      // `NovelDownloadStore` 用的是 `downloadRequest.ts` 那份 `SearchBook`（字段全可选），
      // `LibraryViewModel` 要 `source/searchBook.ts` 那份（部分必填）。两份结构等价，
      // 用既有的 `createSearchBook()` 工厂做规范化（它就是为这个转换存在的）。
      baseline: async (sourceId, bookId) => {
        const raw = await novels.baseline(sourceId, bookId);
        if (raw === null) return null;
        // `exactOptionalPropertyTypes`：`createSearchBook` 的可选参数不能显式传
        // `undefined`，所以只传确实有值的字段（与它内部的 `?? null` 缺省等价）。
        return createSearchBook({
          id: raw.id,
          sourceId: raw.sourceId,
          title: raw.title,
          author: raw.author,
          cover: raw.cover ?? null,
          description: raw.description ?? null,
          format: raw.format ?? 'epub',
          language: raw.language ?? null,
          comicId: raw.comicId ?? null,
          size: raw.size ?? null,
          downloadUrl: raw.downloadUrl ?? null,
          eapiId: raw.eapiId ?? null,
          eapiHash: raw.eapiHash ?? null,
          // `novelInfo` 在两份 `SearchBook` 里来自不同模块（`downloadRequest` 的
          // 小说版 vs `source/novelInfo`），结构不同 —— 基线记录不需要它，置 null。
          novelInfo: null,
        });
      },
    },
    recordMetadata,
  };
  // 可选端口：`exactOptionalPropertyTypes` 下不能靠条件展开（会带上 `undefined`），
  // 只能在确认有值时逐个赋值。
  if (ports.registerBuiltinSources !== undefined) {
    deps.registerBuiltinSources = ports.registerBuiltinSources;
  }
  if (ports.keywordObserve !== undefined) deps.keywordObserve = ports.keywordObserve;
  if (ports.warmComicPage !== undefined) deps.warmComicPage = ports.warmComicPage;
  if (ports.zlibraryNodeDomain !== undefined) {
    deps.zlibraryNodeDomain = ports.zlibraryNodeDomain;
  }
  if (ports.isZLibrarySource !== undefined) {
    deps.isZLibrarySource = ports.isZLibrarySource;
  }
  if (ports.sourceLog !== undefined) deps.sourceLog = ports.sourceLog;
  if (ports.log !== undefined) deps.log = ports.log;
  if (ports.toast !== undefined) deps.toast = ports.toast;

  const viewModel = new LibraryViewModel(deps);
  return {
    viewModel,
    createSearchSession: () => new LibraryViewModel(deps),
    sourceManager,
    downloadManager,
    repository,
    favorites,
    prefs,
    recordMetadata,
    broadcaster,
    downloadTasks,
  };
}

/**
 * 装配并注册到 `libraryRuntime`，返回 runtime —— 宿主（App 启动处）一行即可接上。
 *
 * ⚠️ Android 的 `SourceManager` 需要 `initialize()` 才会加载持久化的书源状态
 * （`LibraryScreen` 的 `LaunchedEffect` 驱动）。这里**不**自动 initialize：
 * 由调用方按 UI 生命周期决定，避免在模块加载期就发起 IO。
 */
export function installLibraryRuntime(ports: LibraryAssemblyPorts): LibraryRuntime {
  const assembly = createLibraryAssembly(ports);
  const searchSessions = new Set<LibraryViewModel>();
  // Source management replaces the library page. Its searches still live in the
  // runtime (including suspended routes), so observe removals here, not in the UI.
  let available = assembly.sourceManager.availableSources.value;
  const stopAvailability = assembly.sourceManager.availableSources.subscribe((next) => {
    const retained = new Set(next);
    for (const source of available) {
      if (retained.has(source)) continue;
      assembly.viewModel.invalidateSearchSource(source);
      for (const session of searchSessions) session.invalidateSearchSource(source);
    }
    available = next;
  });
  const createSearchSession = (): LibraryViewModel => {
    const viewModel = assembly.createSearchSession();
    searchSessions.add(viewModel);
    return viewModel;
  };
  const runtime: LibraryRuntime = {
    viewModel: assembly.viewModel,
    createSearchSession,
    disposeSearchSession: (viewModel) => {
      if (!searchSessions.delete(viewModel)) return;
      viewModel.dispose(true);
    },
    sourceManager: assembly.sourceManager,
    favorites: assembly.favorites,
    novelDownloads: assembly.downloadManager,
    dispose: () => {
      stopAvailability();
      for (const viewModel of searchSessions) viewModel.dispose(true);
      searchSessions.clear();
      assembly.viewModel.dispose();
      assembly.downloadManager.dispose();
    },
    comicDownloads: null,
    shareHelper: null,
  };
  if (ports.openSourceLogin) runtime.openZLibraryLoginDialog = ports.openSourceLogin;
  setLibraryRuntime(runtime);
  registerBookRepositoryDefaults({ withDeletionDownloads: createBookDeletionDownloadGuard(getLibraryRuntime) });
  return runtime;
}
