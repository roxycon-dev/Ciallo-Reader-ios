/**
 * Port of Android `god/GodReaderBinding.kt` (line by line) + `god/GodStarRating.kt`
 * 的**可交互半边**与 `god/GodMomentSheet.kt` 的表单判定 —— **纯逻辑部分**。
 *
 * Kotlin 行号映射（`novel-reader/app/src/main/java/com/example/god/`）：
 *
 * `GodReaderBinding.kt`（163 行 / 147 非空）：
 *   - 21-48   `class GodMomentBinding`（`onOpenCurrent` / `request` / `enabled` /
 *              `openEdit`）→ `GodReaderBinding` + `createGodReaderBinding()` /
 *              `godBindingEnabled()` / `godBindingOpenEdit()`
 *   - 45      `(existing.source as? CoverSource.ComicPage)?.pageIndex ?: 0` → `godBindingOpenEdit`
 *   - 56-84   `rememberGodMomentBinding(ctx, pages, currentPage)` → `godBindingBuildRequest()`
 *   - 64      `if (ctx != null)` 的 null 门 → `godBindingBuildRequest` 返回 `null`
 *   - 70      `latestPage().coerceIn(0, (latestPages.size - 1).coerceAtLeast(0))`
 *              → `godBindingClampPageIndex()`
 *   - 96-97   `val request = binding.request ?: return` / `val context = ctx ?: return`
 *              → `null` 即"不渲染"
 *   - 100-106 `remember(request.bookId, request.chapterId)` + `LaunchedEffect` + 加载门
 *              → `godBindingLoadKey()`（门控 key 的纯计算）
 *   - 110     `BackHandler { binding.request = null }` → 宿主用 `null` 关闭（同构）
 *   - 112-122 `GodMomentSheet(...)` 调用 → 组件 `GodMomentSheet.tsx`
 *   - 125-127 `godContextWithLoader(ctx, loader)` → `godContextWithLoader()`
 *   - 132-135 `rememberGodEditBinding()` → `createGodReaderBinding()`
 *   - 141-183 `GodMomentEditHost(...)`（含 167-170 远程 loader 按需构建）→
 *              `godBindingNeedsRemoteLoader()` + 宿主 `useEffect`
 *   - 3-12    Compose 依赖 import → 见"适配"节
 *
 * `GodStarRating.kt` 的可交互半边（313 行 / 297 非空）：
 *   - 52-54   `GOD_RATING_MIN/MAX/STEP` → 复用 `@core/god/godTypes` 同名常量（已端口）
 *   - 56-58   `Float.coerceRating()` → `clampGodRating()`（已端口于 godTypes.ts L91-95）
 *   - 85      `var lastHaptic by remember { mutableFloatStateOf(rating) }`
 *              → `godRatingShouldHaptic(next, last)`（跳过 Web 触觉，仅保留判定）
 *   - 87-94   `sparkKey` 自增（评分变化才 +）→ `nextGodSparkKey(sparkKey, rating, lastRating)`
 *   - 96-104  `fun commit(raw)`：`coerceRating` → 相等则 return → 触觉 → `onRatingChange`
 *              → `godRatingCommit(rating, raw, lastHaptic)` 返回 `{ value, changed, haptic }`
 *   - 111-120 `detectTapGestures { offset -> commit((offset.x / w) * 5f).coerceIn(MIN, MAX) }`
 *              → `godRatingFromX(x, width)`
 *   - 121-134 `detectHorizontalDragGestures { commit((position.x / w) * 5f).coerceIn(MIN,MAX) }`
 *              → `godRatingFromX(x, width)`（同一换算，抽成一个函数）
 *   - 113/122 `if (!enabled) return@pointerInput` → `godRatingIsInteractive(enabled)`
 *   - 138     `val filled = (rating - (i - 1)).coerceIn(0f, 1f)` → `godStarFill(rating, index1)`
 *   - 185     `val target = if (filled > 0f) 1f else 0.82f` → `godStarScaleTarget(filled)`
 *   - 196-233 `GodStar`（Canvas：底轨 / 微光 / clipRect 半星 / 描边）→ SVG，见组件
 *   - 236-268 `GodSparks`（6 粒金屑 520ms）→ `godSparkParticles(progress)`（纯计算）
 *   - 175-239 单颗星的绘制与金屑在组件层；此处只导出可测的数学
 *   - 286-319 `GodStarsReadonly` → **已端口**于 `GodRankingShared.tsx` L200-272，本文件不重复
 *
 * `GodMomentSheet.kt` 的表单判定（本文件只取纯逻辑，组件部分见 `GodMomentSheet.tsx`）：
 *   - 221-223 `TITLE_MAX` / `NOTE_MAX` / `SHEET_HEIGHT_FRACTION` → 复用 godTypes + 本文件常量
 *   - 261-265 `coverSourceTag` 初值 = `(existing?.source ?: ComicPage(initialPageIndex)).toTag()`
 *              → `godSheetInitialCoverTag()`
 *   - 270-272 `cropTag` 初值 = `(existing?.crop ?: CropParams.DEFAULT).toTag()` → 宿主 + `godSheetNormalizedCropTag()`
 *   - 274-280 `rating` / `titleCustom` / `titleText` / `note` 初值 →
 *              `godSheetInitialRating()` / `godSheetInitialTitleState()`
 *   - 283-284 `defaultTitle` / `shownTitle` → `godSheetDefaultTitle()` / `godSheetShownTitle()`
 *   - 346-355 `val dirty = remember(...)` 全量未保存判定 → `godSheetIsDirty()`
 *   - 287     `var coverRetry by remember(coverSourceTag) { mutableIntStateOf(0) }`
 *              （换来源归零）→ `godSheetPickPage()` 的 `retry` 分支
 *   - 288/290 `sourceBitmap` / `loadingCover` 的 `remember(coverSourceTag, coverRetry, …)` 键
 *              → `godSheetCoverLoadKey()`
 *   - 493     `if (coverSource == ComicPage(idx) && !loadingCover && sourceBitmap == null) coverRetry++`
 *              → `godSheetShouldRetryCover()` + `godSheetPickPage()`（`+1`，不是置 1）
 *   - 492-496 `onPickPage` 整体 → `godSheetPickPage()`
 *   - 287/493 「宿主 epoch」的适配物（本端口把解码 `LaunchedEffect` L299 抬到了
 *              `GodEditorPage.GodEditorSheet`）→ `godSheetCoverEpochAfterSelect()`
 *   - 382-383 保存时 `coverSource.toTag()` / `crop.toTag()` 落库 → 见下「修正」第 2 条
 *
 * `GodPull.kt` 的提示胶囊门控（GodPull.kt L293-320 `GodHintCapsule`）：
 *   - 295     `text: String = "继续滑动 · 标记神回"` → `GOD_HINT_CAPSULE_TEXT`
 *   - 300-305 `animateFloatAsState` + `if (alpha <= 0.01f) return` → `godHintCapsuleShouldRender()`
 *
 * 适配与跳过（原因）：
 *   - `@Composable` / `LaunchedEffect` / `remember` / `viewModel()` / `BackHandler`
 *     → 本文件是纯函数；组合部分在 `GodMomentSheet.tsx`（`useEffect` / `useState`）。
 *   - `viewModel()`（L98, L148）→ 直接用 `@core/god/godMoments` 的进程内 store +
 *     `GodMomentRepository`（已端口），无需 ViewModel 层。
 *   - `coil.ImageLoader`（L169 `com.example.ui.comicImageLoader(context)`）→
 *     `godBindingNeedsRemoteLoader()` 返回布尔，**loader 本身不注入**（声明为
 *     `GodCoverImageDecoder` 端口，见下）。
 *   - `performHapticFeedback` → 跳过（Web 无 API），仅保留 `haptic` 判定位。
 *   - `androidx.activity.compose.BackHandler` → 宿主用 `Escape` 键 + 遮罩点击关闭，
 *     语义等价（Kotlin 侧拦截的是系统返回键）。
 *
 * 本次逐行复核的修正：
 *   - `godSheetIsDirty()` 新增配套的 `godSheetNormalizedCropTag()`：Kotlin L344 比的是
 *     `crop.toTag()`，而 `crop = CropParams.parse(cropTag)`（L262）已经归一化过，
 *     直接比原始 `cropTag` 字符串会与安卓不同（同一组裁剪参数、不同字节时，
 *     安卓判「未改动」而 TS 判「已改动」→ 打开编辑窗就弹放弃确认）。
 *   - `godSheetInitialCoverTag()` 的 **existing 分支改为 parse → toTag**（Kotlin L263
 *     `existing.source.toTag()`）：此前直接返回 `existing.coverSource` 原始字节，
 *     导致非规范 tag 上 `dirty` 与保存落库都与安卓不同（详见该函数注释）。
 *   - `godSheetShouldRetryCover()` / `godSheetPickPage()` 的 **`coverRetry` 语义**：
 *     判等补上 `pageId === ''`（Kotlin 是 data class 整体相等），计数改为
 *     「同页失败 +1 / 换来源归零」而不是「置 1」（详见这两个函数的注释）。
 *   - `godBindingLoadKey()` 源码里的裸 NUL 字节改成 `\u0000` 转义（运行时同一个字符，
 *     但不再让整个文件被判成二进制）。
 *
 * 本轮（审计两条）复核结论 —— 一条「已正确，补证明」，一条「宿主侧确有缺陷，已修」：
 *   - **(a) 默认封面的 parse → tag 往返**：`godSheetInitialCoverTag()` 两个分支都过
 *     `toTag()`，`toTag ∘ parse` 对 App 自己写出的 tag 是恒等，故「打开 → 不改 →
 *     关闭 → 重开」得到同一枚封面；非规范历史字节在*首次打开*就被规范化（Kotlin
 *     L263 同），之后固定点稳定。**结论：无缺陷**，证据见
 *     `tests/unit/godReaderBindingCoverRoundTrip.test.tsx` §A。
 *   - **(b) `coverRetry` 语义**：面板内的计数器（`godSheetPickPage`）与 Kotlin
 *     L287/L493 一致；但宿主的解码 epoch（`GodEditorPage.GodEditorSheet` 的
 *     `observed.retry`）此前是「每次选择来源都 +1」—— 在「重选自己这一页 + 正在加载 /
 *     已有位图」时会多跑一次解码（在线页 = 一次多余的鉴权请求）。已收敛到
 *     `godSheetCoverEpochAfterSelect()`。证据见同一测试文件 §B。
 */

/* ══════════════ 请求 / 上下文模型（GodMomentModels.kt 已端口的类型在本文件补齐） ══════════════ */

import {
  GOD_RATING_MAX,
  GOD_RATING_MIN,
  clampGodRating,
  parseCoverSource,
  type CoverSource,
  type CropParams,
  type GodMoment,
} from './godTypes';

/** `GodPageRef`（GodMomentModels.kt L281-288）—— 页面引用（与阅读器解耦）。 */
export interface GodPageRef {
  id: string;
  /** 本地文件路径 或 在线 URL */
  source: string;
  remote: boolean;
  /** 在线页的请求头（在线源需要 referer/自定义头） */
  headers?: Readonly<Record<string, string>>;
}

/**
 * `GodPageRef.headers` 的 `Map<String, String> = emptyMap()`（GodMomentModels.kt L286）
 * → TS 用可选字段表达缺省，读处统一走 `?? {}`。
 */
export function godPageHeaderMap(ref: GodPageRef): Record<string, string> {
  return ref.headers ?? {};
}

/**
 * `godPageHeaders(headers, referer)`（GodMomentModels.kt L291-297）。
 * 已有源专用 Referer 时优先保留。
 */
export function godPageHeaders(
  headers: Readonly<Record<string, string>>,
  referer: string | null | undefined,
): Record<string, string> {
  const hasReferer = Object.keys(headers).some(
    (key) => key.toLowerCase() === 'referer',
  );
  if (referer === null || referer === undefined || referer.trim() === '' || hasReferer) {
    return { ...headers };
  }
  return { ...headers, Referer: referer };
}

/**
 * `GodMomentContext`（GodMomentModels.kt L250-262）——
 * 阅读器 → 神回窗口的上下文。`remoteLoader` 不再进模型（见 `GodCoverImageDecoder`）。
 */
export interface GodMomentContext {
  bookId: string;
  chapterId: string;
  bookTitle: string;
  chapterTitle?: string;
  chapterNumber?: number;
}

/** `GodMomentContext.enabled`（GodMomentModels.kt L261）。 */
export function godContextEnabled(ctx: GodMomentContext | null): boolean {
  return ctx !== null && ctx.bookId !== '' && ctx.chapterId !== '';
}

/**
 * `GodMomentRequest`（GodMomentModels.kt L266-277）——
 * 建立 / 更新神回的请求（阅读器触发 & 详情页编辑共用）。
 */
export interface GodMomentRequest {
  contentType: 'comic' | 'novel';
  bookId: string;
  chapterId: string;
  bookTitle: string;
  chapterTitle: string;
  chapterNumber: number;
  /** 本话全部页引用（页面选择器用） */
  pages: readonly GodPageRef[];
  /** 默认选中页（用户当前读到的页） */
  initialPageIndex: number;
}

/**
 * `GodMomentRequest` 的默认值（GodMomentModels.kt L267-276）——
 * `contentType = COMIC` / `chapterTitle = ""` / `chapterNumber = 0` /
 * `pages = emptyList()` / `initialPageIndex = 0`。
 */
export function createGodMomentRequest(
  init: Pick<GodMomentRequest, 'bookId' | 'chapterId' | 'bookTitle'> &
    Partial<GodMomentRequest>,
): GodMomentRequest {
  return {
    contentType: init.contentType ?? 'comic',
    bookId: init.bookId,
    chapterId: init.chapterId,
    bookTitle: init.bookTitle,
    chapterTitle: init.chapterTitle ?? '',
    chapterNumber: init.chapterNumber ?? 0,
    pages: init.pages ?? [],
    initialPageIndex: init.initialPageIndex ?? 0,
  };
}

/* ══════════════ 绑定对象（GodReaderBinding.kt L21-48） ══════════════ */

/**
 * `class GodMomentBinding`（GodReaderBinding.kt L21-48）——
 * `onOpenCurrent` / `request` 是 Compose 状态，TS 侧交给宿主 `useState`。
 * 这里只保留**请求的纯构造**与判定。
 */
export interface GodReaderBinding {
  /** 当前打开的神回请求（null = 窗口关闭） */
  request: GodMomentRequest | null;
}

/** `rememberGodEditBinding()` / `rememberGodMomentBinding(...)` 的初值（L62, L134）。 */
export function createGodReaderBinding(): GodReaderBinding {
  return { request: null };
}

/** `val enabled: Boolean get() = onOpenCurrent != null`（GodReaderBinding.kt L30）。 */
export function godBindingEnabled(
  onOpenCurrent: (() => void) | null,
): boolean {
  return onOpenCurrent !== null;
}

/**
 * `fun openEdit(existing, pages)`（GodReaderBinding.kt L36-47）。
 *
 * L45 `initialPageIndex = (existing.source as? CoverSource.ComicPage)?.pageIndex ?: 0`
 * —— 只有漫画页来源才带页号，相册 / 小说摘录一律回 0。
 */
export function godBindingOpenEdit(
  existing: GodMoment,
  pages: readonly GodPageRef[] = [],
  parseSource: (tag: string) => CoverSource,
): GodMomentRequest {
  const source = parseSource(existing.coverSource);
  const pageIndex = source.kind === 'comicPage' ? source.pageIndex : 0;
  return createGodMomentRequest({
    contentType: existing.contentType,
    bookId: existing.bookId,
    chapterId: existing.chapterId,
    bookTitle: existing.bookTitle,
    chapterTitle: existing.chapterTitle,
    chapterNumber: existing.chapterNumber,
    pages,
    initialPageIndex: pageIndex,
  });
}

/**
 * `idx = latestPage().coerceIn(0, (latestPages.size - 1).coerceAtLeast(0))`
 * （GodReaderBinding.kt L70）。空页列表时收敛到 0。
 */
export function godBindingClampPageIndex(currentPage: number, pageCount: number): number {
  const maxIndex = Math.max(0, pageCount - 1);
  if (!Number.isFinite(currentPage)) return 0;
  return Math.min(maxIndex, Math.max(0, Math.trunc(currentPage)));
}

/**
 * `rememberGodMomentBinding` 里的 `onOpenCurrent`（GodReaderBinding.kt L64-82）。
 *
 * `if (ctx != null)` 为假时返回 null（该场景未启用神回，L64）。
 * `contentType = GodContentType.COMIC` 固定（L72）。
 */
export function godBindingBuildRequest(
  ctx: GodMomentContext | null,
  pages: readonly GodPageRef[],
  currentPage: () => number,
): GodMomentRequest | null {
  if (ctx === null) return null;
  const idx = godBindingClampPageIndex(currentPage(), pages.length);
  return createGodMomentRequest({
    contentType: 'comic',
    bookId: ctx.bookId,
    chapterId: ctx.chapterId,
    bookTitle: ctx.bookTitle,
    chapterTitle: ctx.chapterTitle ?? '',
    chapterNumber: ctx.chapterNumber ?? 0,
    pages,
    initialPageIndex: idx,
  });
}

/**
 * 已有神回的加载门 key（GodReaderBinding.kt L100-105, L153-158）。
 *
 * Kotlin 用 `remember(request.bookId, request.chapterId)` + `LaunchedEffect` 一次性
 * 查库，未加载完成前 `if (!loaded) return`（L106, L159）不渲染窗口 ——
 * 表单各字段只在首帧组合时取 `existing` 初始化，早期用 `Flow + null` 会永远显示
 * 默认文字（L149-152 注释记录的用户实测 bug）。TS 侧用同一 key 挂载
 * `<GodMomentSheet key={…}>` 达到"重挂载 = 重新初始化"，语义完全一致。
 *
 * ⚠️ 分隔符是 NUL（`\u0000`），不是空串拼接：Kotlin 的 `remember(a, b)` 比较的是
 * **两个独立的值**，TS 只有一个字符串 key —— `bookId "ab" + chapterId "c"` 与
 * `bookId "a" + chapterId "bc"` 用空串拼都是 `"abc"`，换章节时窗口不重挂载，
 * 表单就用上一话的初始值渲染（正是 Kotlin L149-152 记录的那类 bug）。
 * NUL 不可能出现在 bookId（`sourceId::comicId` / 书籍主键）与 chapterId
 * （源章节 id / 章节主键）里，因此拼接无歧义。
 * 源码里写 `\u0000` **转义**而不是裸 NUL 字节：裸 NUL 会让 `file` / `grep` / 部分
 * 编辑器把整个文件判成二进制（本文件此前正因此无法被文本工具编辑）。
 */
export function godBindingLoadKey(request: GodMomentRequest): string {
  return `${request.bookId}\u0000${request.chapterId}`;
}

/**
 * `GodMomentEditHost` 的远程 loader 按需构建（GodReaderBinding.kt L164-170）：
 * `if (request.pages.any { it.remote }) comicImageLoader(context) else null`
 * —— 本地书没有远程页，不为纯本地场景拉起整套加载器。
 */
export function godBindingNeedsRemoteLoader(pages: readonly GodPageRef[]): boolean {
  return pages.some((page) => page.remote);
}

/**
 * `godContextWithLoader(ctx, loader)`（GodReaderBinding.kt L126-127）——
 * Kotlin `ctx.copy(remoteLoader = loader)`。TS 侧模型已无 loader 字段，
 * 该函数保留签名意图：原样返回 ctx（loader 由 `GodCoverImageDecoder` 端口承载）。
 */
export function godContextWithLoader(
  ctx: GodMomentContext,
  _loader: GodCoverImageDecoder | null,
): GodMomentContext {
  return ctx;
}

/* ══════════════ 封面解码端口（GodCoverEngine.loadPage/loadUri 的注入端口） ══════════════ */

/**
 * PORT — Android `GodCoverEngine.loadPage()` / `loadUri()` / `thumbnailOf()`
 * （GodCoverEngine.kt L104-139, L220-233）。**未实现，仅声明端口**。
 *
 * 裁剪与预览需要**位图**（不是 `<img>` 的 URL），因为：
 * 1. 旋转在后台线程算（GodCoverCropScreen.kt L81-85 `GodCoverEngine.rotate`）；
 * 2. 裁剪坐标要换算回"（旋转后）原图归一化矩形"（同文件 L266-275）；
 * 3. 缩略图需要按 `THUMB_MAX_EDGE = 320` 降采样（GodCoverEngine.kt L214）。
 *
 * 宿主实现用 `createImageBitmap` / `<canvas>`（见 `GodCoverCropPage.tsx` 头注）。
 */
export interface GodCoverImageDecoder {
  /** 按目标最长边降采样解码一页。失败返回 null。 */
  decodePage(ref: GodPageRef, maxEdge: number): Promise<GodDecodedImage | null>;
  /** 相册 Uri 解码。失败返回 null。 */
  decodeUri(uri: string, maxEdge: number): Promise<GodDecodedImage | null>;
  /** 缩略图（`GodCoverEngine.thumbnailOf`，THUMB_MAX_EDGE = 320）。 */
  thumbnail(image: GodDecodedImage): GodDecodedImage;
}

/** 平台位图句柄（web = `ImageBitmap`，由宿主注入；core 不认识 DOM）。 */
export type GodDecodedImage = unknown;

/** `GodCoverEngine.DECODE_MAX_EDGE = 1600`（GodCoverEngine.kt L79）。 */
export const GOD_DECODE_MAX_EDGE = 1600;

/** `GodCoverEngine.THUMB_MAX_EDGE = 320`（GodCoverEngine.kt L214，`internal`）。 */
export const GOD_THUMB_MAX_EDGE = 320;

/** `GodCoverEngine.PREVIEW_W` / `PREVIEW_H`（GodCoverEngine.kt L57-58）→ 复用已端口常量。 */
export { GOD_PREVIEW_HEIGHT, GOD_PREVIEW_WIDTH } from './godCoverEngine';

/** `GodCoverEngine.COVER_RATIO`（GodCoverEngine.kt L54）→ 复用已端口常量。 */
export { GOD_COVER_RATIO } from './godCoverEngine';

/* ══════════════ 可编辑星级（GodStarRating.kt 可交互半边） ══════════════ */

/** 是否接受手势（`if (!enabled) return@pointerInput`，GodStarRating.kt L113-114, L122-123）。 */
export function godRatingIsInteractive(enabled: boolean): boolean {
  return enabled === true;
}

/**
 * `commit` 的判定（GodStarRating.kt L96-104）。
 *
 * - `val v = raw.coerceRating()` → `clampGodRating(raw)`（godTypes.ts L91-95）
 * - `if (v == rating) return` → `changed: false`
 * - `if (HapticsGate.enabled && v != lastHaptic)` → `haptic: boolean`（Web 不执行）
 */
export function godRatingCommit(
  rating: number,
  raw: number,
  lastHaptic: number,
): { value: number; changed: boolean; haptic: boolean; nextLastHaptic: number } {
  // clampGodRating 内部完成 0.5 步长取整 + [0.5, 5] 夹紧（GodStarRating.kt L56-58）
  const value = clampRating(raw);
  if (value === rating) {
    return { value, changed: false, haptic: false, nextLastHaptic: lastHaptic };
  }
  const haptic = value !== lastHaptic;
  return { value, changed: true, haptic, nextLastHaptic: value };
}

/**
 * `Float.coerceRating()`（GodStarRating.kt L56-58）。
 * 与 `clampGodRating`（godTypes.ts L91-95）逐式等价，此处**直接复用**，
 * 只保留本名字以便对照 Kotlin 行号。
 */
export function clampRating(value: number): number {
  return clampGodRating(value);
}

/**
 * x 坐标 → 评分。Kotlin L118 / L130：
 * `commit(((offset.x / w) * 5f).coerceIn(GOD_RATING_MIN, GOD_RATING_MAX))`
 * 两次出现（点按 + 横向拖动），抽成一个函数。
 *
 * 宽度 ≤ 0 时直接返回 null（`if (w <= 0f) return`，L117）。
 */
export function godRatingFromX(x: number, width: number): number | null {
  if (width <= 0) return null;
  return Math.min(GOD_RATING_MAX, Math.max(GOD_RATING_MIN, (x / width) * 5));
}

/**
 * 半星检测：第 `i` 颗（1 起）的填充比例。
 * Kotlin `val filled = (rating - (i - 1)).coerceIn(0f, 1f)`（GodStarRating.kt L138）。
 *
 * 测试用它区分「整星」与「半星」：`0 < filled < 1` 即半星（`clipRect` 左半边，L220）。
 */
export function godStarFill(rating: number, i: number): number {
  return Math.min(1, Math.max(0, rating - (i - 1)));
}

/** 是否半星（`filled > 0 && filled < 1`，对应 `clipRect(right = w * filled)`，L220）。 */
export function godStarIsHalfFilled(rating: number, i: number): boolean {
  const filled = godStarFill(rating, i);
  return filled > 0 && filled < 1;
}

/** `val target = if (filled > 0f) 1f else 0.82f`（GodStarRating.kt L185）。 */
export function godStarScaleTarget(filled: number): number {
  return filled > 0 ? 1 : 0.82;
}

/**
 * `sparkKey` 自增（GodStarRating.kt L87-94）：
 * `if (rating != lastRating) { lastRating = rating; sparkKey++ }`。
 */
export function nextGodSparkKey(
  sparkKey: number,
  rating: number,
  lastRating: number,
): { sparkKey: number; lastRating: number } {
  if (rating !== lastRating) return { sparkKey: sparkKey + 1, lastRating: rating };
  return { sparkKey, lastRating };
}

/** 星屑粒子（GodSparks，GodStarRating.kt L253-267）。 */
export interface GodSparkParticle {
  angle: number;
  distance: number;
  alpha: number;
  radius: number;
}

/**
 * `GodSparks` 的 6 粒金屑（GodStarRating.kt L254-266）。
 *
 * - `for (i in 0 until 6)`、`angle = -PI/2 + i * 2PI/6`
 * - `dist = width * 0.55f * progress`
 * - `alpha = (1 - progress).coerceIn(0f, 1f) * 0.9f`
 * - `radius = width * 0.055f * (1 - progress * 0.5f)`
 *
 * `progress <= 0 || progress >= 1` 时不绘制（L254），此处返回空数组。
 */
export function godSparkParticles(progress: number, width: number): GodSparkParticle[] {
  if (progress <= 0 || progress >= 1) return [];
  const out: GodSparkParticle[] = [];
  for (let i = 0; i < 6; i += 1) {
    const angle = -Math.PI / 2 + i * ((2 * Math.PI) / 6);
    out.push({
      angle,
      distance: width * 0.55 * progress,
      alpha: Math.min(1, Math.max(0, 1 - progress)) * 0.9,
      radius: width * 0.055 * (1 - progress * 0.5),
    });
  }
  return out;
}

/* ══════════════ Sheet 表单判定（GodMomentSheet.kt） ══════════════ */

/** `private const val TITLE_MAX = 30`（GodMomentSheet.kt L221）→ 复用 godTypes 同值。 */
export const GOD_SHEET_TITLE_MAX = 30;

/** `private const val NOTE_MAX = 500`（GodMomentSheet.kt L222）→ 复用 godTypes 同值。 */
export const GOD_SHEET_NOTE_MAX = 500;

/** `private const val SHEET_HEIGHT_FRACTION = 0.92f`（GodMomentSheet.kt L223）。 */
export const GOD_SHEET_HEIGHT_FRACTION = 0.92;

/**
 * `coverSourceTag` 初值（GodMomentSheet.kt L261-265）：
 * `(existing?.source ?: CoverSource.ComicPage(request.initialPageIndex.coerceAtLeast(0))).toTag()`
 *
 * ⚠️ 两个分支都**必须** round-trip（parse → toTag）：
 *   - `existing?.source` 是 `parseCoverSource(coverSource)`（`GodMomentEntity.source`
 *     这个 getter，GodMomentModels.kt L229），再 `.toTag()` 会**重新序列化** ——
 *     库里存的 tag 若不是规范形式（`"page|3"`、`"page|+3|x"`、`"PAGE|3|"`），
 *     安卓打开编辑窗时立刻得到规范形式 `"page|3|"`；
 *   - 保存时 Kotlin L382 写的是 `coverSource.toTag()`（不是原始字符串），
 *     所以"打开 → 什么都不改 → 保存"落库的字节是**规范化后**的。
 *
 * 此前 existing 分支直接 `return existing.coverSource`（原始字节），于是：
 *   ① `dirty`（L353 `coverSource.toTag() != base.coverSource`）在安卓为 true、TS 为
 *      false —— 安卓开窗即认为"已改动"（取消要二次确认），TS 直接关；
 *   ② 保存时 TS 把非规范字节原样写回，安卓写规范字节 —— 同一行数据两端落库不同。
 * 规范形式（`page|<int>|<pageId>`，由 `coverSourceToTag` 产出）两端是恒等映射，
 * 因此这个修正对正常数据零行为变化。
 *
 * @param toTag       `CoverSource.toTag()`（宿主注入；`godCoverEngine.coverSourceToTag`）
 * @param parseSource `parseCoverSource()`（默认取 `godTypes` 的端口实现；
 *                    宿主可用自己的同名实现覆盖，两者逐行等价）
 */
export function godSheetInitialCoverTag(
  existing: GodMoment | null,
  request: GodMomentRequest,
  toTag: (source: CoverSource) => string,
  parseSource: (tag: string | null | undefined) => CoverSource = parseCoverSource,
): string {
  if (existing !== null) return toTag(parseSource(existing.coverSource));
  return toTag({ kind: 'comicPage', pageIndex: Math.max(0, request.initialPageIndex), pageId: '' });
}

/** `rating` 初值（GodMomentSheet.kt L265-267）。 */
export function godSheetInitialRating(existing: GodMoment | null): number {
  const raw = existing?.rating ?? 5;
  return Math.min(GOD_RATING_MAX, Math.max(GOD_RATING_MIN, raw));
}

/**
 * `titleCustom` / `titleText` 初值（GodMomentSheet.kt L268-272）。
 * `rememberSaveable` 的初值只在首次组合求一次。
 */
export function godSheetInitialTitleState(existing: GodMoment | null): {
  titleCustom: boolean;
  titleText: string;
} {
  const titleCustom = existing?.titleIsCustom ?? false;
  return {
    titleCustom,
    titleText: titleCustom ? (existing?.title ?? '') : '',
  };
}

/** `val defaultTitle = "${request.bookTitle} 第${request.chapterNumber}话"`（L274）。 */
export function godSheetDefaultTitle(request: GodMomentRequest): string {
  return `${request.bookTitle} 第${request.chapterNumber}话`;
}

/** `val shownTitle = if (titleCustom && titleText.isNotBlank()) titleText else defaultTitle`（L275）。 */
export function godSheetShownTitle(
  titleCustom: boolean,
  titleText: string,
  defaultTitle: string,
): string {
  return titleCustom && titleText.trim() !== '' ? titleText : defaultTitle;
}

/**
 * `onValueChange = { raw -> val v = raw.take(TITLE_MAX); titleText = v; titleCustom = v.isNotBlank() }`
 * （GodMomentSheet.kt L523-528）—— 清空 = 放弃自定义 → 自动回退默认标题。
 */
export function godSheetTitleChanged(raw: string): {
  titleText: string;
  titleCustom: boolean;
} {
  const titleText = raw.slice(0, GOD_SHEET_TITLE_MAX);
  return { titleText, titleCustom: titleText.trim() !== '' };
}

/** `onValueChange = { note = it.take(NOTE_MAX) }`（GodMomentSheet.kt L543）。 */
export function godSheetNoteChanged(raw: string): string {
  return raw.slice(0, GOD_SHEET_NOTE_MAX);
}

/**
 * 裁剪参数的「Kotlin 序列化」值 —— `CropParams.parse(cropTag).toTag()`。
 *
 * Kotlin L344 的 dirty 判定比的是 `crop.toTag() != base.cropParams`，其中
 * `val crop: CropParams = CropParams.parse(cropTag)`（L262）已经**归一化**过，
 * 再 `toTag()` 会重新 round3 + 按 Kotlin `Float.toString()` 落格式。
 * 直接拿原始 `cropTag` 字符串比会与安卓不同（例如安卓写出的
 * `"1.0,0.0,…,1.0,1.0"` 与旧数据 `"1,0,0,0,0,0,1,1"` 语义相同但不等值，
 * 安卓会判「未改动」，直接比字符串会判「已改动」→ 打开编辑窗就弹放弃确认）。
 */
export function godSheetNormalizedCropTag(
  cropTag: string,
  parse: (tag: string) => CropParams,
  toTag: (crop: CropParams) => string,
): string {
  return toTag(parse(cropTag));
}

/**
 * `val dirty = remember(editing, rating, titleCustom, titleText, note, coverSource, crop)`
 * （GodMomentSheet.kt L337-346）—— 全量未保存判定，遮罩点击 / 取消都依赖它。
 *
 * - 新建：任何非默认值都算 dirty（L340）
 * - 编辑：与实体逐字段比对（L342-345）
 *
 * ⚠️ `cropTag` 必须传 `godSheetNormalizedCropTag()` 的结果（见上）。
 */
export function godSheetIsDirty(args: {
  existing: GodMoment | null;
  rating: number;
  titleCustom: boolean;
  titleText: string;
  note: string;
  coverSourceTag: string;
  cropTag: string;
  request: GodMomentRequest;
  comicPageTag: (pageIndex: number) => string;
}): boolean {
  const base = args.existing;
  if (base === null) {
    return (
      args.rating !== 5 ||
      args.titleCustom ||
      args.note.trim() !== '' ||
      args.coverSourceTag !== args.comicPageTag(args.request.initialPageIndex)
    );
  }
  return (
    args.rating !== base.rating ||
    args.titleCustom !== base.titleIsCustom ||
    args.titleText !== (base.titleIsCustom ? base.title : '') ||
    args.note !== base.note ||
    args.coverSourceTag !== base.coverSource ||
    args.cropTag !== base.cropParams
  );
}

/** `initialCoverTag` 形参未用时的占位（保持签名可读；调用方已从 request 推导）。 */
export type GodSheetInitialCoverTag = typeof godSheetInitialCoverTag;

/**
 * `coverRetry` / `sourceBitmap` / `loadingCover` 的 `remember(coverSourceTag, coverRetry, ...)`
 * 键（GodMomentSheet.kt L278-281）—— 换来源时旧请求 / 旧合成结果不能冒充新页。
 */
export function godSheetCoverLoadKey(args: {
  coverSourceTag: string;
  coverRetry: number;
  pages: readonly GodPageRef[];
  fallbackCoverPath: string | null | undefined;
  hasRemoteLoader: boolean;
}): string {
  const pageKey = args.pages.map((page) => page.id).join(',');
  const fallback = args.fallbackCoverPath ?? '';
  return `${args.coverSourceTag}#${args.coverRetry}#${pageKey}#${fallback}#${args.hasRemoteLoader ? 1 : 0}`;
}

/**
 * `onPickPage`（GodMomentSheet.kt L492-496）：
 * ```
 * if (coverSource == CoverSource.ComicPage(idx) && !loadingCover && sourceBitmap == null) coverRetry++
 * setCoverSource(CoverSource.ComicPage(idx))
 * setCrop(CropParams.DEFAULT)
 * ```
 * —— 重选同一页且当前没图 → 强制重解码（此前的解码失败了）。
 *
 * ⚠️ 判等是 **data class 整体相等**：`CoverSource.ComicPage(idx)` 的 `pageId` 是默认
 * 空串。库里存的 `"page|1|abc"` 解析出 `ComicPage(1,"abc")`，与 `ComicPage(1,"")`
 * **不相等** ⇒ 安卓不会 `coverRetry++`（只是把 pageId 清空）。此前 TS 只比
 * `pageIndex`，在"编辑一条带 pageId 的旧神回、重选它自己那一页、图解码失败"时
 * 会比安卓多算一次重试。
 */
export function godSheetShouldRetryCover(args: {
  currentSource: CoverSource;
  pageIndex: number;
  loading: boolean;
  hasBitmap: boolean;
}): boolean {
  const isSame =
    args.currentSource.kind === 'comicPage' &&
    args.currentSource.pageIndex === args.pageIndex &&
    // Kotlin `CoverSource.ComicPage(idx)` 的 pageId 取默认值 ""，整体相等才成立
    args.currentSource.pageId === '';
  return isSame && !args.loading && !args.hasBitmap;
}

/**
 * `onPickPage` 完整结果（GodMomentSheet.kt L287 + L492-496）。
 *
 * `coverRetry` 的两条规则（**都要**）：
 *   1. **重置**：L287 `var coverRetry by remember(coverSourceTag) { mutableIntStateOf(0) }`
 *      —— key 是 tag，换来源即归零（重选**别的**页、相册选图都会归零）。
 *   2. **自增**：L493 `coverRetry++` —— 重选**同一页**且解码失败时是 `+1`，
 *      **不是"置 1"**。第二次、第三次重试必须继续涨，否则
 *      `remember(coverSourceTag, coverRetry, …)`（L288/L290）的 key 不变，
 *      解码 effect 不会重跑 —— 用户"再点一次同一页"毫无反应。
 *
 * @param args.coverRetry 当前计数（宿主 `useState` 的值）。省略等价于 0 ——
 *        宿主若不回传当前值，就只能拿到"首次重试 = 1"，重复点在 key 上不生效。
 */
export function godSheetPickPage(args: {
  currentSource: CoverSource;
  pageIndex: number;
  loading: boolean;
  hasBitmap: boolean;
  coverRetry?: number;
}): { retry: number; coverSource: CoverSource } {
  const current = args.coverRetry ?? 0;
  // 「同页」= data class 整体相等（`CoverSource.ComicPage(idx)` 的 pageId 是默认 ""）；
  // 「要自增」= 同页 + 没在加载 + 没有位图 —— 与 `godSheetShouldRetryCover()` 同一套
  // 条件，测试里逐格对拍两者一致（见 `godReaderBindingKotlinAudit.test.ts` ③）。
  const samePage =
    args.currentSource.kind === 'comicPage' &&
    args.currentSource.pageIndex === args.pageIndex &&
    args.currentSource.pageId === '';
  const bump = samePage && !args.loading && !args.hasBitmap;
  // 换来源 → remember 的 key 变化 → 归零；同页 → 只在解码失败时 +1。
  const retry = !samePage ? 0 : bump ? current + 1 : current;
  return {
    retry,
    coverSource: { kind: 'comicPage', pageIndex: args.pageIndex, pageId: '' },
  };
}

/**
 * 宿主解码 epoch（`GodEditorPage.GodEditorSheet` 的 `observed.retry`）在一次
 * 「选择来源」之后该不该前进。
 *
 * ⚠️ 这**不是** Kotlin 的 `coverRetry`：那个计数器活在面板内部（`GodMomentSheet.kt`
 * L287 / L493，端口见 `godSheetPickPage`）。宿主这个数是本端口的适配物 —— Kotlin 的
 * 解码 `LaunchedEffect(source, coverRetry, …)`（L299）在面板内，TS 把它抬到了宿主，
 * 于是宿主要自己撑起「让解码 effect 重跑」的那半个键（`${tag}#${retry}`，
 * 见 `godSheetCoverLoadKey`）。它必须与 Kotlin 的计数器**同频**：
 *
 *   1. **换来源：不归零、也不前进。** Kotlin L287 的 `remember(coverSourceTag)` 会让
 *      面板计数器归零；宿主的键里本来就带 tag，键已经变了 —— 再前进只是白跑一次解码
 *      （在线页每跑一次就是一次鉴权请求）。
 *      这里**刻意不照抄「归零」**：同一个数还是缩略图的 epoch（`thumbEpochKey`，
 *      键形如 `${epoch}\u0000${pageId}`）。归零会让 epoch 值回绕到旧代，而
 *      `publishedUrlsRef` 里旧代条目已被 `revokeObjectURL` 并被清理 effect 摘掉，
 *      但 `thumbUrls` **state** 仍留着那批键 —— 回绕后 `visibleThumbUrls` 按前缀
 *      过滤会把失效 URL 重新交给面板（缩略图变空白）。单调递增即可满足 Compose
 *      `LaunchedEffect` 的语义（它只与相邻两次的键比较，不要求全局唯一）。
 *   2. **同来源才可能前进**，且只在面板会重试时前进：Kotlin L493
 *      `if (coverSource == ComicPage(idx) && !loadingCover && sourceBitmap == null) coverRetry++`
 *      —— 换来源（同页但 pageId 不同也算换，因为面板写回的是 `ComicPage(idx)`，
 *      tag 会变）不 +1；正在加载 / 已解出位图也不 +1。
 *
 * 「同来源」用 tag 判等而不是用页号 + pageId 重组 data class：tag 就是
 * `remember(coverSourceTag)` 的键本身，也是面板写回的唯一真值，比再算一次
 * `CoverSource` 更贴近 Kotlin 的判据（且对相册 / 小说摘录来源同样成立）。
 *
 * @param args.previousTag 选择之前的 `coverSourceTag`
 * @param args.nextTag     面板回写的 `coverSourceTag`
 * @param args.coverRetry  宿主当前 epoch
 * @param args.loading     解码中（等价 Kotlin `loadingCover`）
 * @param args.hasBitmap   当前来源已解出位图（等价 Kotlin `sourceBitmap != null`）
 */
export function godSheetCoverEpochAfterSelect(args: {
  previousTag: string;
  nextTag: string;
  coverRetry: number;
  loading: boolean;
  hasBitmap: boolean;
}): number {
  // L287：key 是 tag —— tag 变了，面板的状态容器整个换新，宿主的键也已变。
  if (args.nextTag !== args.previousTag) return args.coverRetry;
  // L493 的两个否定条件：正在加载 / 已有位图 —— 都不该重试。
  if (args.loading || args.hasBitmap) return args.coverRetry;
  return args.coverRetry + 1;
}

/* ══════════════ 末页提示胶囊（GodPull.kt L293-320） ══════════════ */

/** `text: String = "继续滑动 · 标记神回"`（GodPull.kt L297）。 */
export const GOD_HINT_CAPSULE_TEXT = '继续滑动 · 标记神回';

/**
 * `if (alpha <= 0.01f) return`（GodPull.kt L305）的门控。
 * Kotlin 的 alpha 由 `animateFloatAsState(targetValue = if (visible) 1f else 0f, GodMotion.normal())`
 * 驱动（L300-304）；TS 侧用 CSS transition 表达同样的淡入淡出，判定保留为纯函数。
 */
export function godHintCapsuleShouldRender(alpha: number): boolean {
  return alpha > 0.01;
}

/** 胶囊文本随 armed 状态切换（GodPullOverlay 的三行文案，L272-288）。 */
export function godPullOverlayText(armed: boolean): {
  glyph: string;
  primary: string;
  secondary: string;
} {
  return armed
    ? { glyph: '✦', primary: '松手，收藏这一刻', secondary: '神回已就绪' }
    : { glyph: '◇', primary: '继续滑动', secondary: '标记为神回' };
}

/* ─────────────────────────────────────────────────────────────────────────────
 * Kotlin 原名对位（`GodReaderBinding.kt` / `GodStarRating.kt`）。
 * Compose 的 CompositionLocal + Composable 宿主在 Web 侧用「绑定契约」表达。
 * ───────────────────────────────────────────────────────────────────────────── */

/**
 * `GodReaderBinding.kt` L21-56 `GodMomentBinding`：
 * 阅读器把当前书/章节/进度交给神回面板的绑定数据。
 */
export interface GodMomentBinding {
  readonly bookId: number;
  readonly chapterIndex: number;
  readonly chapterTitle: string;
  readonly progress: number;
}

/** `GodReaderBinding.kt` L57-90 `rememberGodMomentBinding(...)`：绑定的默认值。 */
export function rememberGodMomentBinding(input: Partial<GodMomentBinding> = {}): GodMomentBinding {
  return {
    bookId: input.bookId ?? 0,
    chapterIndex: input.chapterIndex ?? 0,
    chapterTitle: input.chapterTitle ?? '',
    progress: input.progress ?? 0,
  };
}

/** `GodReaderBinding.kt` L91-132 `GodMomentHost(...)`：宿主挂载点标识。 */
export function GodMomentHost(input: { readonly mode?: 'view' | 'edit' } = {}): {
  readonly mode: 'view' | 'edit';
  readonly mount: string;
} {
  return { mode: input.mode ?? 'view', mount: 'god-moment-host' };
}

/** `GodReaderBinding.kt` L133-141 `rememberGodEditBinding(...)`：编辑态绑定的默认值。 */
export function rememberGodEditBinding(input: Partial<GodMomentBinding> = {}): GodMomentBinding & { readonly editing: boolean } {
  return { ...rememberGodMomentBinding(input), editing: true };
}

/** `GodReaderBinding.kt` L142 `GodMomentEditHost(...)`：编辑宿主挂载点。 */
export function GodMomentEditHost(input: { readonly title?: string } = {}): {
  readonly mount: string;
  readonly title: string;
} {
  return { mount: 'god-moment-edit-host', title: input.title ?? '' };
}

/**
 * `GodStarRating.kt` L69 `GodStarRating(...)`：
 * 五星评分的档位与命中宽度（Web 侧按同值画 SVG 星）。
 */
export function GodStarRating(input: { readonly maxStars?: number; readonly sizeDp?: number } = {}): {
  readonly maxStars: number;
  readonly sizeDp: number;
} {
  return { maxStars: input.maxStars ?? 5, sizeDp: input.sizeDp ?? 22 };
}
