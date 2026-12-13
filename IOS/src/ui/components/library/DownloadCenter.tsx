import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { originalBookId, taskId } from '@core/download/downloadManager';
import { DownloadStatePending, downloadingState, errorState, pausedState, successState, type DownloadState } from '@core/download/downloadState';
import type { DownloadTaskRecord } from '@core/download/downloadTaskRepository';
import { failureMessage, kotlinIsBlank } from '@core/download/downloadWorker';
import { comicDownloadTaskId, type ComicDownloadTask } from '@core/library/libraryComicDownload';
import { getLibraryRuntime, type LibraryRuntime } from '@core/library/libraryRuntime';
import {
  DOWNLOAD_RING,
  downloadBytes,
  downloadRingArc,
  sortTransferRows,
} from '@core/library/uiHelpers';
import type { BookSource } from '@core/source/bookSource';
import { createSearchBook, type SearchBook } from '@core/source/searchBook';
import { getPrivacyService } from '@platform/privacyRuntime';
import { tr } from '@core/i18n';
import { usePrivateImageSrc } from '@ui/hooks/usePrivateImageSrc';
import { useSourceCover } from '@ui/hooks/useSourceCover';
import { useAppStore, getBookRepository } from '@ui/state/appStore';
import { WenkuIcon } from '@ui/components/wenku/WenkuIcon';
import {
  createPaperPageTransitionController,
  type PaperOriginInput,
  type PaperPageTransitionController,
} from '@ui/shared/paperPageTransition';
import '../../../styles/library.css';

let opened = false;
let presenting = false;
let openingOrigin: PaperOriginInput = null;
let openingFocusTarget: HTMLElement | null = null;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
const get = () => opened;
const getPresent = () => presenting;
const setOpen = (value: boolean) => { if (opened === value) return; opened = value; for (const fn of listeners) fn(); };
function currentTriggerOrigin(): PaperOriginInput {
  if (typeof document === 'undefined') return null;
  const active = document.activeElement;
  if (active === null || typeof (active as Element).getBoundingClientRect !== 'function') return null;
  return active;
}
function requestOpen(origin: PaperOriginInput): void {
  if (opened) return;
  const active = typeof document !== 'undefined' ? document.activeElement : null;
  openingFocusTarget = typeof HTMLElement !== 'undefined' && active instanceof HTMLElement
    ? active
    : null;
  openingOrigin = origin;
  presenting = true;
  setOpen(true);
}
/** Existing zero-argument click handler; it captures a focused trigger when available. */
export const openDownloadCenter = () => requestOpen(currentTriggerOrigin());
/** Optional adapter for click handlers that can pass the actual paper source element. */
export const openDownloadCenterFromTrigger = (origin: PaperOriginInput) => requestOpen(origin);
export const closeDownloadCenter = () => setOpen(false);

/**
 * Kotlin `(state.progress * 100).toInt()` 的逐位替身 —— **float32 运算后再截断**。
 *
 * ```kotlin
 * // DownloadState.kt:12 
 * data class Downloading(val downloadedBytes: Long, val totalBytes: Long, val progress: Float)
 * // NovelDownloadPanel.kt:59
 * "${tr("下载中")} · ${(state.progress * 100).toInt()}%"
 * ```
 *
 * Kotlin 里 `Float * Int` 先把 `100` 转成 `100f`，再按 **float32** 乘、按 **float32** 取整；
 * 端口的 `progress` 是 JS double，直接 `Math.trunc(p * 100)` 在短十进制小数上会差一档：
 *
 * ```
 * 0.29   Kotlin 0.29f*100 = 29.0f       → 29      JS 28.999999999999996 → 28  ✗
 * 0.53   Kotlin 0.53f*100 = 52.999996f  → 52      JS 53.00000000000001  → 53  ✗
 * 0.57   Kotlin 0.57f*100 = 57.0f       → 57      JS 56.99999999999999  → 56  ✗
 * 0.58   Kotlin 0.58f*100 = 58.0f       → 58      JS 57.99999999999999  → 57  ✗
 * 0.59   Kotlin 0.59f*100 = 58.999996f  → 58      JS 59.00000000000001  → 59  ✗
 * ```
 *
 * 两条来源都会踩到：广播态的 `progress = downloadedBytes / totalBytes`（Kotlin 那边是
 * `Long / Long` 先落成 `Float`），以及 `DownloadTaskEntity.progress: Float`（Room `REAL`
 * 里存的就是 float32 的值）被 `novelTaskState` 原样带回来的行。
 *
 * 只做两次 `Math.fround`：先把入参收敛到 float32（等价于端口上游本该是 `Float` 的那个值），
 * 再让乘积落回 float32。`Math.trunc` 对应 `toInt()` 的「向零取整」。
 */
export function kotlinPercent(progress: number): number {
  return Math.trunc(Math.fround(Math.fround(progress) * 100));
}

/**
 * `NovelDownloadPanel.kt:56-64`（1.6.8）的六态文案，逐字：
 *
 * ```kotlin
 * DownloadState.Pending -> tr("准备下载")
 * is DownloadState.Downloading -> if (state.progress >= 1f) tr("校验入库…")
 *     else if (state.totalBytes > 0 || state.progress > 0) "${tr("下载中")} · ${(state.progress * 100).toInt()}%" else tr("下载中")
 * is DownloadState.Paused -> tr("已暂停")
 * is DownloadState.Success -> tr("已完成 · 已存入书架")
 * is DownloadState.Error -> tr("下载失败")
 * DownloadState.Idle -> tr("等待下载")
 * ```
 *
 * 1.6.7 → 1.6.8 的三处改动：Pending 去掉「· 获取文件与可用线路」、`>=1f` 的文案收成
 * 「校验入库…」、`else` 分支由「下载中 · 总大小未知」收成「下载中」（不再拼后缀）。
 *
 * 百分比走 {@link kotlinPercent}，不是 `Math.trunc(progress * 100)`：
 * `DownloadState.Downloading.progress` 在 Kotlin 里是 **`Float`**（`DownloadState.kt:12`）、
 * 数据库那列也是 `progress: Float`（`DownloadTaskEntity.kt:30`），所以 `state.progress * 100`
 * 是 **float×int → float** 的运算，而端口拿到的是 JS double。两者在「十进制很短的数」上会差 1：
 *
 * ```
 * progress = 0.29f  →  Kotlin 0.29f * 100 = 29.0f  → toInt() = 29
 *                      JS      0.29  * 100 = 28.999999999999996 → trunc = 28   ✗
 * progress = 0.53f  →  Kotlin 0.53f * 100 = 52.999996f → toInt() = 52
 *                      JS      0.53  * 100 = 53.00000000000001  → trunc = 53   ✗
 * ```
 *
 * 不是理论问题：`DownloadCenter` 的预处理行（`preparingDownloads` 的 `Downloading` 态）与
 * `LibraryPage` 的整本下载条都直接喂这个函数，`tasks` 里 `progress = 0.29` 的行同样会命中。
 */
export function downloadStatusLabel(state: DownloadState): string {
  switch (state.kind) {
    case 'Pending': return tr('准备下载');
    case 'Downloading': return state.progress >= 1 ? tr('校验入库…') :
      state.totalBytes > 0 || state.progress > 0 ? tr('下载中') + ' · ' + String(kotlinPercent(state.progress)) + '%' : tr('下载中');
    case 'Paused': return tr('已暂停');
    case 'Success': return state.notice ?? tr('已完成 · 已存入书架');
    case 'Error': return tr('下载失败');
    case 'Idle': return tr('等待下载');
  }
}

const RING_RADIUS = (DOWNLOAD_RING.diameterDp - DOWNLOAD_RING.strokeWidthDp) / 2;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

/**
 * Kotlin L258-283 `Modifier.downloadRing(progress)` —— 25dp 细环（1.65dp 圆头描边），
 * 底环 −84° 起扫 348°，`progress == null` 时是 80° 的不定态弧段。
 *
 * Compose 的 `drawArc` 角度与 SVG `<circle>` 的 dash 起点差 90°，所以旋转量是
 * `startAngle + 90`（−84° → 6°，即缺口朝上）。
 */
function DownloadRing({ progress }: { progress: number | null }) {
  const arc = downloadRingArc(progress);
  const dash = (degrees: number): string =>
    `${(degrees / 360) * RING_CIRCUMFERENCE} ${RING_CIRCUMFERENCE}`;
  const label = progress === null ? tr('准备下载') : tr('下载进度');
  return (
    <svg
      className="download-center__ring"
      width={DOWNLOAD_RING.diameterDp}
      height={DOWNLOAD_RING.diameterDp}
      viewBox={`0 0 ${DOWNLOAD_RING.diameterDp} ${DOWNLOAD_RING.diameterDp}`}
      role="progressbar"
      aria-label={label}
      {...(progress === null ? {} : { 'aria-valuemin': 0, 'aria-valuemax': 1, 'aria-valuenow': Math.min(1, Math.max(0, progress)) })}
    >
      <circle
        cx={DOWNLOAD_RING.diameterDp / 2}
        cy={DOWNLOAD_RING.diameterDp / 2}
        r={RING_RADIUS}
        fill="none"
        stroke="currentColor"
        strokeOpacity={DOWNLOAD_RING.trackAlpha}
        strokeWidth={DOWNLOAD_RING.strokeWidthDp}
        strokeLinecap="round"
        strokeDasharray={dash(DOWNLOAD_RING.trackSweep)}
        transform={`rotate(${DOWNLOAD_RING.startAngle + 90} ${DOWNLOAD_RING.diameterDp / 2} ${DOWNLOAD_RING.diameterDp / 2})`}
      />
      {arc.sweep > 0 && (
        <circle
          cx={DOWNLOAD_RING.diameterDp / 2}
          cy={DOWNLOAD_RING.diameterDp / 2}
          r={RING_RADIUS}
          fill="none"
          stroke="currentColor"
          strokeWidth={DOWNLOAD_RING.strokeWidthDp}
          strokeLinecap="round"
          strokeDasharray={dash(arc.sweep)}
          transform={`rotate(${arc.startAngle + arc.rotation + 90} ${DOWNLOAD_RING.diameterDp / 2} ${DOWNLOAD_RING.diameterDp / 2})`}
        />
      )}
    </svg>
  );
}

/**
 * `NovelDownloadPanel.kt:148-154` —— 广播态缺席时按数据库行还原的运行时态，逐字：
 *
 * ```kotlin
 * val state = states[id] ?: when (task.status) {
 *     DownloadStatus.COMPLETED -> DownloadState.Success(task.filePath)
 *     DownloadStatus.FAILED -> DownloadState.Error(task.errorMessage ?: "下载失败")
 *     DownloadStatus.PAUSED -> DownloadState.Paused(task.downloadedBytes, task.totalBytes)
 *     DownloadStatus.DOWNLOADING -> DownloadState.Downloading(task.downloadedBytes, task.totalBytes, task.progress)
 *     else -> DownloadState.Pending
 * }
 * ```
 *
 * 两处**只有读原文才会注意到**的细节：
 *   1. DOWNLOADING 的 `progress` 直接取 `task.progress`（DAO 那列），**不是** `downloadedBytes /
 *      totalBytes` 现算。总字节未知（整本生成 / 分块响应）时 `totalBytes == 0`，现算恒为 0 →
 *      状态行退化成裸「下载中」，而 Kotlin 会照 `task.progress` 打出「下载中 · 57%」；
 *      生成结束写进 `progress = 1` 的行更会被现算压成「下载中」，永远显示不出「校验入库…」。
 *   2. FAILED 用的是 `?:`（只挡 null）。端口此前写成 `||`，把**空串** `errorMessage` 也换成
 *      「下载失败」；Kotlin 的空串会原样进 `failureMessage("")` → 首行空白 → 「下载失败，请重试」。
 *   3. 那条兜底是**裸字面量** `"下载失败"`，**没有**包 `tr(...)` —— 与 `LibraryViewModel.kt:1083`
 *      的 `DownloadState.Error(task.errorMessage ?: com.example.i18n.tr("下载失败"))` 是**两种写法**：
 *      面板自己的还原路径走裸串，所以英文界面下 Android 这里也照样显示中文「下载失败」。
 *      端口此前写成 `tr('下载失败')`，英文界面会显示 `Download failed` —— 与面板口径不一致。
 *      （VM 那条 `tr(...)` 通路在 `libraryViewModel.ts`，不在本文件。）
 */
export function novelTaskState(task: DownloadTaskRecord): DownloadState {
  switch (task.status) {
    case 'COMPLETED': return successState(task.filePath, task.errorMessage);
    case 'DOWNLOADING': return downloadingState(task.downloadedBytes, task.totalBytes, task.progress ?? 0);
    case 'PAUSED': return pausedState(task.downloadedBytes, task.totalBytes);
    case 'FAILED': return errorState(task.errorMessage ?? '下载失败');
    default: return DownloadStatePending;
  }
}

/** `NovelDownloadPanel.kt:164-169` —— 漫画章节任务的四态（`task.error ?: "下载失败"`，同样是裸串）。 */
export function comicTaskState(task: ComicDownloadTask): DownloadState {
  switch (task.status) {
    case 'DOWNLOADING': return downloadingState(0, 0, task.progress);
    case 'PAUSED': return pausedState(0, 0);
    case 'FAILED': return errorState(task.error ?? '下载失败');
    case 'SUCCESS': return successState('');
  }
}

/**
 * `NovelDownloadPanel.kt:157-159` —— 行身份 `key`，**带 `novel:` 前缀**：
 *
 * ```kotlin
 * val id = DownloadManager.taskId(task.sourceId, originalId)     // 规范 id `v2:…`
 * // A legacy row keeps its actual database ID for deletion, even when its progress uses a canonical ID.
 * val key = if (task.id != id && tasks.any { it.id == id }) task.id else id
 * add(TransferRow("novel:$key", task.id, book, state, …))
 * ```
 *
 * 规范 id 与实际行 id 不一致（升级前的老行）**且**同表里已经存在规范 id 的行时，`key` 用
 * **实际行 id** —— 否则两行的 key 相同，`LazyVerticalGrid(items(rows, key = …))` 会报重复 key，
 * 多选与排序也会把两行当成一行。端口此前恒用规范 id，两行同时在库时 key 撞车
 * （`novel:v2:…` 出现两次，排序退化、`selected` 去重、React 报 duplicate key）。
 *
 * `states` 的查表键仍是规范 id（Kotlin L148 `states[id]`），与本函数的返回值分开。
 */
export function novelRowKey(
  task: { readonly id: string; readonly sourceId: string },
  knownIds: ReadonlySet<string>,
): string {
  const canonical = taskId(task.sourceId, originalBookId(task.id, task.sourceId));
  return 'novel:' + (task.id !== canonical && knownIds.has(canonical) ? task.id : canonical);
}

/* ═══════════════ 本地已批准封面：`downloadedCovers` 的等价索引 ═══════════════ */

/**
 * `LibraryViewModel.kt:82-87` 的 `downloadedCovers`：
 *
 * ```kotlin
 * internal val downloadedCovers = AppDatabase.getDatabase(application).bookDao().getAllBooks()
 *     .map { books -> books.mapNotNull { book -> book.coverUri?.let { book.filePath.removePrefix("file://") to it } }.toMap() }
 * ```
 *
 * 即「**已入库书籍**的 `filePath → coverUri`」，`NovelDownloadPanel.kt:160` 用
 * `localCovers[task.filePath.removePrefix("file://")]` 取它。
 *
 * ⚠️ 这条 `filePath` 判据在 iOS **不成立**（不是可以照抄的静态对等）：
 * `DownloadWorker.kt:328` 把下载完成的文件 `Uri.fromFile(file)` 交给
 * `BookRepository.importDownloadedNovel`，那是**原地入库**，所以
 * `task.filePath == book.filePath`；而 iOS 的 `localBookImport.ts:114` 走
 * `importLocalBook`，先 `await fs.readFile(path)` 再把字节写进
 * `imports/${crypto.randomUUID()}/…`（`:141-143`），书行的 `filePath` 是那个新路径。
 * 下载任务行与书架行因此在 iOS 上**永远对不上**：照抄 `localCovers[task.filePath]`
 * 只会恒为 `null`，封面永远落到书源图。
 *
 * 生产链上两端本来就都有、且语义相同的连接键是 **书籍身份**
 * （`sourceId + 资源 id`）：
 *   · `BookRepository.importDownloadedNovel` 的 `getBookBySourceResource(sourceId, resourceId)`
 *     —— `BookRepository.kt` 同一个查询，小说 `resourceId = snapshot.id`；
 *   · 漫画 `ComicLocalImporter` 写 `comicId = book.id`（`libraryComicLocalImporter.ts:627`）。
 *
 * 所以这里按身份查已入库行，拿它的 `coverUri`（以及 `category` 供隐私判定）。
 * 只走既有的 `BookRepository` 单行查询，不做全表扫描、不新增查询类型。
 */
export interface LocalCoverSource {
  readonly filePath?: string | null;
  readonly coverUri?: string | null;
  readonly category?: string | null;
  readonly sourceId?: string | null;
  readonly comicId?: string | null;
}

/** Kotlin `filePath.removePrefix("file://")`；空串按「没有」处理。 */
export function normalizeLocalCoverPath(path: string | null | undefined): string | null {
  if (path === null || path === undefined) return null;
  const trimmed = path.replace(/^file:\/\//, '').trim();
  return trimmed === '' ? null : trimmed;
}

/**
 * 下载行的「已入库身份」：小说是 `sourceId + 原始书籍 id`，漫画是 `sourceId + 漫画 id`
 * ——两端 `BookRepository.getBookBySourceResource` 用的就是这一对。
 */
export function localCoverIdentity(sourceId: string, resourceId: string): string {
  return `${sourceId}\u0000${resourceId}`;
}

/**
 * 受保护分类的封面要按隐私模式遮掉（`HomeScreen.kt:334-344` 的 `inaccessibleCategories`
 * 判据：`privacyModeEnabled && 分类受保护 && 该分类未解锁`）。封面是「这本书存在」
 * 最直接的泄露面，所以本地图与书源图都按同一条判据一起关掉。
 */
export function downloadCoverHidden(
  book: LocalCoverSource | null,
  categories: ReadonlyArray<{ readonly id: number; readonly name: string; readonly isProtected: boolean }>,
  privacy: { readonly loaded: boolean; readonly enabled: boolean; readonly unlockedCategoryIds: readonly number[] },
): boolean {
  if (book === null || !privacy.loaded || !privacy.enabled) return false;
  const category = categories.find((item) => item.name === (book.category ?? ''));
  if (category === undefined || !category.isProtected) return false;
  return !privacy.unlockedCategoryIds.includes(category.id);
}

/**
 * `ui/favorite/FavoriteCover.kt:49-93` 的等价物：**本地已批准封面优先，书源封面兜底**。
 *
 * 两条既有通路各管一半：
 *   · 本地路径（`file://` / `books.coverUri` / `epzip:`）→ `usePrivateImageSrc`
 *     —— WKWebView 读不了应用私有路径，必须换成 decoder 产出的 blob URL；
 *   · 书源封面（http/https / 导入源媒体）→ `useSourceCover`
 *     —— 先过 `checkSourceUrl`（只放行 http(s)）与导入源作用域校验，再带该书源
 *     `getCoverHeaders()` 的请求头走受限传输转 blob，**从不**把裸 URL 塞进 `<img>`。
 *
 * 裂图/取不到就换下一路（对应 `favoriteCoverData(local, remote, skipLocal)` 的 `skipLocal`）；
 * 两路都不成才只剩底下的占位图标 —— 不画 `src=""` 让 WebView 去请求宿主页面。
 */
export function DownloadRowCover(props: {
  local: string | null;
  remote: string | null;
  source: BookSource | null;
  isComic: boolean;
  /** 受保护分类未解锁：不解析本地图、也不去取书源封面。 */
  hidden: boolean;
}) {
  const [broken, setBroken] = useState<readonly string[]>([]);
  const localPath = props.hidden ? null : normalizeLocalCoverPath(props.local);
  const localSrc = usePrivateImageSrc(localPath);
  const localUsable = localSrc !== null && !broken.includes(localSrc);
  /*
   * 本地优先：本地可用就**不**请求书源封面；本地读不出字节（解码返回 null）或已裂图时
   * 才交给 `useSourceCover`（对应 `favoriteCoverData(local, remote, skipLocal)`）。
   *
   * `usePrivateImageSrc` 把「还在解码」与「解码失败」都表示成 `null`，所以这里无法在不
   * 复制一份解码状态的前提下区分两者。选定的语义是**优先级**而不是「先等本地」：
   * 本地一旦可用就立刻顶掉远端（`localUsable` 变 true 会把 remote 置 null 并释放它），
   * 代价是极短的本地解码窗口内可能先画出书源封面 —— 不会出现「本地永远被远端压住」，
   * 也不会像「等本地」那样在本地判空时把远端永久卡住。
   */
  const { attach, image: remoteSrc, onError: remoteError } = useSourceCover(
    localUsable || props.hidden ? null : props.remote,
    props.source,
  );
  const remoteUsable = remoteSrc !== null && !broken.includes(remoteSrc);
  const src = localUsable ? localSrc : remoteUsable ? remoteSrc : null;
  return (
    <span className="download-center__cover" ref={attach} aria-hidden="true">
      <WenkuIcon
        symbol={props.isComic ? 'Image' : 'Book'}
        size={18}
        className="download-center__cover-icon"
      />
      {src === null ? null : (
        <img
          className="download-center__cover-img"
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          data-download-cover={localUsable ? 'local' : 'source'}
          onError={() => {
            if (localUsable) setBroken((previous) => (previous.includes(src) ? previous : [...previous, src]));
            else remoteError();
          }}
        />
      )}
    </span>
  );
}

/**
 * `NovelDownloadPanel.kt:106-114` 的 `TransferRow`：小说任务、预处理任务、漫画章节任务
 * 在同一张表里，`key` 是排序与多选的身份（`novel:$id` / `comic:$id`）。
 */
interface TransferRow {
  readonly key: string;
  readonly id: string;
  readonly book: SearchBook;
  readonly state: DownloadState;
  /**
   * `NovelDownloadPanel.kt:229` 的 `row.chapter` —— 漫画行是章节名，小说行是 `null`。
   * 副标题在渲染期才拼（`L228-231` 要先按当前已安装书源查出显示名）。
   */
  readonly chapterTitle: string | null;
  readonly isComic: boolean;
  readonly localCover: string | null;
  /** 这行匹配到的书架元数据（分类/书源标识），隐私判定用它。 */
  readonly localCoverBook: LocalCoverSource | null;
  /** 漫画章节任务的原始实体（重试 = `downloadComicChapter(book, chapter)`）。 */
  readonly comic?: ComicDownloadTask;
}

/**
 * `NovelDownloadPanel.kt:228-231` 的副标题，逐字：
 *
 * ```kotlin
 * val sourceName = sourceNames[row.book.sourceId]
 * val detail = row.chapter ?: row.book.format.uppercase(Locale.ROOT).takeIf { it.isNotBlank() }
 * DownloadTaskRow(row, listOfNotNull(detail, sourceName).joinToString(" · "), …)
 * ```
 *
 * 三处细节：`chapter` **优先于** format（漫画行不显示格式）；format 空白时整段缺席
 * （`takeIf { it.isNotBlank() }`）；第二段是**书源显示名**而不是 `sourceId` ——
 * 书源未安装时是 `null`，于是副标题只剩一段（不是拼一个空串，也不是拼裸 id）。
 *
 * 端口此前把第二段写成 `task.sourceId`：界面上出现的是 `EPUB · quanben` 这种**内部标识**，
 * 而 Android 显示的是书源名（`七猫小说` 之类）。两条都是「用户看得见」的差异。
 *
 * 「空白」的判据是 Kotlin `isNotBlank()`（`Char.isWhitespace`），不是 JS 的 `trim()`：
 * `trim()` 会剥掉 U+00A0 / U+2007 / U+202F，而 `Character.isWhitespace` 对这三个是 **false**。
 * 于是格式串是 `'\u00A0'` 时 Kotlin 会保留那段（`takeIf { it.isNotBlank() }` 为真），
 * 端口若用 `trim()` 判断就会整段消失。用 {@link kotlinIsBlank}（`downloadWorker.ts` 里已有的
 * 同一个替身）保持两侧一致。
 *
 * 拼接侧照抄 `listOfNotNull(detail, sourceName)`：**只**丢 `null`，空串照样参与拼接
 * （`joinToString` 不会替你跳过空段）。端口此前多写了一层 `part !== ''` 过滤，
 * 在「章节标题是空串」或「书源名是空串」时比 Kotlin 少一个分隔符。
 */
export function transferRowSubtitle(
  chapterTitle: string | null,
  format: string,
  sourceName: string | null,
): string {
  const upper = format.toUpperCase();
  const head = chapterTitle ?? (kotlinIsBlank(upper) ? null : upper);
  return [head, sourceName].filter((part): part is string => part !== null).join(' · ');
}

/**
 * `NovelDownloadPanel.kt:297-366` 的 `DownloadTaskRow`。
 *
 * 1.6.8 与 1.6.7 的差异：
 *   · 封面 44×62、圆角 8、`surfaceVariant` 底，`FavoriteCover` 叠在占位图标上；
 *   · 副标题 `detail`（`章节名` 或 `FORMAT · sourceId`）单行省略；
 *   · 状态行 `Success -> tr("已完成")`、`Error -> DownloadWorker.failureMessage(...)`、其余走
 *     `downloadStatusLabel`；错误色 `error`、其余 `primary`；
 *   · 只有「下载中且双方字节都 > 0」才追加一行 `已下载 / 总大小`；
 *   · 右侧 `AnimatedContent(selecting)`：多选态是勾选按钮，常态是
 *     `TransferStatusAction`（Pending 转环 / Downloading 暂停 + 环 / Paused 继续 / Error 重试）
 *     加一个删除按钮。Success 态不画任何动作图标（`DownloadState.Success::class -> Unit`）。
 */
/**
 * `NovelDownloadPanel.kt:335-339` 的**行内**状态行，三分支：
 *
 * ```kotlin
 * val status = when {
 *     state is DownloadState.Success -> tr("已完成")
 *     state is DownloadState.Error -> DownloadWorker.failureMessage(state.message)
 *     else -> downloadStatusLabel(state)
 * }
 * ```
 *
 * 三处只有读原文才会注意到的细节：
 *   1. 成功态是**短**的「已完成」，不是 `downloadStatusLabel` 的「已完成 · 已存入书架」
 *      —— 后者只在别的消费点用（书架角标）；行内再写一遍「已存入书架」是冗余。
 *   2. 错误态走的是 `DownloadWorker.failureMessage(String)` **字符串重载**（`state.message` 是
 *      `String`），不是 Throwable 重载。所以这里必须调 `failureMessage(state.message)`，
 *      让 `failureMessageForText` 的三支（前台受限 / ENOSPC / 首行≤120）接手，
 *      而不是把 DB 里的原文直接怼出来。
 *   3. 其余四态（Pending / Downloading / Paused / Idle）逐字复用 `downloadStatusLabel`，
 *      **不**另写一份 —— 两份文案各自演化，正是「六态文案」那类漂移的来源。
 */
export function downloadRowStatusText(state: DownloadState): string {
  if (state.kind === 'Success') return state.notice ?? tr('已完成');
  if (state.kind === 'Error') return failureMessage(state.message);
  return downloadStatusLabel(state);
}

/**
 * `NovelDownloadPanel.kt:275-280` 的删除确认文案：**标题行**是书名（多条时是「n 条下载记录」），
 * 正文是**固定的一句**。
 *
 * ```kotlin
 * Text(if (deletion.size == 1) deletion.single().book.title else "${deletion.size} ${tr("条下载记录")}", …)
 * Text(tr("未完成的任务会停止，已存入书架的书籍保留。"), …)
 * ```
 *
 * 反面口径（1.6.7 及更早的端口）：把选中的书名拼成一句「"A"、"B"、"C" 的下载记录将被移除。」
 * —— 书名一多就溢出两行、被 `maxLines = 2` 截断，而且「n 条」这个真正有用的计数消失。
 * 计数取的是**选中行数**（`deletion.size`），不是去重后的书名数。
 */
export function downloadDeletionNotice(titles: readonly string[]): { title: string; body: string } {
  return {
    title: titles.length === 1 ? (titles[0] ?? '') : `${String(titles.length)} ${tr('条下载记录')}`,
    body: tr('未完成的任务会停止，已存入书架的书籍保留。'),
  };
}

/**
 * `NovelDownloadPanel.kt:317-322` 的 `Row(Modifier.pullOutCombinedClickable(
 * onClick = { if (selecting) onSelect() }, onLongClick = onSelect))` 在 DOM 上的替身。
 *
 * Compose 的 `combinedClickable` 与 Web 的 `click` 不是同一套判据：
 *   · 长按在**计时器到点**时派发（不是抬手时），所以未进入多选也能长按选中；
 *   · 抬手后浏览器仍可能补一个 `click`，若不吞掉，多选态下就是「长按选中 → click 又取消」；
 *   · 位移超过 touchSlop（滚动列表）后既不能再长按，也不能在抬手时当成点击；
 *   · 内层按钮（暂停/删除/勾选）自带 `clickable`，Compose 里会消费指针，
 *     因此从按钮上开始的手势不属于整行 —— 这里同样不启动整行长按。
 *
 * 两个阈值取 Android `ViewConfiguration` 的默认值：长按 500ms、touchSlop 8dp。
 */
export const DOWNLOAD_ROW_LONG_PRESS_MS = 500;
export const DOWNLOAD_ROW_TOUCH_SLOP_PX = 8;
/**
 * 长按之后吞掉「补发 click」的时间窗。
 *
 * 浏览器在长按抬手后补发的 click 紧跟 pointerup；给 800ms 足够覆盖这段延迟，
 * 又短到不会误吞用户紧接着的、真实的一次点击。
 */
export const DOWNLOAD_ROW_CLICK_SUPPRESS_MS = 800;

/** 手势起点落在内层可交互元素上时，整行的 combinedClickable 不接管。 */
function downloadRowGestureStartsOnControl(target: EventTarget | null): boolean {
  return target instanceof Element
    && target.closest('button, a, input, select, textarea, [role="button"], [role="link"]') !== null;
}

interface DownloadRowHoldState {
  timer: number | null;
  pointerId: number | null;
  startX: number;
  startY: number;
  moved: boolean;
  /**
   * 长按之后「补发的 click」的抑制窗口（`Date.now()` 截止）。
   *
   * 用截止时刻而不是永久布尔量：某些平台的长按在抬手时**不**补 click，
   * 布尔量会一直留到下一次键盘/辅助技术触发的合法 click 才被消费掉。
   */
  suppressClickUntil: number;
}

export function DownloadRow({ title, detail, state, selecting, checked, cover, onSelect, onPause, onResume, onRetry, onRemove }: {
  title: string;
  detail: string;
  state: DownloadState;
  selecting: boolean;
  checked: boolean;
  /** Kotlin L324-329 的 `Box(44×62) { WenkuIcon(Book/Image); FavoriteCover(localCover, book.cover, …) }`。 */
  cover: ReactNode;
  onSelect(): void;
  onPause(): void;
  onResume(): void;
  onRetry(): void;
  onRemove(): void;
}) {
  const statusText = downloadRowStatusText(state);
  /*
   * 手势过程量只放在 ref 里：`pointermove` 每帧都来，用 state 会让整行（含封面/进度环）
   * 每帧重渲染；而长按/点击的判定结果只在事件里读写，不需要参与渲染。
   */
  const hold = useRef<DownloadRowHoldState>({
    timer: null,
    pointerId: null,
    startX: 0,
    startY: 0,
    moved: false,
    suppressClickUntil: 0,
  });
  /*
   * 定时器回调与 DOM click 之间可能隔了一次渲染（`selecting` 刚被 toggle、父组件
   * 重建了 `onSelect`），所以长按到点时读的是**最近一次提交**的 props。
   * 只在 effect 里写 ref —— 渲染期写 ref 是 `react-hooks/refs` 明令禁止的。
   */
  const latest = useRef({ onSelect, selecting });
  useEffect(() => {
    latest.current = { onSelect, selecting };
  });

  const clearHoldTimer = useCallback((): void => {
    if (hold.current.timer !== null) {
      window.clearTimeout(hold.current.timer);
      hold.current.timer = null;
    }
  }, []);

  /* 卸载时不能把定时器留给一个已经不在树上的行（会在宿主卸载后触发 onSelect）。 */
  useEffect(() => clearHoldTimer, [clearHoldTimer]);

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const state = hold.current;
    clearHoldTimer();
    state.pointerId = event.pointerId;
    state.startX = event.clientX;
    state.startY = event.clientY;
    state.moved = false;
    state.suppressClickUntil = 0;
    /*
     * Kotlin 的内层 `AppIconButton` 有自己的 `clickable`，指针在按下时就被内层消费，
     * 整行的 combinedClickable 根本不会启动。DOM 没有这层竞争，于是在这里显式让开：
     * 起点在内层按钮/链接上时不武装整行长按（否则「按住删除键 500ms」会顺带选中行）。
     */
    if (downloadRowGestureStartsOnControl(event.target)) {
      state.pointerId = null;
      return;
    }
    /* 手指划出这一行再抬起也要收到 pointerup/pointercancel，否则计时器会一直挂着。 */
    const element = event.currentTarget;
    if (typeof element.setPointerCapture === 'function') {
      try {
        element.setPointerCapture(event.pointerId);
      } catch {
        /* 合成事件的 pointerId 可能已失效；没有隐式捕获也不影响桌面端 */
      }
    }
    state.timer = window.setTimeout(() => {
      const current = hold.current;
      current.timer = null;
      if (current.moved) return;
      /* 到点即派发（Kotlin `combinedClickable` 的 onLongClick 也在计时器到点时触发）。 */
      current.suppressClickUntil = Date.now() + DOWNLOAD_ROW_CLICK_SUPPRESS_MS;
      latest.current.onSelect();
    }, DOWNLOAD_ROW_LONG_PRESS_MS);
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>): void => {
    const state = hold.current;
    if (state.pointerId !== event.pointerId) return;
    if (Math.hypot(event.clientX - state.startX, event.clientY - state.startY) <= DOWNLOAD_ROW_TOUCH_SLOP_PX) {
      return;
    }
    /* 触屏滚动：越过 touchSlop ⇒ 这次是滚动，长按作废，抬手也不算点击。 */
    state.moved = true;
    clearHoldTimer();
  };

  const finishHold = (event: React.PointerEvent<HTMLDivElement>): void => {
    const state = hold.current;
    if (state.pointerId !== event.pointerId) return;
    clearHoldTimer();
    state.pointerId = null;
    if (event.type === 'pointercancel') {
      /*
       * 取消（系统手势、来电）之后不会有 click：抑制窗口要就地清掉，
       * 否则它会被下一次键盘/辅助技术触发的合法 click 消费掉。
       */
      state.moved = false;
      state.suppressClickUntil = 0;
    }
    /* pointerup 后抑制窗口留给紧跟的 click 消费 —— 由 `onClick` 负责清。 */
  };

  const onClick = (): void => {
    const state = hold.current;
    if (Date.now() < state.suppressClickUntil) {
      /* 长按已经 toggle 过一次，浏览器补发的 click 不能再 toggle 回去。 */
      state.moved = false;
      state.suppressClickUntil = 0;
      return;
    }
    if (state.moved) {
      /* 滚动/拖动的收尾 click 不是点击。 */
      state.moved = false;
      return;
    }
    /* Kotlin `onClick = { if (selecting) onSelect() }`：常态点击不做任何事。 */
    if (latest.current.selecting) latest.current.onSelect();
  };

  return <li className="download-center__task">
    <div
      className="download-center__row"
      onClick={onClick}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={finishHold}
      onPointerCancel={finishHold}
    >
      {cover}
      <div className="download-center__book">
        <strong>{title}</strong>
        {detail === '' ? null : <small>{detail}</small>}
        {/* Kotlin L340：`maxLines = if (state is DownloadState.Error) 2 else 1` —— 错误两行，其余一行。 */}
        <p
          className={state.kind === 'Error' ? 'download-center__error' : 'download-center__status'}
          data-download-status-lines={state.kind === 'Error' ? 2 : 1}
        >{statusText}</p>
        {state.kind === 'Downloading' && state.downloadedBytes > 0 && state.totalBytes > 0
          ? <small>{downloadBytes(state.downloadedBytes)} / {downloadBytes(state.totalBytes)}</small>
          : null}
      </div>
      {selecting ? (
        <button
          type="button"
          className="lib-icon-button"
          aria-label={checked ? tr('取消选择') : tr('选择')}
          aria-pressed={checked}
          /*
           * 同一次点击不能既走按钮又走外层行的 `onClick`（`NovelDownloadPanel.kt:316-342` 里
           * 两者是 Compose 嵌套 `clickable`，内层会消费指针：点勾选按钮只触发一次 `onSelect`）。
           * DOM 事件会冒泡到 `.download-center__row`，不拦住就是「先加后删」两次 toggle ——
           * 勾选按钮看起来点不动，只有点行内其它位置才选中。
           */
          onClick={(event) => { event.stopPropagation(); onSelect(); }}
        >{checked ? '✓' : '○'}</button>
      ) : (
        <>
          {state.kind === 'Pending' && <DownloadRing progress={null} />}
          {state.kind === 'Downloading' && <>
            <button type="button" className="lib-icon-button" aria-label={tr('暂停')} onClick={onPause}>Ⅱ</button>
            <DownloadRing
              progress={state.totalBytes > 0 || state.progress > 0 ? Math.min(1, Math.max(0, state.progress)) : null}
            />
          </>}
          {state.kind === 'Paused' && <button type="button" className="lib-icon-button" aria-label={tr('继续')} onClick={onResume}>▶</button>}
          {state.kind === 'Error' && <button type="button" className="lib-icon-button" aria-label={tr('重新获取并重试')} onClick={onRetry}>↻</button>}
          <button type="button" className="lib-icon-button" aria-label={tr('删除记录')} onClick={onRemove}>×</button>
        </>
      )}
    </div>
  </li>;
}

function DownloadCenter({ runtime, visible, origin, onDismissComplete }: {
  runtime: LibraryRuntime;
  visible: boolean;
  origin: PaperOriginInput;
  onDismissComplete(): void;
}) {
  const vm = runtime.viewModel;
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLElement | null>(null);
  const selectionBarRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<PaperPageTransitionController | null>(null);
  const visibleRef = useRef(visible);
  useLayoutEffect(() => { visibleRef.current = visible; }, [visible]);
  const [tasks, setTasks] = useState<DownloadTaskRecord[]>([]);
  const [states, setStates] = useState<Map<string, DownloadState>>(new Map());
  const [preps, setPreps] = useState(() => vm.preparingDownloadsState.value);
  const [comics, setComics] = useState(() => [...(runtime.comicDownloads?.tasks().values() ?? [])]);
  const [picking, setPicking] = useState(vm.formatPickerBookState.value !== null);
  const [deletion, setDeletion] = useState<{ titles: readonly string[]; run(): void } | null>(null);
  const [selection, setSelection] = useState<readonly string[]>([]);
  const [selectionMode, setSelectionMode] = useState(false);
  /*
   * 多选底栏（`.download-center__selection-bar`）是绝对定位的覆盖层，列表靠
   * `padding-bottom` / `scroll-padding-bottom` 给它让位。固定 64px 只在「两个按钮
   * 单行、默认字号」时够用：本地化文案变长或系统大字号让按钮换行后底栏会变高，
   * 最后一行仍会被盖住。这里量底栏的真实高度（含换行后的按钮与
   * `env(safe-area-inset-bottom)`），写到 CSS 变量上；量到之前 CSS 用默认单行高度兜底。
   */
  const [selectionBarHeight, setSelectionBarHeight] = useState<number | null>(null);
  const updateBackdrop = useCallback((progress: number) => {
    const overlay = overlayRef.current;
    if (overlay === null) return;
    overlay.style.setProperty('--download-center-scrim-center', String(0.25 * progress));
    overlay.style.setProperty('--download-center-scrim-edge', String(0.35 * progress));
  }, []);
  useLayoutEffect(() => {
    if (picking) {
      controllerRef.current?.dispose();
      controllerRef.current = null;
      if (!visible) onDismissComplete();
      return;
    }
    const sheet = sheetRef.current;
    if (sheet === null) return;
    let controller = controllerRef.current;
    if (controller === null) {
      controller = createPaperPageTransitionController(sheet, {
        origin,
        mode: 'paper',
        initialProgress: visible ? 0 : 1,
        onProgress: updateBackdrop,
      });
      controllerRef.current = controller;
    } else controller.setOrigin(origin);

    let cancelled = false;
    void (visible ? controller.open() : controller.close()).then((result) => {
      if (!cancelled && result === 'finished' && !visibleRef.current) onDismissComplete();
    });
    return () => { cancelled = true; };
  }, [visible, origin, picking, onDismissComplete, updateBackdrop]);
  useLayoutEffect(() => () => {
    controllerRef.current?.dispose();
    controllerRef.current = null;
  }, []);
  const dismiss = useCallback(() => { setDeletion(null); closeDownloadCenter(); }, []);
  const exitSelection = useCallback(() => { setSelection([]); setSelectionMode(false); }, []);
  useEffect(() => {
    let disposed = false, signature: string | undefined, revision = 0;
    const update = (next: Map<string, DownloadState>) => {
      if (disposed) return;
      setStates(next);
      const fingerprint = [...next].map(([key, state]) => key + ':' + state.kind).join('|');
      if (fingerprint === signature) return;
      signature = fingerprint;
      const current = ++revision;
      void vm.allDownloadTasks().then((rows) => { if (!disposed && current === revision) setTasks(rows); }).catch(() => {});
    };
    void vm.downloadStates().then(update).catch(() => {});
    const offStates = vm.subscribeDownloadStates(update);
    const offPreps = vm.preparingDownloadsState.subscribe(setPreps);
    const offPicker = vm.formatPickerBookState.subscribe((book) => setPicking(book !== null));
    const offComics = runtime.comicDownloads?.subscribeTasks((items) => setComics([...items.values()]));
    return () => { disposed = true; offStates(); offPreps(); offPicker(); offComics?.(); };
  }, [runtime, vm]);
  // Kotlin L193 `LaunchedEffect(rows.isEmpty()) { if (rows.isEmpty()) exitSelection() }`
  const persisted = new Set(tasks.map((task) => taskId(task.sourceId, originalBookId(task.id, task.sourceId))));
  const preparations = [...preps].filter(([key]) => !persisted.has(key));
  // 受保护分类的判定要用到分类表与隐私快照（`HomeScreen.kt:334-344` 的同一条判据）。
  const categories = useAppStore((state) => state.categories);
  const privacyService = getPrivacyService();
  const privacy = useSyncExternalStore(privacyService.subscribe, privacyService.getSnapshot, privacyService.getSnapshot);
  /*
   * `downloadedCovers` 的 iOS 取法：按**书籍身份**（`sourceId + 资源 id`）查已入库行。
   * 为什么不是 `localCovers[task.filePath]` —— 见 `LocalCoverSource` 的注释：
   * iOS 的入库会重写到 `imports/<uuid>/`，`task.filePath` 永远对不上书行。
   *
   * 数据源是宿主注入的 `BookRepository`（`getBookBySourceResource`，与
   * `LibraryViewModel.localNovel` 同一个查询）。只按当前表里出现的身份各查一次并缓存，
   * 任务/书源不变就不重复查。
   */
  const [localCovers, setLocalCovers] = useState<ReadonlyMap<string, LocalCoverSource>>(new Map());
  /*
   * `tasks` / `comics` 是 state 数组（只在真的变化时换引用），直接当依赖即可；
   * 不能把派生出来的身份数组当依赖 —— 它每帧都是新引用，会每帧重查。
   */
  useEffect(() => {
    const repository = getBookRepository();
    if (repository === null) return undefined;
    const identities = [
      ...tasks.map((task) => ({ sourceId: task.sourceId, resourceId: originalBookId(task.id, task.sourceId) })),
      ...comics.map((task) => ({ sourceId: task.book.sourceId, resourceId: task.book.id })),
    ];
    if (identities.length === 0) return undefined;
    let cancelled = false;
    void (async () => {
      const entries = await Promise.all(identities.map(async ({ sourceId, resourceId }) => {
        const book = await repository.getBookBySourceResource(sourceId, resourceId).catch(() => null);
        return [localCoverIdentity(sourceId, resourceId), book] as const;
      }));
      if (cancelled) return;
      const next = new Map<string, LocalCoverSource>();
      for (const [key, book] of entries) {
        if (book !== null) next.set(key, book);
      }
      setLocalCovers(next);
    })().catch(() => {});
    return () => { cancelled = true; };
  }, [tasks, comics]);
  const rows: TransferRow[] = [];
  /*
   * Kotlin L157-159 `if (task.id != id && tasks.any { it.id == id }) task.id else id`
   * —— 判断「同表里是否已经存在规范 id 的行」要用**整张任务表**的 id 集合。
   */
  const persistedTaskIds = new Set(tasks.map((task) => task.id));
  for (const [key, prep] of preparations) {
    rows.push({
      key: 'novel:' + key,
      id: key,
      book: prep.book,
      state: prep.state,
      chapterTitle: null,
      isComic: false,
      // 预处理行还没有入库：Kotlin 里同样查不到 `localCovers` 条目。
      localCover: null,
      localCoverBook: null,
    });
  }
  for (const task of tasks) {
    const id = originalBookId(task.id, task.sourceId), canonical = taskId(task.sourceId, id);
    const localBook = localCovers.get(localCoverIdentity(task.sourceId, id)) ?? null;
    rows.push({
      key: novelRowKey(task, persistedTaskIds),
      id: task.id,
      book: createSearchBook({ id, sourceId: task.sourceId, title: task.title, author: task.author, format: task.format, cover: task.coverUrl }),
      // Kotlin L148 `states[id]` —— 查表键是**规范 id**，与行 key（可能是老行 id）不同。
      state: states.get(canonical) ?? novelTaskState(task),
      chapterTitle: null,
      isComic: false,
      localCover: localBook?.coverUri ?? null,
      localCoverBook: localBook,
    });
  }
  for (const task of comics) {
    const key = comicDownloadTaskId(task.book, task.chapterId);
    const localBook = localCovers.get(localCoverIdentity(task.book.sourceId, task.book.id)) ?? null;
    rows.push({
      key,
      id: key,
      book: task.book,
      state: comicTaskState(task),
      chapterTitle: task.chapter.title,
      isComic: true,
      localCover: localBook?.coverUri ?? null,
      localCoverBook: localBook,
      comic: task,
    });
  }
  const sorted = sortTransferRows(rows.map((row) => ({ ...row, done: row.state.kind === 'Success' })));
  const keys = sorted.map((row) => row.key);
  const selected = selection.filter((key) => keys.includes(key));
  const allSelected = selectionMode && sorted.length > 0 && selected.length === sorted.length;
  /*
   * NovelDownloadPanel.kt:194 — 空表必须退出多选，而不只是暂时隐藏底栏。
   * 外部任务流也会清空列表；如果保留旧 key，同一本书重新下载时会被自动选中。
   * 在当前组件提交空表前重置，避免首帧仍显示“已选择 0 / 0”。
   */
  if (selectionMode && sorted.length === 0) {
    exitSelection();
  }
  const effectiveSelectionMode = selectionMode && sorted.length > 0;
  /*
   * `ResizeObserver` 的首次观测在下一帧渲染步骤前送达，所以首帧先用 CSS 里的
   * 默认底栏高度（72px + 安全区）兜底，随后无缝切到实测值；换行、字体替换、
   * 旋转（安全区变化）都会再次回调。底栏随多选态挂载/卸载，隐藏或卸载时
   * 直接 disconnect，不留观察器。
   */
  useLayoutEffect(() => {
    const bar = selectionBarRef.current;
    if (!visible || !effectiveSelectionMode || bar === null) return undefined;
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => {
      const height = bar.getBoundingClientRect().height;
      /* 0 高（尚未布局 / 隐藏宿主）不能覆盖首帧兜底，否则底栏会反盖最后一行。 */
      if (height <= 0) return;
      setSelectionBarHeight((previous) => (previous === height ? previous : height));
    });
    observer.observe(bar, { box: 'border-box' });
    return () => { observer.disconnect(); };
  }, [effectiveSelectionMode, visible]);
  const selectionBarStyle = selectionBarHeight === null
    ? undefined
    : ({ '--download-center-selection-bar-height': `${String(selectionBarHeight)}px` } as CSSProperties);
  const toggle = useCallback((key: string) => {
    setSelectionMode(true);
    setSelection((prev) => (prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]));
  }, []);
  /**
   * 漫画行的暂停/删除 —— 必须给 `(chapterId, book)` 这一对，不能只给行的 `key`。
   *
   * `ComicDownloadManager.resolve(chapterId, book)` 的解析顺序是
   * `book?.let { taskId(it, chapterId) } ?: 按 chapterId 唯一匹配`，
   * 而行的 `key` 是**复合任务标识**（`comic:<len>:<sid><len>:<bid><chapterId>`），
   * 不是 `chapterId`：把它当 chapterId 传进去，`taskId(book, key)` 拼出的 id
   * 谁都不匹配，于是暂停/删除**静默变成空操作**（行仍停在 DOWNLOADING，
   * 删除确认框关掉后行还在、`comics_*` 目录也不清理）。
   *
   * 走 `runtime.comicDownloads`（本组件已经用它拿 `tasks()` / 订阅任务）并带上
   * 该行**自己的** `book`：解析出的正是这一行的任务 id，与
   * `ui/lib/comicDownloadActions.ts` 的 `pause(chapter.id, book)` 同一入口。
   * 不经 `vm.pauseComicChapter(chapterId)` 是因为那条路径会用
   * `vm.comicBookState`（当前目录页那本书，可能为 null 或是另一本）当 book。
   */
  const pauseComic = useCallback((task: ComicDownloadTask) => {
    runtime.comicDownloads?.pause(task.chapterId, task.book);
  }, [runtime]);
  const cancelComic = useCallback((task: ComicDownloadTask) => {
    runtime.comicDownloads?.cancel(task.chapterId, task.book);
  }, [runtime]);
  const count = preparations.length + tasks.length + comics.length;
  useEffect(() => {
    const back = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || picking || !visible) return;
      event.stopPropagation(); event.preventDefault();
      // Kotlin L192 `BackHandler(selecting && deletion.isEmpty()) { exitSelection() }`
      if (effectiveSelectionMode && deletion === null) { exitSelection(); return; }
      if (deletion) setDeletion(null); else dismiss();
    };
    window.addEventListener('keydown', back, true);
    return () => window.removeEventListener('keydown', back, true);
  }, [deletion, dismiss, effectiveSelectionMode, exitSelection, picking, visible]);
  if (picking) return null;
  return <div ref={overlayRef} className="download-center__overlay" aria-hidden={!visible} onClick={dismiss}>
    <section ref={sheetRef} className="download-center" role="dialog" aria-modal="true" aria-hidden={!visible} inert={!visible} aria-label={tr('下载任务')} data-testid="download_task_panel" style={selectionBarStyle} onClick={(event) => event.stopPropagation()}>
      <header className="download-center__row">
        <h2>{tr('下载任务')}</h2>
        <button type="button" className="lib-sheet__text-button" onClick={selectionMode ? exitSelection : dismiss}>
          {selectionMode ? tr('退出多选') : tr('收起')}
        </button>
      </header>
      {/* Kotlin L211-226 概览行：多选态是「已选择 n / total」，否则「n 项」，右侧是切换按钮。 */}
      <div className="download-center__row">
        <h3 className="download-center__section">
          {selectionMode ? `${tr('已选择')} ${String(selected.length)} / ${String(sorted.length)}` : `${String(count)} ${tr('项')}`}
        </h3>
        <button
          type="button"
          className="lib-sheet__text-button"
          aria-pressed={selectionMode}
          disabled={sorted.length === 0}
          onClick={() => (selectionMode ? exitSelection() : setSelectionMode(true))}
        >
          {selectionMode ? tr('退出多选') : tr('多选')}
        </button>
      </div>
      <ul className={`download-center__list${effectiveSelectionMode ? ' download-center__list--selecting' : ''}`}>
        {sorted.map((row) => {
          const resume = () => (row.comic === undefined ? undefined : vm.downloadComicChapter(row.comic.book, row.comic.chapter));
          /*
           * Kotlin L228-231：书源按 `row.book.sourceId` 取，交给 `FavoriteCover` 补封面请求头
           * （Referer / 登录 Cookie）。同步查已安装表，不发请求；书源未安装时是 `null`
           * —— 那就只保留本地已批准封面。
           */
          const source = runtime.sourceManager?.getSource(row.book.sourceId)
            ?? vm.getSource(row.book.sourceId);
          // 受保护分类未解锁时不解析任何封面（含本地图）。
          const hidden = downloadCoverHidden(row.localCoverBook, categories, privacy);
          return <DownloadRow
            key={row.key}
            title={row.book.title}
            detail={transferRowSubtitle(row.chapterTitle, row.book.format, source?.name ?? null)}
            state={row.state}
            selecting={effectiveSelectionMode}
            checked={selected.includes(row.key)}
            cover={<DownloadRowCover
              local={row.localCover}
              remote={row.book.cover}
              source={source}
              isComic={row.isComic}
              hidden={hidden}
            />}
            onSelect={() => { toggle(row.key); }}
            onPause={() => { if (row.comic !== undefined) pauseComic(row.comic); else vm.pauseDownload(row.id); }}
            onResume={() => { if (row.isComic) resume(); else vm.resumeDownload(row.id); }}
            onRetry={() => { if (row.isComic) resume(); else vm.startDownloadWithFormat(row.book, row.book.format || null, row.id); }}
            onRemove={() => { setDeletion({ titles: [row.book.title], run: () => { if (row.comic !== undefined) cancelComic(row.comic); else vm.cancelDownload(row.id); } }); }}
          />;
        })}
        {count === 0 && <li className="download-center__empty"><strong>{tr('暂无下载任务')}</strong></li>}
      </ul>
      {/* Kotlin L250-277：多选底栏浮在列表之上（L317-350 SelectionActionBar）。 */}
      {effectiveSelectionMode && <div ref={selectionBarRef} className="download-center__selection-bar">
        <button
          type="button"
          className="lib-sheet__text-button"
          aria-pressed={allSelected}
          onClick={() => { setSelection(allSelected ? [] : keys); }}
        >
          {allSelected ? tr('取消全选') : tr('全选')}
        </button>
        <button
          type="button"
          className="lib-sheet__text-button"
          disabled={selected.length === 0}
          onClick={() => {
            const picked = sorted.filter((row) => selected.includes(row.key));
            setDeletion({
              titles: picked.map((row) => row.book.title),
              run: () => { for (const row of picked) { if (row.comic !== undefined) cancelComic(row.comic); else vm.cancelDownload(row.id); } },
            });
          }}
        >
          {tr('删除所选')}
        </button>
      </div>}
    </section>
    {deletion && visible && <div className="download-center__confirm-shade" onClick={(event) => { event.stopPropagation(); setDeletion(null); }}>
      <div className="lib-dialog" role="alertdialog" aria-modal="true" aria-label={tr('删除下载记录？')} onClick={(event) => event.stopPropagation()}>
        <h3 className="lib-dialog__title">{tr('删除下载记录？')}</h3>
        {/* Kotlin L275-280：标题行是书名（多条时是「n 条下载记录」），正文是固定的那句。 */}
        <p className="lib-dialog__subtitle">{downloadDeletionNotice(deletion.titles).title}</p>
        <p className="lib-dialog__subtitle">{downloadDeletionNotice(deletion.titles).body}</p>
        <div className="download-center__confirm-actions">
          <button type="button" className="lib-sheet__text-button" onClick={() => setDeletion(null)}>{tr('保留')}</button>
          <button type="button" className="lib-sheet__text-button" onClick={() => { setDeletion(null); deletion.run(); if (effectiveSelectionMode) exitSelection(); }}>{tr('删除')}</button>
        </div>
      </div>
    </div>}
  </div>;
}

export function GlobalDownloadCenter() {
  const visible = useSyncExternalStore(subscribe, get, get);
  const present = useSyncExternalStore(subscribe, getPresent, getPresent);
  const ready = useAppStore((state) => state.libraryReady);
  const runtime = ready ? getLibraryRuntime() : null;
  const onDismissComplete = useCallback(() => {
    if (get()) return;
    const focusTarget = openingFocusTarget;
    openingFocusTarget = null;
    openingOrigin = null;
    if (focusTarget?.isConnected) focusTarget.focus({ preventScroll: true });
    presenting = false;
    for (const listener of listeners) listener();
  }, []);
  return (visible || present) && runtime
    ? createPortal(<DownloadCenter runtime={runtime} visible={visible} origin={openingOrigin} onDismissComplete={onDismissComplete} />, document.body)
    : null;
}
