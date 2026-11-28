/**
 * `MainViewModel.localListeningContinuation`（`MainViewModel.kt:614-635`）→ 本地续章加载器。
 *
 * Kotlin 的实参链（`MainActivity.kt:1460-1462` → `ReaderScreen.kt:351/1548` → `TtsManager.kt:190-197`）：
 * ```kotlin
 * listeningContinuation = { indent -> selectedBook?.let {
 *     viewModel.localListeningContinuation(it.id, it.title, indent) } }
 * ttsManager.play(target, start, speed, pitch, listeningContinuation?.invoke(firstLineIndent))
 * ```
 * 也就是：**按当前 `firstLineIndent` 现做**一个 `suspend (ListeningChapter) -> ListeningChapter?`，
 * 交给 `TtsManager` 在自己那套 30s 超时 / `awaitingChapter` 闸门里调用。
 *
 * 逐行对照（Kotlin L614-635）
 * ────────────────────────
 *   L616       `chapterMapping?.takeIf { lastLoadedBookId == bookId } ?: return null`
 *              → `createLocalListeningContinuation` 在 mapping 不可得时直接 `null`
 *                （`TtsManager` 于是走「无 loader」的 15s + `completion` 路径）
 *   L619       `(previous.chapterKey.toIntOrNull() ?: return null) + 1`
 *              → `loadNextLocalListeningChapter` 的起点解析
 *   L620-631   `while (next in mapping.chapters.indices)`：按 `logicalToPhysicalOrders[next]`
 *              取物理分片 → 按 order 归位 → `check(orders.all { it in rows })` → 拼正文
 *              → `spokenParagraphs(formatNovelReadingText(text, indent))` → 非空才算「有下一章」
 *   L632       `null`：整本读完（`TtsManager` 收到 null → `finishBook()`）
 *
 * 三处只有读原文才会注意到的细节
 * ──────────────────────────────
 * 1. **`chapterKey` 是逻辑下标，不是物理 `chapterOrder`**。合并章（`(续)`）让两者错位，
 *    所以起点换算必须用 `mapping.chapters.length` 上界 + `logicalToPhysicalOrders` 展开，
 *    不能拿 `chapterKey` 直接去查 `chapters` 表。
 * 2. **`indent` 影响段落偏移**。Kotlin 先 `formatNovelReadingText` 再切段，所以
 *    `SpokenParagraph.start/end` 是**格式化后**正文里的偏移；阅读器高亮用的也是同一份
 *    `formattedContent`（`ReaderScreen.kt:1500-1504`）。indent 与实际渲染不一致 ⇒ 高亮整段错位。
 * 3. **在途请求的作废靠取消，不靠返回值**。Kotlin `cancelSpeech()`（L809-812）里
 *    `nextChapterJob?.cancel()` 会让旧 loader 抛 `CancellationException`；`TtsManager.advance()`
 *    会**静默丢弃**这个结果。因此这里同样在每次 `await` 之后校验「归属未变」，
 *    变了就抛 `LocalListeningCancelledError`（不是返回 `null` —— 那等于「书读完了」，
 *    会触发 `finishBook()`）。返回值 `null` **只**表示「真的没有下一章」。
 *
 * 平台边界：Android 侧 `prefetchChapter()`（`TtsManager.kt:304-317`）是 `TtsManager` 自己的
 * `scope.async` 预取，属于**播放器预载**，本适配器不复制（iOS 的 `ttsManager.ts` 尚无该预取
 * 路径，补它等于改播放器状态机，超出本适配器范围；`awaitingChapter` 已保证错结果进不了状态）。
 */
import {
  buildLogicalChapters,
  type Chapter,
  type LogicalChapterBook,
} from '@core/data/chapterMerger';
import {
  formatNovelReadingText,
  spokenParagraphs,
  type ListeningChapter,
} from '@core/data/listeningChapter';
import type { ChapterRow } from '@core/library/bookTypes';

/** `BookDao.getChaptersByOrders(bookId, orders)`（`BookRepository.getChaptersByOrders`）。 */
export type ChapterOrderReader = (
  bookId: number,
  orders: readonly number[],
) => Promise<readonly ChapterRow[]>;

/** `BookDao.getChaptersMetadataList(bookId)`（标题 / order / 空正文）。 */
export type ChapterMetadataReader = (bookId: number) => Promise<readonly ChapterRow[]>;

/** `TtsManager.play(..., continuation)` 的第五个实参（`TtsManager.kt:191`）。 */
export type ListeningContinuation = (previous: ListeningChapter) => Promise<ListeningChapter | null>;

/**
 * 「这次加载已经作废」——Kotlin `CancellationException` 的等价物。
 *
 * `TtsManager.advance()`（`ttsManager.ts` L831-848）收到它时 `awaitingChapter(chapter)` 已为
 * false，于是静默返回；旧请求因此**不可能**提交成另一本书 / 另一次起播的朗读。
 */
export class LocalListeningCancelledError extends Error {
  constructor(message = '本地续章请求已作废') {
    super(message);
    this.name = 'LocalListeningCancelledError';
  }
}

/** `ChapterRow` → `chapterMerger.Chapter`（`ReaderChapterWindow` 侧的同一投影）。 */
function toMergedChapter(row: ChapterRow): Chapter {
  return {
    id: row.id ?? row.chapterOrder,
    bookId: row.bookId,
    chapterOrder: row.chapterOrder,
    title: row.title,
    content: row.content,
    startCharIndex: row.startCharIndex,
    endCharIndex: row.endCharIndex,
  };
}

/** `loadNextLocalListeningChapter` 的入参。 */
export interface NextLocalChapterRequest {
  /** 发起续章时的那本书（不随「当前书」变化 —— 旧请求只能读自己那本书）。 */
  readonly bookId: number;
  /** `previous.bookKey`，原样回填（`TtsManager.awaitingChapter` 依赖它判归属）。 */
  readonly bookKey: string;
  /** `MainActivity.kt:1461` 的 `it.title`。 */
  readonly bookTitle: string;
  /** `previous.chapterKey`（逻辑下标字符串）。 */
  readonly previousChapterKey: string;
  /** `MainViewModel.chapterMapping`（该书已建好的逻辑章节表）。 */
  readonly mapping: LogicalChapterBook;
  /** `prefs.firstLineIndent`（`ReaderScreen.kt:1548` 的 `firstLineIndent`）。 */
  readonly indent: boolean;
  readonly readChapters: ChapterOrderReader;
  /** 每次 `await` 后复核「还是这本书 / 这次起播」；false ⇒ 抛 `LocalListeningCancelledError`。 */
  readonly isCurrent?: () => boolean;
  /** 协作式取消（`cancelSpeech()` 的 `Job.cancel()`）。 */
  readonly signal?: AbortSignal;
  /** 默认 `formatNovelReadingText`（`ListeningChapter.kt:40-42`）；注入只为单测。 */
  readonly formatText?: (text: string, indent: boolean) => string;
}

function assertCurrent(request: NextLocalChapterRequest): void {
  if (request.signal?.aborted === true) throw new LocalListeningCancelledError();
  if (request.isCurrent !== undefined && !request.isCurrent()) {
    throw new LocalListeningCancelledError();
  }
}

/**
 * Kotlin L617-634 的闭包主体：从 `previous.chapterKey` 的下一逻辑章开始，找到第一个
 * 「拼起来能切出非空段落」的章；整本走完返回 `null`。
 *
 * 错误语义与 Kotlin 一致：分片缺失（`check` 失败）直接抛 —— 由 `TtsManager` 转成
 * 「下一章加载失败」文案（`ttsManager.ts` `advance()` 的 catch 分支）。
 */
export async function loadNextLocalListeningChapter(
  request: NextLocalChapterRequest,
): Promise<ListeningChapter | null> {
  const start = Number.parseInt(request.previousChapterKey, 10);
  if (!Number.isFinite(start)) return null;
  const formatText = request.formatText ?? formatNovelReadingText;
  const chapters = request.mapping.chapters;

  let next = start + 1;
  while (next >= 0 && next < chapters.length) {
    assertCurrent(request);
    const orders = [...(request.mapping.logicalToPhysicalOrders[next] ?? [])];
    // Kotlin 无条件调 `repository.getChaptersByOrders(bookId, orders)`；仓层对空表早退。
    const rows = await request.readChapters(request.bookId, orders);
    assertCurrent(request);

    // 归属复核：只认这本书自己的行。DAO 已按 bookId 过滤，多一道闸是为了让
    // 「错书的行混进来」变成可见的分片缺失错误，而不是把别人的正文读进这本书。
    const byOrder = new Map<number, ChapterRow>();
    for (const row of rows) {
      if (row.bookId !== request.bookId) continue;
      byOrder.set(row.chapterOrder, row);
    }
    const missing = orders.find((order) => !byOrder.has(order));
    if (missing !== undefined) {
      throw new Error(
        `续章数据缺失：book ${String(request.bookId)} chapterOrder ${String(missing)}`,
      );
    }

    const text = orders.map((order) => byOrder.get(order)?.content ?? '').join('');
    const paragraphs = spokenParagraphs(formatText(text, request.indent));
    if (paragraphs.length > 0) {
      return {
        bookKey: request.bookKey,
        chapterKey: String(next),
        bookTitle: request.bookTitle,
        title: chapters[next]?.title ?? '',
        paragraphs,
      };
    }
    next += 1;
  }
  return null;
}

/** 工厂入参（= `localListeningContinuation(bookId, title, indent)` 的三个实参 + 依赖）。 */
export interface LocalListeningContinuationOptions {
  /** `selectedBook?.id`；没有选中书时为 `null`（Kotlin 的 `selectedBook?.let` 直接不给 loader）。 */
  readonly bookId: number | null;
  readonly bookTitle: string;
  /**
   * `chapterMapping?.takeIf { lastLoadedBookId == bookId }` 的结果。
   *
   * 为 `null` 且给了 `readMetadata` 时，适配器会在**第一次调用**里按
   * `buildLogicalChapters(getChaptersMetadataList(bookId))` 现建一份
   * （ADAPTATION：Kotlin 由 `MainViewModel.selectBook` 预先建好；iOS 阅读器没有
   * `MainViewModel` 实例，因此允许懒建，语义仍是「按这本书的元数据建逻辑章节」）。
   */
  readonly mapping: LogicalChapterBook | null;
  readonly indent: boolean;
  readonly readChapters: ChapterOrderReader;
  /** 懒建 mapping 用（只在 `mapping === null` 时需要）。 */
  readonly readMetadata?: ChapterMetadataReader;
  /**
   * 归属校验（默认恒 `true`）。生产接线应传「当前 selectedBook.id 仍是 bookId」——
   * 切书后旧请求据此作废。
   */
  readonly isCurrent?: () => boolean;
}

/** 一个可交给 `TtsManager.play(..., continuation)` 的续章器。 */
export interface LocalListeningContinuation {
  readonly continuation: ListeningContinuation;
  /** 主动作废在途请求、丢弃懒建 mapping（切书 / 退出阅读器 / 重开听书时调用）。 */
  invalidate(): void;
}

/**
 * Kotlin L614-635 的工厂：bookId 缺失、且既没有 mapping 也没有 `readMetadata` 时返回 `null`
 * （= Kotlin `return null`）。调用方必须把 `null` 原样传给 `play`，让管理器回落到
 * 「无 loader」的 15s + `completion` 路径。
 */
export function createLocalListeningContinuation(
  options: LocalListeningContinuationOptions,
): LocalListeningContinuation | null {
  const { bookId } = options;
  if (bookId === null) return null;
  if (options.mapping === null && options.readMetadata === undefined) return null;

  const controller = new AbortController();
  let mapping: LogicalChapterBook | null = options.mapping;

  const resolveMapping = async (): Promise<LogicalChapterBook | null> => {
    if (mapping !== null) return mapping;
    const readMetadata = options.readMetadata;
    if (readMetadata === undefined) return null;
    const rows = await readMetadata(bookId);
    if (controller.signal.aborted) throw new LocalListeningCancelledError();
    if (rows.length === 0) return null;
    mapping = buildLogicalChapters(rows.map(toMergedChapter));
    return mapping;
  };

  return {
    continuation: async (previous) => {
      const resolved = await resolveMapping();
      if (resolved === null) return null;
      return loadNextLocalListeningChapter({
        bookId,
        bookKey: previous.bookKey,
        bookTitle: options.bookTitle,
        previousChapterKey: previous.chapterKey,
        mapping: resolved,
        indent: options.indent,
        readChapters: options.readChapters,
        isCurrent: () => controller.signal.aborted !== true && (options.isCurrent?.() ?? true),
        signal: controller.signal,
      });
    },
    invalidate(): void {
      controller.abort();
      mapping = options.mapping;
    },
  };
}
