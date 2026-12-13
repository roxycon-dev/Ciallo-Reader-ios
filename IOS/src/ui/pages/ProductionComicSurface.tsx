import { useCallback, useEffect, useMemo, useState } from 'react';
import { ComicReaderPage } from './ComicReaderPage';
import type { ComicReaderSurfaceProps } from './ComicReaderOnlinePage';
import type { ComicPageLoaderPort } from '@core/comic/comicReaderCore';
import type { GodMomentContext, GodPageRef } from '@core/god/godReaderBinding';
import { probeImageMime } from '@core/parser/imageBytes';
import { createAppComicLoader } from '@platform/raster/comicLoader';
import { getPlatform } from '@platform/index';

/**
 * 在线漫画的神回上下文（Android `MainActivity.kt` L1972-1983）。
 *
 * ```kotlin
 * godContext = run {
 *     val b = comicBook; val ch = activeChapter
 *     if (b == null || ch == null || b.sourceId.isBlank()) null
 *     else GodMomentContext(
 *         bookId = "${b.sourceId}::${b.id}",
 *         chapterId = ch.id,
 *         bookTitle = b.title,
 *         chapterTitle = ch.title,
 *         chapterNumber = (activeChapterIdx + 1).coerceAtLeast(1),
 *     )
 * }
 * ```
 *
 * 本函数逐个字段对上是同一份数据，来源是本 surface 已有的 props：
 *   - `bookKey`  ← `${sourceId}::${comicId}`（OnlineReaderRoute 构造，与 Android 同式）；
 *   - `chapterId` ← `toc[currentChapterIndex].id`，即**源章节 id**（Android `ch.id`，
 *     不是序号）—— 神回按它归组，换成 order/index 会让同一话在排行榜上裂成多条；
 *   - `chapterNumber` ← `currentChapterIndex + 1`（Android `activeChapterIdx + 1`，
 *     同样 `coerceAtLeast(1)`）；
 *   - `chapterTitle` ← `chapterTitle`（路由传的是当前话标题）；
 *   - `bookTitle` ← `bookTitle ?? chapterTitle`（Android `b.title`）。
 *
 * 为什么在这里推导而不是新增一个 prop：`ComicReaderSurfaceProps` 属于
 * `ComicReaderOnlinePage.tsx`（本轮不可改），而且路由层**已经**把这三样东西都
 * 传进来了（bookKey / toc / currentChapterIndex / chapterTitle / bookTitle）。
 * 再加一个 `godContext` 形参就是同一份数据的第二份拷贝，反而多一处可能失同步
 * 的来源。任一必需字段缺失 → 返回 null（= 本场景不启用神回），与 Android 的
 * `b == null || ch == null || b.sourceId.isBlank()` 同语义。
 */
export function onlineComicGodContext(props: {
  readonly bookKey?: string | null | undefined;
  readonly bookTitle?: string | undefined;
  readonly chapterTitle: string | null;
  readonly currentChapterIndex: number;
  readonly toc: readonly { readonly id: string; readonly title: string }[];
}): GodMomentContext | null {
  const bookKey = props.bookKey ?? null;
  if (bookKey === null || bookKey.trim() === '') return null;
  const parts = bookKey.split('::');
  const sourceId = parts[0] ?? '';
  const comicId = parts[1] ?? '';
  if (sourceId.trim() === '' || comicId.trim() === '') return null;
  const chapter = props.toc[props.currentChapterIndex];
  if (chapter === undefined || chapter.id.trim() === '') return null;
  const bookTitle = props.bookTitle ?? props.chapterTitle ?? '';
  return {
    bookId: `${sourceId}::${comicId}`,
    chapterId: chapter.id,
    bookTitle,
    chapterTitle: chapter.title,
    chapterNumber: Math.max(1, props.currentChapterIndex + 1),
  };
}

/**
 * Android 对「在线漫画」用了**两个不同形状**的键，不能合并成一个：
 *
 * | 用途 | Kotlin | 值 |
 * |---|---|---|
 * | 漫画设置仓库（`book_cfg_*` / `book_state_*` / `resume_*`） | `MainActivity.kt:1922` | `"online_${sourceId}_${id}"` |
 * | 神回上下文 `bookId` | `MainActivity.kt:1980` | `"${sourceId}::${id}"` |
 *
 * 路由层（`OnlineReaderRoute.tsx:266`，不在本轮所有权内）只准备了一种 `sourceId::comicId`，
 * 于是设置仓库拿到的键形状与 Android 不一致：同一本在线漫画在两端会落到
 * `book_cfg_<src>::<id>` 与 `book_cfg_online_<src>_<id>` 两个不同槽位，跨端导入时
 * 每本在线漫画的阅读模式 / 旋转 / 逐章续读都对不上，且 `resume_` 键里的 `::` 会让
 * `PortableSettings.kt` 的键迁移正则更容易漏判。
 *
 * 本函数只重算**设置键**；神回那一侧继续用 `::` 形状（原文如此）。解析不出
 * `sourceId` / `comicId` 时返回 `null`（= 不按书覆盖），与 Android 的
 * `comicBook?.let { … }` 在 `comicBook == null` 时给 `bookKey = null` 同义。
 *
 * ⚠️ 迁移代价：iOS 上既有安装已按 `::` 形状存了在线漫画的 per-book 配置与状态。
 * 改形后这些旧槽位不再被读（新形状落空 → 回落到全局配置）。这是**有意的**：
 * 旧形状在 Android 侧不存在，继续用它就永远是「两端各存一份」。旧键不被删除，
 * 只是不再读取；回滚一行即可复原。
 */
export function onlineComicSettingsKey(bookKey: string | null | undefined): string | null {
  if (bookKey === null || bookKey === undefined) return null;
  const parts = bookKey.split('::');
  const sourceId = parts[0] ?? '';
  const comicId = parts[1] ?? '';
  if (sourceId.trim() === '' || comicId.trim() === '') return null;
  return `online_${sourceId}_${comicId}`;
}

/** Online and offline reading share settings, gestures, layouts and pixel processing. */
export function ProductionComicSurface(props: ComicReaderSurfaceProps) {
  const { pages, loadPageBytes } = props;
  const [loader, setLoader] = useState<ComicPageLoaderPort | null>(null);
  useEffect(() => {
    let cancelled = false;
    let current: ComicPageLoaderPort | null = null;
    void Promise.resolve().then(() => {
      if (cancelled) return;
      current = createAppComicLoader(getPlatform(), { fetchRemote: async (url, _headers, signal) => {
        const ref = pages.find((page) => page.kind === 'REMOTE' && page.url === url);
        if (!ref || !loadPageBytes) throw new Error('在线页面已失效，请重新打开章节');
        return loadPageBytes(ref, signal);
      } });
      setLoader(current);
    });
    return () => { cancelled = true; current?.shutdown(); };
  }, [pages, loadPageBytes]);

  const godContext = useMemo(
    () =>
      onlineComicGodContext({
        bookKey: props.bookKey,
        bookTitle: props.bookTitle,
        chapterTitle: props.chapterTitle,
        currentChapterIndex: props.currentChapterIndex,
        toc: props.toc,
      }),
    [props.bookKey, props.bookTitle, props.chapterTitle, props.currentChapterIndex, props.toc],
  );

  /**
   * 神回封面解码 —— **复用阅读器同一条** authenticated 取图链路。
   *
   * Android 侧是 `godContext.copy(remoteLoader = imageLoader)`：神回窗口用的
   * 就是阅读器那个带 UA/Cookie 注入、URL 解析（`resolveComicImage`）、
   * `resolveImageHeaders`、3 次重试、32 MiB 上限、AVIF 回退、mhttu 解密和 JS
   * `modifyImage` 的 loader。Web 侧那份链路就是本页 `loadPageBytes`
   * （= `OnlineComicReaderPage` 的 `createComicImagePipeline(ref.url, ref.headers,
   * ref.referer, pipelineDeps, …)`，与 `<img>` 走的是同一个函数与同一份
   * `comicResolvers`）。所以这里**不**新建 loader、不裸 `fetch`：任何第二条路径
   * 都会绕开防盗链头与解密，表现为缩略图一直转圈或整行 403。
   *
   * 页引用按 `id` 回查：`GodPageRef.id` 就是 `ComicPageRef.id`
   * （`godPageRefOf` / 本仓 `ComicReaderPage` 的 `godPages` 均如此），而在线页 id
   * `u_<cacheKey>_<index>` 里已把 URL + headers + referer 的摘要算进去了，因此
   * 同一 id 必然对应同一次请求的身份，不会把两页混淆。
   */
  const loadGodPage = useCallback(
    async (page: GodPageRef): Promise<Blob> => {
      const ref = pages.find((candidate) => candidate.id === page.id);
      if (ref === undefined) throw new Error('神回页面已失效，请重新打开章节');
      if (!loadPageBytes) throw new Error('在线阅读器未提供页面加载通道');
      const bytes = await loadPageBytes(ref);
      // mime 按字节嗅探（`GodCoverEngine.loadPage` 也是先拿字节再解），
      // 拿不到就交给 `Blob` 默认空类型 —— 下游 `createImageBitmap` 按内容解码，
      // 不依赖 mime。
      return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: probeImageMime(bytes) });
    },
    [pages, loadPageBytes],
  );

  if (!loader) return <div role="status" className="startup-status">正在准备漫画…</div>;
  return <ComicReaderPage pages={props.pages} loader={loader} title={props.bookTitle ?? ''} chapterTitle={props.chapterTitle}
    // `MainActivity.kt:1922` `bookKey = comicBook?.let { "online_${it.sourceId}_${it.id}" }`
    bookKey={onlineComicSettingsKey(props.bookKey)} initialPage={props.initialPage} toc={props.toc} currentChapterIndex={props.currentChapterIndex}
    onJumpToChapter={props.onJumpToChapter ?? null} onPrevChapter={props.onPrevChapter ?? null} onNextChapter={props.onNextChapter ?? null}
    chapterNavLabel={props.chapterNavLabel} onExit={props.onExit} onPageChanged={props.onPageChanged} onGodMoment={props.onGodMoment ?? null}
    godContext={godContext} loadGodPage={loadGodPage} />;
}
