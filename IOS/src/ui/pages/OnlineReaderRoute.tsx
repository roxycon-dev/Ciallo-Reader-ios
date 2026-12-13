import { useEffect, useMemo, useRef, useState } from 'react';
import { getAppLanguage, tr } from '@core/i18n';
import { BookNotFound } from '@core/source/sourceException';
import {
  getOnlineReaderTarget,
  type OnlineReaderTarget,
} from '@core/reader/onlineReaderSession';
import { setComicDetailTarget } from '@core/comic/comicChapters';
import { getLibraryRuntime } from '@core/library/libraryRuntime';
import { ComicSource } from '@core/source/comicSource';
import type { ComicChapter } from '@core/source/comicChapter';
import { getPlatform } from '@platform/index';
import { useAppStore } from '@ui/state/appStore';
import { COMIC_MAX_IMAGE_BYTES, OnlineComicReaderPage } from './ComicReaderOnlinePage';
import { requestSourceMedia } from '@platform/sourceMediaHttp';
import { NovelReaderScreen } from './NovelReaderOnlinePage';
import { JsImageProcessor } from '@core/source/js/jsImageProcessor';
import { JsComicSource } from '@core/source/js/jsComicSource';
import { ProductionComicSurface } from './ProductionComicSurface';
import { normalizeImage, MhttuImageDecryptor } from '@core/library/libraryImageBytes';
import { createWebCrypto } from '@platform/web/webCrypto';
import { useReadingStatistics } from '@ui/hooks/useReadingStatistics';
import {
  createOnlineListeningContinuation,
  onlineNovelListeningBookKey,
  type OnlineListeningContinuation,
} from '@ui/reader/onlineListeningContinuation';
import { getListeningManager } from '@ui/reader/listeningHost';
import {
  createSettingsRepository,
  type SettingsRepository,
} from '@core/settings/settingsRepository';

/**
 * 在线小说「已装载正文」—— Kotlin `OnlineNovelChapterState.page: OnlineNovelPage?`
 * (`chapter` + `text` + `direction`)。正文与章节身份必须同生共死，所以建模成一个
 * 不可分的值：换章时**不**清空它，只有新正文成功才整体替换（Kotlin
 * `LibraryViewModel.kt:385-389`）；失败时原样保留（L397-402）。
 */
interface LoadedBody {
  /** `null` = 还没有任何一章成功装载过（冷启动 / 首章加载中 / 首章失败）。 */
  readonly chapterId: string | null;
  readonly text: string;
}

const EMPTY_BODY: LoadedBody = { chapterId: null, text: '' };

function enabledReaderSource(request: OnlineReaderTarget | null): ComicSource | null {
  const manager = getLibraryRuntime()?.sourceManager;
  if (!request || !manager?.isSourceEnabled(request.target.sourceId)) return null;
  const source = manager.getSource(request.target.sourceId);
  return source instanceof ComicSource ? source : null;
}

/** Production route: source methods supply actual chapters; no demo data. */
export function OnlineReaderRoute({ textMode = false }: { textMode?: boolean }) {
  const [request] = useState(getOnlineReaderTarget);
  // A null target means the reader dismissed a failed request and is
  // staying on the already loaded body. No source call should be issued.
  const [requestedIndex, setRequestedIndex] = useState<number | null>(() =>
    Math.max(0, request?.chapters.findIndex((chapter) => chapter.id === request.chapterId) ?? 0),
  );
  const [retry, setRetry] = useState(0);
  /**
   * 当前**已装载正文**及其归属章节 —— 正文与章节 id 存在同一个对象里，所以永远
   * 不会出现「新正文 + 旧身份」或「旧正文 + 新批注桶」的中间帧。`chapterId === null`
   * 表示还没有任何成功的一章（正文为空，走整屏加载 / 整屏失败）。
   *
   * 只有 textMode 用它：漫画分支（`OnlineComicReaderPage`）继续走原来的
   * `content` / `loadedId`，一个字节的行为都不改（见下方 effect 的 else 分支）。
   */
  const [body, setBody] = useState<LoadedBody>(EMPTY_BODY);
  const [content, setContent] = useState<{
    text: string;
    urls: string[];
    headers: Record<string, Record<string, string>>;
  }>({ text: '', urls: [], headers: {} });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [loadedId, setLoadedId] = useState<string | null>(null);
  const loadToken = useRef(0);
  const goBack = useAppStore((state) => state.goBack);
  /** **请求目标**（Kotlin `state.requested`）：换章 / 失败后它都会变，正文不一定变。 */
  const chapter = requestedIndex === null ? null : request?.chapters[requestedIndex] ?? null;
  const source = enabledReaderSource(request);
  const title = request?.target.book?.title ?? '在线阅读';
  /**
   * **已显示**正文所属的章节 —— 与 `chapter`（正在请求的章节）是两个身份。
   *
   * Kotlin `LibraryViewModel.kt:359-373` 换章时只把 `requested` 换成新章，`page`
   * 仍是旧的；`SourceResult.Error` 分支（L397-402）更是 `pending.copy(loading = false,
   * error = …)` —— `page = previous.page` 原样保留。所以正文、章节标题、批注桶
   * （`page.chapter.id`）与 TTS 作用域都跟着正文身份走，只有新正文真的取到
   * （L385-389 `page = OnlineNovelPage(chapter, …)`）才切过去。
   */
  const displayedChapter =
    request === null || body.chapterId === null
      ? null
      : (request.chapters.find((item) => item.id === body.chapterId) ?? null);
  const displayedText = displayedChapter === null ? '' : body.text;
  // 两分支各自的「已装载身份」：小说看 `body.chapterId`（正文与身份同体），漫画沿用
  // 原来的 `loadedId`（行为一个字节都不改）。
  const shownId = textMode ? body.chapterId : loadedId;
  /**
   * 翻章边界跟着**已显示**的那一章算。
   *
   * Kotlin `MainActivity.kt:2001-2015`：
   * `val novelChapter = chapterState.page?.chapter ?: chapterState.requested`，
   * `idx = chapters.indexOfFirst { it.id == novelChapter?.id }` —— 正文本身份优先，
   * 还没有正文时才回落到请求目标。因此「换章失败后」翻章键仍以旧章为基准
   * （重试之外还能直接翻走），而「冷启动」时按请求目标就能正确给出边界。
   */
  const navChapter = (textMode ? displayedChapter : null) ?? chapter;
  const navIndex =
    request === null || navChapter === null
      ? -1
      : request.chapters.findIndex((item) => item.id === navChapter.id);
  /**
   * 「屏幕上还没有这次请求的正文」。
   *
   * `error !== null` 时必须是 `false`：Kotlin 失败分支写入的是
   * `pending.copy(loading = false, error = …)`（`LibraryViewModel.kt:397-402`），
   * 于是 `canNext/canPrevious` 重新可用、提示从「正在准备章节」换成可重试的错误。
   * 若这里继续返回 `true`，失败后翻章键会永久禁用、提示永远停在 loading 形态。
   */
  const loadingCurrent =
    loading || (error === null && chapter !== null && shownId !== chapter.id);
  /**
   * 阅读统计的**身份**：在线书没有 `bookId`，所以「`bookId = null` + 书名」就是唯一的
   * 持久化键 —— 与本地阅读器写的是同一份统计（`ReadingStatisticsWriter` →
   * `BookRepository.addReadingTime`，经 `@ui/hooks/useReadingStatistics`）。
   *
   * Kotlin 把这两件事拆在两个地方取值，而 `useReadingStatistics` 只有一个 `title`：
   *   · 计时器（Kotlin `NovelReaderScreen.kt:95-100`
   *     `ReadingTimerEffect(bookId = null, bookTitle = bookTitle ?: "在线小说", …)`）
   *     取的是**书名**，跨章稳定 → 一次连续阅读只写一条 `ReadingSession`；
   *   · 记录身份（Kotlin `MainActivity.kt:2028-2031`
   *     `recordTime(seconds, comicBook?.title ?: novelChapter?.title, comicBook)`）
   *     在书名为空时回落到**章节标题**。
   *
   * 这里取稳定值（书名 → `'在线阅读'`）：会话连续性与「同一条记录」优先。代价只有一个 ——
   * 目标里没有书名元数据时，记录标题是 `'在线阅读'` 而不是章节标题（Kotlin 那个分支的
   * 标签差异，不丢时长）。
   */
  const statisticsTitle = request?.target.book?.title ?? '在线阅读';
  useReadingStatistics({
    bookId: null,
    title: statisticsTitle,
    onlineBook: request?.target.book ?? null,
    /**
     * Kotlin `ReadingTimerEffect`（`ui/ReadingTimerEffect.kt:36-127`）在阅读器**整个
     * 生命周期**里计时：只受「App 前台（ON_START~ON_STOP）+ 屏幕亮着」门控，
     * 完全不看 `state.loading` / `state.error`（在线阅读器的实参是
     * `bookId = null, bookTitle = bookTitle ?: "在线小说"`）。
     *
     * 这里此前多加了「已装载完 + 无错误」两个门，于是首章加载中、换章等待中、错误态
     * 下的阅读时长一律不记；更糟的是门一开一合就 `stop()` 一次，把一次连续阅读拆成
     * 多段 `ReadingSession`（统计页的「时段明细」会凭空多出若干条）。
     */
    enabled: request !== null,
  });

  useEffect(() => {
    if (requestedIndex === null) return;
    const token = ++loadToken.current;
    let cancelled = false;
    void (async () => {
      if (chapter === null) throw new Error('无法读取章节，请返回目录重新选择。');
      // 书源缺失是**另一条**错误，文案也不一样 —— Kotlin `LibraryViewModel.kt:367-374`
      // 在发请求前就写好 `error = if (source == null) tr("当前书源不可用") else null`：
      // 目录选择还在，只是这本书的源被停用/删掉了。两者都只写 `error`，
      // 不动已装载正文（见下方 catch 的注释）。
      if (!source || enabledReaderSource(request) !== source) throw new Error(tr('当前书源不可用'));
      if (chapter.external) throw new Error('该章节为站外链接，请从目录打开原站。');
      if (textMode) {
        const result = await source.getChapterText(chapter.id);
        if (result.kind === 'error') throw result.exception;
        // 空正文是**成功**的一种：Kotlin 的成功分支无条件写
        // `page = OnlineNovelPage(chapter, result.data, direction)`
        // （`LibraryViewModel.kt:385-389`，没有非空校验），随后
        // `NovelReaderScreen.kt:449` 的 `if (paragraphs.isEmpty()) item("empty") { Text(tr("本章没有内容")) }`
        // 才把它显示成「本章没有内容」。若在这里抛错，那句 Kotlin 已有的空态文案
        // 在路由上永远不可达，空章会变成一条「取文失败」的胶囊提示或整屏失败 ——
        // 用户在目录里点到一个空章时会以为源坏了。
        // 正文 + 身份一次提交：`displayedChapter` 读的 `body.chapterId` 与这段文字
        // 出自同一次成功请求，绝不可能是「旧身份配新正文」。
        if (!cancelled && token === loadToken.current)
          setBody({ chapterId: chapter.id, text: result.data });
      } else {
        const result = await source.getChapterImages(chapter.id);
        if (result.kind === 'error') throw result.exception;
        if (result.data.length === 0) throw new Error('该章节返回了空图片列表，请重试或更换书源。');
        if (cancelled || token !== loadToken.current) return;
        if (enabledReaderSource(request) !== source) throw new Error(tr('当前书源不可用'));
        const headers = await source.getChapterImageHeaders(chapter.id, result.data);
        if (!cancelled && token === loadToken.current)
          setContent({ text: '', urls: result.data, headers });
      }
      if (!cancelled && token === loadToken.current) {
        if (!textMode) setLoadedId(chapter.id);
        setError(null);
      }
    })()
      .catch((reason: unknown) => {
        if (!cancelled && token === loadToken.current) {
          // The shared source transport maps every HTTP 404 to BookNotFound, even for a single chapter.
          const message = textMode && reason instanceof BookNotFound
            ? (getAppLanguage() === 'en' ? 'Could not load this chapter. Try again.' : '这一章加载失败，可重试')
            : reason instanceof Error ? reason.message : '章节加载失败';
          setError(message);
          // 小说：**不动** `body` / `loadedId` —— Kotlin 失败分支用的是
          // `pending.copy(loading = false, error = …)`，`page` 仍是上一次成功的正文，
          // 阅读器因此还能继续读、继续选中批注、继续朗读同一章。
          // 漫画：维持原有行为（旧的 `loadedId` 置为目标章，配合 key 重挂载）。
          if (!textMode) setLoadedId(chapter?.id ?? null);
        }
      })
      .finally(() => {
        if (!cancelled && token === loadToken.current) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [chapter, source, textMode, retry, requestedIndex, request]);

  const pipelineDeps = useMemo(
    () => ({
      /**
       * Android 1.6.9 `OnlineComicReaderScreen.kt:320-323`：
       * `if (original.headers.names().none { it.equals("Cookie", ignoreCase = true) }) {
       *      val cookie = JsCookieJar.cookieHeader(context, original.url.toString())
       *      if (cookie.isNotBlank()) builder.header("Cookie", cookie) }`
       *
       * iOS 侧同一份能力来自**本源**那个 jar —— `jsSourceAssembly.ts:90-120` 已经按
       * `js_source_data.<sourceKey>` + `JsCookieJar.open` 打开了它，并由
       * `JsComicSource.mediaCookieHeader` 透出。这里只转发读取，**不**新建 jar、
       * 也不回落任何全局 jar：拿不到源就是 `undefined`，管道按无 cookie 处理。
       */
      ...(source instanceof JsComicSource
        ? { cookieHeader: (url: string) => source.mediaCookieHeader(url) }
        : {}),
      hasJsTransform: JsImageProcessor.hasTransform,
      transformJsImage: JsImageProcessor.transform,
      normalizeImage,
      isEncryptedHost: MhttuImageDecryptor.isEncryptedHost,
      decryptIfNeeded: (bytes: Uint8Array) => MhttuImageDecryptor.decryptIfNeeded(bytes, createWebCrypto()),
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (init?.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        const headers = new Headers(init?.headers);
        if (init?.referrer && /^https?:\/\//i.test(init.referrer) && !headers.has('referer')) {
          headers.set('Referer', init.referrer);
        }
        const response = await requestSourceMedia(getPlatform().http, {
          url,
          method: 'GET',
          headers: Object.fromEntries(headers.entries()),
          timeoutMs: 30_000,
          maxResponseBytes: COMIC_MAX_IMAGE_BYTES,
          ...(init?.signal ? { signal: init.signal } : {}),
        });
        if (init?.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        return new Response(response.body as Uint8Array<ArrayBuffer>, {
          status: response.status,
          headers: response.headers,
        });
      }) as typeof fetch,
    }),
    [source],
  );
  const back = (): void => {
    if (request) setComicDetailTarget(request.target);
    goBack('comicChapters');
  };
  /**
   * 只换「请求目标」，**不碰**已装载正文。Kotlin `loadChapterText`（L358-373）在
   * 请求发起时就只改 `requested` / `loading`，`page` 留到成功分支才换 —— 因此旧正文
   * （以及它的标题、批注桶、朗读作用域）在等待期间一直是可读的。
   */
  const jump = (next: number): void => {
    if (request === null || next < 0 || next >= request.chapters.length) return;
    setLoading(true);
    setError(null);
    // 漫画分支保持原样（清图 + `key` 重挂载）；小说分支保留旧正文，见上方注释。
    if (!textMode) setContent({ text: '', urls: [], headers: {} });
    // After a failure the navigation controls still refer to the displayed
    // chapter. Pressing next/previous again may target the same failed id.
    if (textMode && next === requestedIndex) setRetry((value) => value + 1);
    setRequestedIndex(next);
  };
  const returnToLoaded = (): void => {
    if (displayedChapter === null) {
      back();
      return;
    }
    setRequestedIndex(null);
    setError(null);
    setLoading(false);
  };
  /**
   * Kotlin `MainActivity.kt:2017 onRetry = { chapterState.requested?.let(::loadChapterText) }`
   * —— 重试的是**请求目标**（`chapter`）那一章；正文身份不动，所以失败后点重试仍会
   * 重新拉同一章，成功时才整体换成它。`retry` 同时作为请求代次传给页面，供它把
   * 500ms 延迟提示重新计时（同一章重试不会复用上一次已浮出的提示）。
   */
  const retryLoad = (): void => {
    setLoading(true);
    setError(null);
    setRetry((value) => value + 1);
  };

  if (textMode)
    return (
      <NovelOnlineListeningRoute
        source={source instanceof ComicSource ? source : null}
        request={request}
        navIndex={navIndex}
        chapter={displayedChapter}
        requestedChapter={chapter}
        title={title}
        text={displayedText}
        // Kotlin `page != null` —— 正文身份存在即已装载（空章也算）。
        bodyLoaded={body.chapterId !== null}
        loadingCurrent={loadingCurrent}
        requestGeneration={retry}
        error={error}
        retryLoad={retryLoad}
        returnToLoaded={returnToLoaded}
        jump={jump}
        back={back}
      />
    );

  const index = requestedIndex ?? 0;
  return (
    <OnlineComicReaderPage
      key={chapter?.id ?? 'missing'}
      readerSurface={ProductionComicSurface}
      title={chapter?.title ?? title}
      bookTitle={title}
      bookKey={request === null ? null : `${request.target.sourceId}::${request.target.comicId}`}
      imageUrls={loadingCurrent ? [] : content.urls}
      imageHeaders={content.headers}
      loading={loadingCurrent}
      error={error}
      onBack={back}
      onRetry={retryLoad}
      chapters={request?.chapters ?? []}
      currentChapterIndex={index}
      initialPage={request !== null && chapter?.id === request.chapterId ? request.initialPage : 0}
      onJumpToChapter={jump}
      onPrevChapter={index > 0 ? () => jump(index - 1) : null}
      onNextChapter={index + 1 < (request?.chapters.length ?? 0) ? () => jump(index + 1) : null}
      resolveImage={source instanceof ComicSource ? (url) => source.resolveChapterImage(url) : null}
      resolveImageHeaders={
        source instanceof ComicSource ? (url) => source.getResolvedHeaders(url) : null
      }
      pipelineDeps={pipelineDeps}
      onPageChanged={(page, count, finished) => {
        if (request === null || chapter === null || loadingCurrent || error !== null) return;
        void getLibraryRuntime()
          ?.favorites?.saveProgress(
            request.target.sourceId,
            request.target.comicId,
            chapter.id,
            index,
            page,
            count,
            finished,
          )
          .catch((reason: unknown) => console.warn('[reader] 阅读进度保存失败', reason));
      }}
    />
  );
}

/* ══════════════════════════════════════════════════════════════════════════════
   在线小说听书接线 —— `MainActivity.kt:2004-2012` 的六个实参
   ══════════════════════════════════════════════════════════════════════════════ */

/**
 * `NovelReaderScreen` 的听书实参在 Kotlin 里是这样来的（`MainActivity.kt:2004-2012`）：
 * ```kotlin
 * listeningBookKey = comicBook?.let { "online:${it.sourceId}:${it.id}" } ?: "online:$librarySessionId",
 * ttsManager       = viewModel.ttsManager,
 * listeningContinuation = libraryViewModel.onlineListeningContinuation(comicBook),
 * onOpenListeningChapter = { id -> chapters.firstOrNull { it.id == id }?.let(libraryViewModel::loadChapterText) },
 * prefs            = viewModel.prefs,
 * ```
 *
 * 这里逐条对齐，且**只在 textMode 分支挂载**：漫画分支（`OnlineComicReaderPage`）一个
 * prop 都不加，听书管理器也完全不碰（Kotlin 的 `comic_reader_online` 同样没有 TTS 实参）。
 *
 * 三处只有读原文才会注意到的细节
 * ──────────────────────────────
 * 1. **`listeningBookKey` 必须是「源 + 书 id」，不是书名**。页面自己会回落成
 *    `online:${bookTitle}`（`NovelReaderOnlinePage.onlineListeningBookKey`），但同名
 *    不同书会因此互认成「同一本书在播」。Kotlin 规范键是
 *    `"online:${sourceId}:${id}"`，所以这里显式覆盖。
 * 2. **续章器每次换书 / 换源就重建**。Kotlin 在 composable 作用域里每次重组都重取
 *    `libraryViewModel.onlineListeningContinuation(comicBook)`；iOS 的续章器会被
 *    `TtsManager` 长期持有，所以必须显式 `invalidate()` 旧的（否则它还会按旧目录续章），
 *    并把新的交给 `play`。
 * 3. **`onOpenListeningChapter` 只负责把阅读器跟过去**。真正的续章正文由续章器自己
 *    从同一份「阅读器 loader」取（书源缓存 + 认证头），这里再调一次 `jump` 只是为了
 *    让屏幕上的正文换成朗读正在读的那一章 —— 两者读的是同一章，因此第二次命中缓存。
 */
function NovelOnlineListeningRoute(props: {
  readonly source: ComicSource | null;
  readonly request: OnlineReaderTarget | null;
  /** 已显示章节在目录里的下标（`navChapter`），无正文时回落到请求目标；`-1` = 找不到。 */
  readonly navIndex: number;
  readonly chapter: ComicChapter | null;
  readonly requestedChapter: ComicChapter | null;
  readonly title: string;
  readonly text: string;
  /**
   * Kotlin `page != null`（`pane != null`）—— 路由的 `body.chapterId !== null`。
   *
   * 不能拿「正文有段落」当判据：Kotlin 的成功分支不校验正文非空
   * （`LibraryViewModel.kt:385-389`），空章一样是 `page != null`，正文里由
   * `NovelReaderScreen.kt:449` 显示「本章没有内容」，翻章键照旧可用。
   */
  readonly bodyLoaded: boolean;
  readonly loadingCurrent: boolean;
  /** 请求代次（`retry` 计数）—— 只用于页面重算 500ms 延迟提示。 */
  readonly requestGeneration: number;
  readonly error: string | null;
  readonly retryLoad: () => void;
  readonly returnToLoaded: () => void;
  readonly jump: (next: number) => void;
  readonly back: () => void;
}) {
  const {
    source,
    request,
    navIndex,
    chapter,
    requestedChapter,
    title,
    text,
    bodyLoaded,
    loadingCurrent,
    error,
  } = props;
  // `viewModel.ttsManager` / `viewModel.prefs` —— 进程内单例，与本地阅读器共享同一个播放器。
  const manager = getListeningManager();
  const [prefs, setPrefs] = useState<ListeningPrefs>(FALLBACK_PREFS);

  useEffect(() => {
    let cancelled = false;
    void readListeningPrefs().then((next) => {
      if (!cancelled) setPrefs(next);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Kotlin `comicBook?.let { "online:${it.sourceId}:${it.id}" } ?: "online:$librarySessionId"`.
  // 目标缺失时回落到 `online:0`（= 当前没有可归属的在线书，`ownsListening` 恒 false）。
  const listeningBookKey =
    request === null
      ? 'online:0'
      : onlineNovelListeningBookKey(request.target.sourceId, request.target.comicId);

  /**
   * 续章器：`libraryViewModel.onlineListeningContinuation(comicBook)`（L341-355）。
   *
   * 目录由 `request.chapters` 提供（`setOnlineReaderTarget` 已按 `order` 排序）。
   * `load` 用的是**阅读器同一个** `source.getChapterText`：认证头 / cookie /
   * 书源自带的有界正文缓存（`AutoNovelSource.texts` 的 4MiB `LruCache` 等）全在这一层。
   * 因此这里**不**再叠一层「当前章正文」旁路 —— 去重交给书源缓存本身，
   * 续章既不会另发一次裸请求，也不会绕开认证与缓存。
   *
   * 依赖**只含书身份**（`request` / `source` / `bookKey`）：`TtsManager` 会把 loader
   * 存成 `nextChapter` 长期持有（`ttsManager.ts:501`），章末才调它。若把 `text` /
   * `chapter.id` 放进依赖，朗读跟随翻章（`onOpenListeningChapter` → `jump`）就会重建
   * 续章器并把管理器手里那份 abort 掉 —— 到章末它抛 `CancelledError`，
   * `awaitingChapter` 仍为 true，于是被报成「下一章加载失败」并停播。
   */
  const listening = useMemo(() => {
    if (!(source instanceof ComicSource) || request === null) return null;
    return createOnlineListeningContinuation({
      sourceId: request.target.sourceId,
      bookKey: listeningBookKey,
      chapters: request.chapters.map((it) => ({ id: it.id, title: it.title })),
      load: async (target) => {
        // The player can retain this loader after the source was disabled or replaced.
        if (enabledReaderSource(request) !== source) throw new Error(tr('当前书源不可用'));
        const result = await source.getChapterText(target.id);
        // Kotlin `is SourceResult.Error -> throw text.exception`：交给 `TtsManager`
        // 的 catch 分支转成「下一章加载失败」。
        if (result.kind === 'error') throw result.exception;
        return result.data;
      },
      // 归属校验读**实时**管理器：退出阅读器 / 停播后旧请求不得再提交。
      isCurrent: () => manager.get().chapter !== null,
    });
  }, [listeningBookKey, manager, request, source]);

  /**
   * 续章器被 `TtsManager` 长期持有（`ttsManager.ts:501` 把 loader 存成 `nextChapter`），
   * 所以每换一次书 / 源就要把旧的作废：否则旧续章器还会按旧目录续章，
   * 结果带着旧 `bookKey` 混进新的播放状态。
   */
  const continuationRef = useRef<OnlineListeningContinuation | null>(null);
  useEffect(() => {
    const previous = continuationRef.current;
    continuationRef.current = listening;
    if (previous !== null && previous !== listening) previous.invalidate();
    return () => {
      // 离开路由：在途续章一律作废（Kotlin `onCleared` / `nextChapterJob?.cancel()`）。
      if (listening !== null) listening.invalidate();
    };
  }, [listening]);

  /**
   * Kotlin `page != null`（`pane != null`）—— 「已装载」**不等于**「正文切出至少一段」。
   * `body.chapterId` 是正文身份本身，所以它是这个判据的唯一可靠来源：空章也算已装载，
   * 页面据此渲染「本章没有内容」+ 可用的翻章键，而不是冷启动整屏态
   * （Kotlin `NovelReaderScreen.kt:449` 的 `item("empty")` 与 `L450-460` 的 `item("nav")`
   * 都在 `page != null` 的正文里）。
   */
  return (
    <NovelReaderScreen
      bookTitle={title}
      chapter={chapter}
      requestedChapter={requestedChapter}
      text={text}
      bodyLoaded={bodyLoaded}
      allowPositionHistory={request !== null && prefs.allowPositionHistory}
      loading={loadingCurrent}
      error={error}
      hasPrevChapter={navIndex > 0}
      hasNextChapter={navIndex >= 0 && navIndex + 1 < (request?.chapters.length ?? 0)}
      onBack={props.back}
      onRetry={props.retryLoad}
      onReturnToLoaded={props.returnToLoaded}
      {...(request === null ? {} : {
        catalog: { chapters: request.chapters, currentIndex: navIndex, onSelect: props.jump },
      })}
      onLoadPrev={() => {
        if (navIndex > 0) props.jump(navIndex - 1);
      }}
      onLoadNext={() => {
        if (navIndex >= 0 && navIndex + 1 < (request?.chapters.length ?? 0))
          props.jump(navIndex + 1);
      }}
      listeningBookKey={listeningBookKey}
      listeningManager={manager}
      prefs={prefs}
      {...(listening === null ? {} : { listeningContinuation: listening.continuation })}
      onOpenListeningChapter={(chapterId) => {
        // Kotlin `chapters.firstOrNull { it.id == id }?.let(::loadChapterText)`.
        const target = request?.chapters.findIndex((it) => it.id === chapterId) ?? -1;
        if (target >= 0) props.jump(target);
      }}
      onSpeedChange={(speed) => void writeListeningPref('tts_speed', speed)}
      onPitchChange={(pitch) => void writeListeningPref('tts_pitch', pitch)}
    />
  );
}

/** Kotlin `PreferencesManager` 里听书用到的三个值。 */
interface ListeningPrefs {
  readonly ttsSpeed: number;
  readonly ttsPitch: number;
  readonly firstLineIndent: boolean;
  readonly allowPositionHistory: boolean;
}

/** `PreferencesManager` 默认值（`settingsRepository.ts:24` / `:51-52`）。 */
const FALLBACK_PREFS: ListeningPrefs = {
  ttsSpeed: 1, ttsPitch: 1, firstLineIndent: true,
  // Do not read or write any history while the privacy preference is unknown.
  allowPositionHistory: false,
};

/** 与 `ReaderPage.getPrefsRepo` 同款：首次读取时才建，失败即回落默认值。 */
let routePrefs: SettingsRepository | null = null;
let routePrefsFailed = false;

function prefsRepository(): SettingsRepository | null {
  if (routePrefs !== null) return routePrefs;
  if (routePrefsFailed) return null;
  try {
    routePrefs = createSettingsRepository(getPlatform().db);
  } catch {
    routePrefsFailed = true;
    return null;
  }
  return routePrefs;
}

async function readListeningPrefs(): Promise<ListeningPrefs> {
  const prefs = prefsRepository();
  if (prefs === null) return FALLBACK_PREFS;
  try {
    const [ttsSpeed, ttsPitch, firstLineIndent, incognito] = await Promise.all([
      prefs.getFloat('tts_speed', FALLBACK_PREFS.ttsSpeed),
      prefs.getFloat('tts_pitch', FALLBACK_PREFS.ttsPitch),
      prefs.getBoolean('first_line_indent', FALLBACK_PREFS.firstLineIndent),
      prefs.getBoolean('incognito_browsing_enabled', false),
    ]);
    return { ttsSpeed, ttsPitch, firstLineIndent, allowPositionHistory: incognito === false };
  } catch {
    return FALLBACK_PREFS;
  }
}

/** 面板改语速 / 音调时落盘（Kotlin 面板直接写 `PreferencesManager`）。 */
async function writeListeningPref(
  key: 'tts_speed' | 'tts_pitch',
  value: number,
): Promise<void> {
  try {
    await prefsRepository()?.setFloat(key, value);
  } catch {
    // 落盘失败与 Kotlin `SharedPreferences.apply()` 失败同样静默（下次读回落旧值）。
  }
}
