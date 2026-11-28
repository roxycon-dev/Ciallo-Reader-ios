/**
 * `LibraryViewModel.onlineListeningContinuation`（`LibraryViewModel.kt:341-355`）→ 在线小说续章加载器。
 *
 * Kotlin 原文（`MainActivity.kt:2004-2012` 是唯一的实参现场）：
 * ```kotlin
 * internal fun onlineListeningContinuation(book: SearchBook?):
 *     (suspend (ListeningChapter) -> ListeningChapter?)? {
 *     val source = sourceManager.availableSources.value
 *         .firstOrNull { it.id == book?.sourceId } as? ComicSource ?: return null
 *     val chapters = _comicChapters.value
 *     return { previous ->
 *         val index = chapters.indexOfFirst { it.id == previous.chapterKey }
 *         val next = chapters.getOrNull(index + 1)?.takeIf { index >= 0 }
 *         if (next == null) null else when (val text = source.getChapterText(next.id)) {
 *             is SourceResult.Error -> throw text.exception
 *             is SourceResult.Success -> ListeningChapter(
 *                 previous.bookKey, next.id, previous.bookTitle, next.title,
 *                 com.example.data.spokenParagraphs(text.data))
 *         }
 *     }
 * }
 * ```
 *
 * 与本地续章器（`./localListeningContinuation`）的三处**结构性差异**，全是这条在线路径独有的：
 * ────────────────────────────────────────────────────────────────────────────
 * 1. **`chapterKey` 是书源章节 id，不是逻辑下标**。`NovelReaderScreen.kt:143` 建章时
 *    `ListeningChapter(listeningBookKey, it.chapter.id, …)`，所以续章只能拿
 *    `previous.chapterKey` 去**目录里按 id 找位**（Kotlin `indexOfFirst`），
 *    再取 `index + 1`。找不到（`index == -1`）时 Kotlin 的
 *    `getOrNull(index + 1)` 会取到 `chapters[0]`，因此必须有 `takeIf { index >= 0 }`
 *    把「找不到」变成 `null`（= 读完了），否则会从第一章重新开口。
 * 2. **不做 `formatNovelReadingText`**。本地路径先缩进再切段（`MainViewModel.kt:631`），
 *    在线路径直接 `spokenParagraphs(text.data)`。这与渲染侧一致：`NovelReaderScreen.kt:144`
 *    的高亮段落也是 `spokenParagraphs(it.text)`（**未缩进**）。这里若擅自缩进，
 *    `SpokenParagraph.start/end` 会整体后移 2 字，朗读高亮整段错位。
 * 3. **正文由书源自带的有界缓存供给**。`ComicSource.getChapterText` 在
 *    `AutoNovelSource` 等实现里就是 `LruCache<String,String>(4MiB)` 的入口
 *    （`autoNovelSource.ts:381-400`）；续章因此必须走**注入的 loader**（阅读器同一个
 *    `source.getChapterText`），不能自己另发一次裸 HTTP —— 那会绕开认证头、
 *    cookie 与这份缓存，也会和阅读器自己的请求重复打同一章。
 *
 * 竞态口径（与 Kotlin `nextChapterJob?.cancel()` 对齐）
 * ────────────────────────────────────────────────────
 * Kotlin 靠协程取消作废在途续章：`cancelSpeech()` / 重新 `play()` 会 `cancel()` 掉
 * 旧 Job，`TtsManager.advance()` 随后静默丢弃结果（`ttsManager.ts:1197/1205/1222` 的
 * `awaitingChapter` 闸门是第二道）。iOS 这里没有 Job，所以：
 *   · `signal`（`AbortSignal`）+ `isCurrent()` 在 **await 前后各查一次**；
 *   · 作废时抛 `OnlineListeningCancelledError`，**不返回 `null`** ——
 *     返回 `null` 的语义是「本书读完」，会让管理器 `finishBook()` 停播。
 */
import {
  spokenParagraphs,
  type ListeningChapter,
  type SpokenParagraph,
} from '@core/data/listeningChapter';

/** `TtsManager.play(..., continuation)` 的第 5 个实参（`ttsManager.ts:495`）。 */
export type ListeningContinuation = (
  previous: ListeningChapter,
) => Promise<ListeningChapter | null>;

/**
 * `"online:${it.sourceId}:${it.id}"`（`MainActivity.kt:2006`）的构造器。
 *
 * 这是**每源每书**的朗读身份：同一本书换了书源就是另一条朗读线，
 * `TtsManager.savedParagraph` 的游标（`cursor:${bookKey}:${chapterKey}`）也随之分开。
 *
 * 注意与 `NovelReaderOnlinePage.onlineListeningBookKey(bookTitle)` 的区别：那个是
 * `online:${bookTitle}` 的**回落值**（页面单独渲染/单测时用）。生产接线必须把本函数
 * 的结果作为 `listeningBookKey` prop 传进去覆盖它 —— Kotlin 的规范键是
 * 「源 + 书 id」，不是书名（同名不同书会互认成同一本书在播）。
 */
export function onlineNovelListeningBookKey(sourceId: string, bookId: string): string {
  return `online:${sourceId}:${bookId}`;
}

/** 目录里续章只用到两个字段（Kotlin `ComicChapter.id` / `.title`）。 */
export interface OnlineListeningChapterRef {
  readonly id: string;
  readonly title: string;
}

/**
 * 「这次加载已经作废」—— Kotlin `CancellationException` 的等价物。
 *
 * `TtsManager.advance()`（`ttsManager.ts:1205`）在这种情况下 `awaitingChapter(chapter)`
 * 已为 false，于是静默返回：旧请求不可能被当成下一章播出去。
 */
export class OnlineListeningCancelledError extends Error {
  constructor(message = '在线续章请求已作废') {
    super(message);
    this.name = 'OnlineListeningCancelledError';
  }
}

/** `loadNextOnlineListeningChapter` 的入参。 */
export interface NextOnlineChapterRequest {
  /**
   * 发起续章时那本书的朗读身份（`onlineNovelListeningBookKey(...)`）。
   *
   * `previous.bookKey` 与它不等 ⇒ 这次续章属于别的书 / 别的源，直接作废：
   * 结果绝不能带着旧 `bookKey` 混进当前这本书的播放状态。
   */
  readonly bookKey: string;
  /** `previous.chapterKey`（**书源章节 id**，不是下标）。 */
  readonly previousChapterKey: string;
  /** `previous.bookTitle`，原样回填（Kotlin 沿用 `previous`，不重新从书推）。 */
  readonly bookTitle: string;
  /** 目录快照（调用方保证已按 `order` 排好 —— `setOnlineReaderTarget` 已排序）。 */
  readonly chapters: readonly OnlineListeningChapterRef[];
  /**
   * 取一章正文。生产接线 = 阅读器同一个 `source.getChapterText`（书源自带缓存 + 认证头）。
   * 抛错语义与 Kotlin 的 `is SourceResult.Error -> throw text.exception` 一致。
   */
  readonly load: (chapter: OnlineListeningChapterRef) => Promise<string>;
  /**
   * 已装载正文的就近查询（阅读器当前章 / 已预取章）。
   *
   * 命中时**不再发请求**（「await 一个尚未装载的下一章」）：翻页已经拉过的那一章
   * 不该为朗读再拉一次，否则既多一次外部请求，也可能与在途的翻页请求打架。
   */
  readonly readCached?: (chapterId: string) => string | null;
  /** 每次 await 后复核「还是这本书 / 这次起播」；false ⇒ 抛 `OnlineListeningCancelledError`。 */
  readonly isCurrent?: () => boolean;
  /** 协作式取消（Kotlin `nextChapterJob?.cancel()`）。 */
  readonly signal?: AbortSignal;
  /**
   * 默认 `spokenParagraphs`（`ListeningChapter.kt:29-33`）。
   *
   * 只作为单测注入口存在：Kotlin 该路径**不**先 `formatNovelReadingText`，
   * 因此生产接线不要传缩进版本。
   */
  readonly spoken?: (text: string) => SpokenParagraph[];
}

function assertCurrent(request: NextOnlineChapterRequest): void {
  if (request.signal?.aborted === true) throw new OnlineListeningCancelledError();
  if (request.isCurrent !== undefined && !request.isCurrent()) {
    throw new OnlineListeningCancelledError();
  }
}

/**
 * Kotlin L346-354 的闭包主体：从 `previous.chapterKey` 的下一章取正文。
 *
 * 返回 `null` **只**表示「目录里没有下一章」（Kotlin `if (next == null) null`）——
 * 管理器据此 `finishBook()`。
 *
 * 正文为空**不抛错**：Kotlin 会照常返回一个 `paragraphs` 为空的 `ListeningChapter`，
 * `TtsManager.advance()` 见 `next.paragraphs.length === 0` 再 `finishBook()`
 * （`ttsManager.ts:1223`）。这里保留同一条链路，让「空章」与「加载失败」在播放器里
 * 仍然可区分（前者安静读完，后者报「下一章加载失败」）。
 */
export async function loadNextOnlineListeningChapter(
  request: NextOnlineChapterRequest,
): Promise<ListeningChapter | null> {
  assertCurrent(request);

  // Kotlin `chapters.indexOfFirst { it.id == previous.chapterKey }`（首次命中）。
  const index = request.chapters.findIndex((chapter) => chapter.id === request.previousChapterKey);
  // `takeIf { index >= 0 }`：找不到位就当作「读完」，绝不回落到 chapters[0]。
  if (index < 0) return null;
  const next = request.chapters[index + 1] ?? null;
  if (next === null) return null;

  assertCurrent(request);
  const cached = request.readCached?.(next.id) ?? null;
  // 「await 一个尚未装载的下一章」：已装载的直接用，只有真没装载时才发唯一一次请求。
  const text = cached ?? (await request.load(next));
  assertCurrent(request);

  const spoken = request.spoken ?? spokenParagraphs;
  // Kotlin `ListeningChapter(previous.bookKey, next.id, previous.bookTitle, next.title, …)`:
  // bookKey / bookTitle 都**沿用 previous**（不是重新从 book 推出）—— 续章必须与
  // 管理器里那次播放的归属一致，`awaitingChapter` 才认。
  return {
    bookKey: request.bookKey,
    chapterKey: next.id,
    bookTitle: request.bookTitle,
    title: next.title,
    paragraphs: spoken(text),
  };
}

/** Kotlin L341-355 的工厂入参。 */
export interface OnlineListeningContinuationOptions {
  /**
   * 当前在线书（`SearchBook.sourceId`）。为 `null` ⇒ Kotlin `return null`
   * （调用方必须把 `undefined` 传给 `play`，让管理器回落「无 loader」的 15s 路径）。
   */
  readonly sourceId: string | null;
  /** `onlineNovelListeningBookKey(sourceId, bookId)`；`sourceId` 为空时忽略。 */
  readonly bookKey: string;
  /** `_comicChapters.value` 的快照（按 `order` 排好）。 */
  readonly chapters: readonly OnlineListeningChapterRef[];
  readonly load: (chapter: OnlineListeningChapterRef) => Promise<string>;
  readonly readCached?: (chapterId: string) => string | null;
  /** 归属校验（默认可省）：切书 / 退出阅读器 / 停播后旧请求据此作废。 */
  readonly isCurrent?: () => boolean;
  readonly spoken?: (text: string) => SpokenParagraph[];
}

/** 一个可交给 `TtsManager.play(..., continuation)` 的在线续章器。 */
export interface OnlineListeningContinuation {
  readonly continuation: ListeningContinuation;
  /** 主动作废在途请求（切书 / 退出阅读器 / 重新起播 / 换章时调用）。 */
  invalidate(): void;
}

/**
 * Kotlin L341-355 的工厂。
 *
 * 返回 `null` 对应 Kotlin 的两个早退：书源取不到（`as? ComicSource ?: return null`）
 * 与当前书为空（`book?.sourceId` 为 null 时同样取不到源）。
 * `chapters` 为空**不**早退 —— Kotlin 照样返回闭包，闭包内 `index == -1` ⇒ `null`。
 */
export function createOnlineListeningContinuation(
  options: OnlineListeningContinuationOptions,
): OnlineListeningContinuation | null {
  if (options.sourceId === null || options.sourceId === '') return null;

  const controller = new AbortController();
  /**
   * 目录快照：创建时复制一份。
   *
   * Kotlin 每次调用都读 `_comicChapters.value`（活值），但它的闭包由
   * `NovelReaderScreen` 在**每次重组**重取（`MainActivity.kt:2008` 在 composable 作用域里）。
   * iOS 这边续章器被 `TtsManager` 长期持有，活值会在换书后指向**另一个目录**，
   * 让 `indexOfFirst` 命中错位章节。因此这里冻结创建时的目录，换书由
   * 调用方 `invalidate()` + 重建一份新续章器来表达（与 `listeningContinuationRef` 同款）。
   */
  const chapters = [...options.chapters];

  return {
    continuation: async (previous) => {
      // 归属复核（Kotlin 里由 `awaitingChapter` + Job.cancel 承担）：换了书/源，
      // 这次结果没有资格进入播放状态。
      if (previous.bookKey !== options.bookKey) throw new OnlineListeningCancelledError();
      return loadNextOnlineListeningChapter({
        bookKey: options.bookKey,
        previousChapterKey: previous.chapterKey,
        bookTitle: previous.bookTitle,
        chapters,
        load: options.load,
        ...(options.readCached === undefined ? {} : { readCached: options.readCached }),
        ...(options.spoken === undefined ? {} : { spoken: options.spoken }),
        isCurrent: () =>
          controller.signal.aborted !== true && (options.isCurrent?.() ?? true),
        signal: controller.signal,
      });
    },
    invalidate(): void {
      controller.abort();
    },
  };
}
