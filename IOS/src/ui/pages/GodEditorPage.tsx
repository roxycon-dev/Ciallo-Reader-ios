/** Shared God Moment editor for the comic reader and standalone edit route. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GodMomentSheet, GOD_TOAST_OPEN_FAILED } from '@ui/components/god/GodMomentSheet';
import { showToast } from '@ui/toast';
import { useAppStore } from '@ui/state/appStore';
import { getPlatform } from '@platform/index';
import {
  loadGodCoverPage,
  releaseGodCoverUrl,
  removeOwnedGodCover,
  resolveGodCoverUrl,
  writeGodAlbumOriginal,
  writeGodCover,
} from '@platform/godCoverStorage';
import {
  applyCropWeb,
  blobToDataUrl,
  composeGodCoverWeb,
  makeGodThumbnail,
} from '@platform/web/webGodCoverComposer';
import { openAppDatabase } from '@core/db/openDatabase';
import { contentMutationGate } from '@core/library/contentMutationGate';
import { tr } from '@core/i18n';
import { GodMomentRepository } from '@core/god/godMomentRepository';
import {
  GOD_PREVIEW_HEIGHT,
  GOD_PREVIEW_WIDTH,
  coverSourceToTag,
} from '@core/god/godCoverEngine';
import {
  attachGodMomentRepository,
  peekGodEditTarget,
  saveGodMomentPersisted,
  takeGodEditTarget,
} from '@core/god/godMoments';
import {
  godSheetCoverEpochAfterSelect,
  godSheetInitialCoverTag,
  godBindingOpenEdit,
  type GodMomentRequest,
  type GodPageRef,
} from '@core/god/godReaderBinding';
import {
  DEFAULT_CROP_PARAMS,
  cropParamsToTag,
  ownedGodAlbumPath,
  parseCoverSource,
  parseCropParams,
  type CropParams,
  type GodMoment,
  type GodMomentInput,
} from '@core/god/godTypes';

/* ══════════════ 类型 / 常量 ══════════════ */

/** `GodMomentSheetProps.onSave` 回调负载（与 GodMomentSheet.tsx L739-746 对齐）。 */
interface GodEditorSaveInput {
  crop: CropParams;
  coverSourceTag: string;
  rating: number;
  title: string;
  titleIsCustom: boolean;
  note: string;
}

/** 阅读器内联编辑器（Android `GodMomentHost`）。 */
export interface GodReaderEditorProps {
  request: GodMomentRequest;
  /** 阅读器自己的页加载器（在线页必须带鉴权 / UA / Cookie）。 */
  loadPage: (page: GodPageRef) => Promise<Blob>;
  /** 关闭编辑窗；阅读器保持挂载，进度不重置。 */
  onClose: () => void;
}

/**
 * 缩略图解码窗口：当前选中页前后各 8 页。
 *
 * 必须对得上 `GodMomentSheet` 的渲染窗口 —— 该组件只把
 * `|index - initialIndex| <= 8` 的页挂进 DOM（Kotlin `LazyRow` 的窗口化等价物）。
 * 再大的窗口只会多解码用户看不到的图；在线页每张都是一次鉴权请求。
 */
const THUMB_WINDOW = 8;
/** 缩略图解码并发：2（不把阅读器的在线页加载器打满）。 */
const THUMB_CONCURRENCY = 2;
const THUMB_CACHE_SIZE = 48;

const TOAST_SAVE_FAILED = '保存失败，请重试';
const TOAST_COVER_WRITE_FAILED = '封面写入失败，请重试';
const TOAST_COVER_MISSING = '封面尚未就绪';
const TOAST_MOMENT_MISSING = '神回不存在或已被移除';

/* ══════════════ 小工具 ══════════════ */

/** data / blob / http URL → Blob（WKWebView 的 `fetch` 支持这三种）。 */
async function fetchBlobFromUrl(url: string): Promise<Blob | null> {
  try {
    const response = await fetch(url);
    return await response.blob();
  } catch {
    return null;
  }
}

/** core 抛的都是可展示给用户的中文原因（`本地漫画已移除` / `神回封面已更新…`）。 */
function reasonOf(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim() !== '') return error.message;
  return fallback;
}

/** 打开 App DB 并挂接神回仓库（root 的持久化实现要求 repository 已就位）。 */
async function openGodRepository(): Promise<GodMomentRepository> {
  const platform = getPlatform();
  await openAppDatabase({ db: platform.db });
  const repo = new GodMomentRepository(platform.db);
  attachGodMomentRepository(repo);
  return repo;
}

/** 独立编辑宿主没有阅读器页加载器；页列表通常为空，本地页走 fs。 */
async function loadLocalGodPage(page: GodPageRef): Promise<Blob> {
  return loadGodCoverPage(page);
}

interface ResolvedMoment {
  ready: boolean;
  moment: GodMoment | null;
}

/**
 * 首帧前查好本章节已有神回。`ready` 之前调用方不渲染 Sheet。
 * 调用方按 `bookId + chapterId` 挂 `key`，换章节即换组件实例，无需重置 state。
 *
 * ⚠️ 依赖只有 `bookId` / `chapterId`（Kotlin `remember(request.bookId, request.chapterId)`
 * + `LaunchedEffect(request.bookId, request.chapterId)`，GodReaderBinding.kt L100-105）：
 * `onClose` 是宿主每帧新建的函数身份，若进依赖表，阅读器每帧重建回调都会**重跑查库
 * effect** —— 在线漫画每跑一次就是一次 Room 查询（且失败分支会重复弹 Toast）。
 * 用 ref 取最新值，语义与 `rememberUpdatedState` 一致。
 */
function useChapterMoment(bookId: string, chapterId: string, onClose: () => void): ResolvedMoment {
  const [state, setState] = useState<ResolvedMoment>({ ready: false, moment: null });
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  useEffect(() => {
    let active = true;
    void (async () => {
      let moment: GodMoment | null = null;
      try {
        const repo = await openGodRepository();
        moment = await repo.readChapter(bookId, chapterId);
      } catch {
        if (active) { showToast('神回资料库不可用'); onCloseRef.current(); }
        return;
      }
      if (active) setState({ ready: true, moment });
    })();
    return () => {
      active = false;
    };
  }, [bookId, chapterId]);
  return state;
}

/* ══════════════ 共享宿主（Android GodMomentSheet + doSave） ══════════════ */

interface GodEditorSheetProps {
  request: GodMomentRequest;
  existing: GodMoment | null;
  loadPage: (page: GodPageRef) => Promise<Blob>;
  onClose: () => void;
}

/** 已合成的原图来源：`blob` 可解码时用它合成，`null` 时退回已合成封面。 */
interface CoverSourceState {
  /** `${tag}#${retry}`：换来源后旧结果自动作废。 */
  key: string;
  blob: Blob | null;
  /** 裁剪屏底图（相册原图 data URL / 页原始位图）。 */
  originalUrl: string | null;
}

function GodEditorSheet(props: GodEditorSheetProps) {
  const { request, existing, loadPage, onClose } = props;
  const editing = existing !== null;
  const [openedEpoch] = useState(() => contentMutationGate.epoch);

  const [observed, setSelection] = useState(() => ({
    tag: godSheetInitialCoverTag(existing, request, coverSourceToTag),
    crop: existing ? parseCropParams(existing.cropParams) : DEFAULT_CROP_PARAMS,
    retry: 0,
  }));
  const cropParams = observed.crop;
  const cropTag = cropParamsToTag(cropParams);
  // `onCoverSelected` 定义在 `loadingCover` / `liveSource` 之后（它要用这两个判定输入）。
  const onCropApplied = useCallback((crop: CropParams, tag: string) => {
    setSelection((previous) => ({ ...previous, tag, crop }));
  }, []);

  /* ── 已合成封面（展示 / 预览 / 裁剪底图兜底） ── */
  const coverKey = `${existing?.coverPath ?? ''}#${existing?.updatedAt ?? 0}`;
  const [resolvedCover, setResolvedCover] = useState<{ key: string; url: string | null } | null>(
    null,
  );
  useEffect(() => {
    let active = true;
    let resolved: string | null = null;
    void resolveGodCoverUrl(existing?.coverPath ?? null).then((url) => {
      if (!active) {
        releaseGodCoverUrl(url);
        return;
      }
      resolved = url;
      setResolvedCover({ key: coverKey, url });
    });
    return () => {
      active = false;
      releaseGodCoverUrl(resolved);
    };
    // `coverKey` 已编码 coverPath + updatedAt；existing 本身换新引用不必重解析。
  }, [coverKey, existing?.coverPath]);
  const existingCoverUrl =
    resolvedCover !== null && resolvedCover.key === coverKey ? resolvedCover.url : null;

  /* ── 源图解码（页原始位图 / 相册原图） ── */
  const [source, setSource] = useState<CoverSourceState | null>(null);
  const pickedSourceRef = useRef<{ uri: string; blob: Blob } | null>(null);
  // 阅读器可能每帧重建 `request.pages` / `loadPage` 的函数身份：写进 ref，
  // 让解码 effect 只在「真正的来源」变化时重跑（同步发生在 effect 里，
  // 且这些同步 effect 声明在解码 effect 之前，顺序有保证）。
  const pagesRef = useRef(request.pages);
  const loadPageRef = useRef(loadPage);
  const coverUrlRef = useRef(existingCoverUrl);
  useEffect(() => {
    pagesRef.current = request.pages;
  }, [request.pages]);
  useEffect(() => {
    loadPageRef.current = loadPage;
  }, [loadPage]);
  useEffect(() => {
    coverUrlRef.current = existingCoverUrl;
  }, [existingCoverUrl]);
  // 最新解码结果的只读镜像：补跑守卫要在 effect 里同步读到它（不能读渲染期
  // 闭包，也不能把 `source` 加进解码 effect 的依赖 —— 那会自激重跑）。
  const sourceRef = useRef<CoverSourceState | null>(null);
  useEffect(() => {
    sourceRef.current = source;
  }, [source]);

  /**
   * tag → 可解码的源 Blob。
   *
   * 退化路径严格照 Kotlin L299-317：
   *   - **没有页列表**（独立编辑，`pages.length === 0`）→ 以已合成封面为底图
   *     （`existing?.coverPath?.let { decodeFile }`）；
   *   - 有页但解码失败 → 返回 `null`（Kotlin 的 `sourceBitmap == null`），
   *     面板显示「封面不可用」且保存被门住，**不**拿别的像素顶替。
   */
  const loadSourceBlob = useCallback(async (tag: string): Promise<Blob | null> => {
    const parsed = parseCoverSource(tag);
    if (parsed.kind === 'album') {
      const picked = pickedSourceRef.current;
      if (picked !== null && picked.uri === parsed.uri) return picked.blob;
      if (parsed.uri.startsWith('data:image/')) return fetchBlobFromUrl(parsed.uri);
      const resolved = await resolveGodCoverUrl(ownedGodAlbumPath(tag));
      if (resolved === null) {
        const fallback = coverUrlRef.current;
        return fallback === null ? null : fetchBlobFromUrl(fallback);
      }
      try {
        return await fetchBlobFromUrl(resolved);
      } finally {
        releaseGodCoverUrl(resolved);
      }
    }
    if (parsed.kind === 'comicPage') {
      const pages = pagesRef.current;
      const page = pages[parsed.pageIndex] ?? pages[0];
      if (page !== undefined) {
        try {
          return await loadPageRef.current(page);
        } catch {
          return null;
        }
      }
      // 没有页引用 → 退化到已合成封面（读 ref，避免 effect 依赖串入 URL 生命周期）。
      const fallback = coverUrlRef.current;
      return fallback === null ? null : fetchBlobFromUrl(fallback);
    }
    // NovelExcerpt：Android 同样没有位图可解（L312 → null）。
    return null;
  }, []);

  /**
   * 来源解码。
   *
   * 依赖里含 `existingCoverUrl`：独立编辑时「已合成封面」要晚一拍才解析出来
   * （`resolveGodCoverUrl` 是异步的），而它正是没有页列表时的底图。首轮解出
   * `blob === null` 后，等它到位再补一次 —— 否则裁剪 / 保存都拿不到底图。
   * 有页列表或相册来源时该 URL 不参与解码，补跑也只是一次失败的重试
   * （解码结果按 key 复用，不会重复合成）。
   */
  useEffect(() => {
    let active = true;
    void (async () => {
      const tag = observed.tag;
      const key = `${tag}#${observed.retry}`;
      // 同一来源已经解出像素 → 不必因为兜底封面晚到而重跑（在线页每跑一次
      // 就是一次鉴权请求）。只有「当前来源还没有位图」时才补这一次。
      const current = sourceRef.current;
      if (current !== null && current.key === key && current.blob !== null) return;
      const parsed = parseCoverSource(tag);
      const picked = pickedSourceRef.current;
      let blob: Blob | null = null;
      let originalUrl: string | null = null;
      if (parsed.kind === 'album' && picked !== null && picked.uri === parsed.uri) {
        blob = picked.blob;
        originalUrl = picked.uri;
      } else {
        blob = await loadSourceBlob(tag);
        if (blob !== null) {
          originalUrl =
            parsed.kind === 'album' && parsed.uri.startsWith('data:')
              ? parsed.uri
              : await blobToDataUrl(blob);
        }
      }
      if (active) setSource({ key, blob, originalUrl });
    })().catch(() => {
      if (active) {
        setSource({ key: `${observed.tag}#${observed.retry}`, blob: null, originalUrl: null });
      }
    });
    return () => {
      active = false;
    };
  }, [observed.tag, observed.retry, loadSourceBlob, existingCoverUrl]);

  /* ── 预览合成（450×600） ── */
  const [composed, setComposed] = useState<{ key: string; url: string | null } | null>(null);
  useEffect(() => {
    if (source === null || source.blob === null) return undefined;
    const sourceBlob = source.blob;
    const key = `${source.key}#${cropTag}`;
    let active = true;
    void (async () => {
      let url: string | null = null;
      try {
        const cropped = await applyCropWeb(sourceBlob, cropParams);
        url =
          cropped !== null
            ? await composeGodCoverWeb(cropped, {
                outWidth: GOD_PREVIEW_WIDTH,
                outHeight: GOD_PREVIEW_HEIGHT,
              })
            : null;
      } catch {
        url = null;
      }
      // `active` 在图块/裁剪参数变化后为 false：旧结果不得冒充新请求。
      if (active) setComposed({ key, url });
    })();
    return () => {
      active = false;
    };
  }, [source, cropTag, cropParams]);

  /* ── 派生：预览 / 封面就绪 ── */
  // 只认「与当前来源 + retry 匹配」的解码结果。换页后旧位图还在 state 里，
  // 不加这道门的话会出现「tag 已是第 N 页、预览/裁剪还是第 M 页」的混用
  // （Kotlin L287-290 换 tag 即换状态容器，同一语义）。
  const sourceKey = `${observed.tag}#${observed.retry}`;
  const liveSource = source !== null && source.key === sourceKey ? source : null;
  const previewKey = liveSource === null ? null : `${liveSource.key}#${cropTag}`;
  const composedForSource =
    composed !== null && composed.key === previewKey ? composed : null;
  const previewUrl =
    liveSource !== null && liveSource.blob !== null
      ? // 有原图：只显示「本次来源 + 本次 crop」的合成结果；未就绪时给 null
        //（面板显示加载弧），绝不拿旧预览冒充新来源。
        (composedForSource?.url ?? null)
      : // 无原图（独立编辑退化 / 来源解码中）：以已合成封面作底图。
        existingCoverUrl;
  // 门：与 Kotlin `loadingCover` / `sourceBitmap == null` 同义 —— 当前来源的
  // 解码 / 合成没完成时不放行保存与裁剪，避免把上一页的像素落到新来源上。
  // 「无原图」（独立编辑的已合成封面底图，`blob === null`）不算未就绪：
  // 此时直接用已合成封面，与 Kotlin 的退化路径一致。
  const loadingCover =
    liveSource === null || (liveSource.blob !== null && composedForSource === null);

  /**
   * 面板换了一页 / 选了相册之后，宿主的解码 epoch 该不该前进。
   *
   * ⚠️ 此前这里是无条件 `previous.retry + 1`。Kotlin 的计数器（`GodMomentSheet.kt`
   * L287 + L493）只在「**同一来源** + 没在加载 + 没有位图」时 `++`，换来源是归零 ——
   * 也就是说 panel 判「不重试」的那些点击（重选自己这一页、图已就绪 / 正在加载）
   * 会白白让宿主再跑一次解码。在线漫画每次都是一次鉴权请求，代价实打实。
   *
   * 规则收敛在 `godSheetCoverEpochAfterSelect()`（含「为什么不照抄归零」的理由：
   * 这个数同时是缩略图 epoch 的键，回绕会把已 revoke 的 URL 重新交出去）。
   */
  const onCoverSelected = useCallback(
    (tag: string, crop: CropParams) => {
      setSelection((previous) => ({
        tag,
        crop,
        retry: godSheetCoverEpochAfterSelect({
          previousTag: previous.tag,
          nextTag: tag,
          coverRetry: previous.retry,
          // 与面板这一次判定用的是**同一帧**的两个输入（面板拿的正是下面这两项：
          // `loadingCover` 与「有没有像素」）。Kotlin 侧对应 `loadingCover` /
          // `sourceBitmap != null`，宿主侧的位图 = 已解码的来源 Blob。
          loading: loadingCover,
          hasBitmap: liveSource !== null && liveSource.blob !== null,
        }),
      }));
    },
    [loadingCover, liveSource],
  );

  /* ── 页缩略图行（有界 + 取消回收） ── */
  // 键 = `${coverRetry}\u0000${pageId}`。把 coverRetry 放进键里，而不是在 effect
  // 里清空 state：面板「重选同一页且没有图」会自增 coverRetry（Kotlin L484），
  // 新 epoch 的键天然不与旧失败标记冲突 → 同一页被重新解码，且不需要在
  // effect 体内同步 setState（旧 epoch 的 URL 留在 ref 里，卸载时统一回收）。
  const thumbEpochKey = `${observed.retry}`;
  const [thumbUrls, setThumbUrls] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [thumbFailed, setThumbFailed] = useState<ReadonlySet<string>>(() => new Set());
  // 已发布 URL 的唯一真源（供卸载时回收）。用 ref 而不是 state：effect 启动时
  // 要判断「哪些页已经解码过」，读 render 期 state 会拿到陈旧闭包。
  const publishedUrlsRef = useRef<Map<string, string>>(new Map());
  const failedIdsRef = useRef<Set<string>>(new Set());
  // 页 id 串：阅读器每帧都可能重建 pages 数组，用串做依赖避免重复解码。
  const pageKey = useMemo(() => request.pages.map((page) => page.id).join('|'), [request.pages]);
  // 窗口锚点 = 面板当前选中的页（换页后跟过去）；相册 / 小说摘录不移动窗口。
  const [anchor, setThumbAnchor] = useState(() => {
    const parsed = parseCoverSource(observed.tag);
    return parsed.kind === 'comicPage' ? parsed.pageIndex : request.initialPageIndex;
  });

  useEffect(() => {
    if (pageKey === '') return undefined;
    const pages = pagesRef.current;
    if (pages.length === 0 || typeof URL.createObjectURL !== 'function') return undefined;

    const published = publishedUrlsRef.current;
    const failed = failedIdsRef.current;
    const keyOf = (id: string): string => `${thumbEpochKey}\u0000${id}`;

    let cancelled = false;
    const start = Math.max(0, Math.min(pages.length - 1, anchor));
    const wanted: number[] = [];
    for (let i = start - THUMB_WINDOW; i <= start + THUMB_WINDOW; i += 1) {
      if (i >= 0 && i < pages.length) wanted.push(i);
    }

    let cursor = 0;
    let running = 0;

    const pump = (): void => {
      while (!cancelled && running < THUMB_CONCURRENCY && cursor < wanted.length) {
        const index = wanted[cursor];
        cursor += 1;
        if (index === undefined) break;
        const page = pages[index];
        if (page === undefined) continue;
        const key = keyOf(page.id);
        // 本 epoch 已解码 / 已失败的页直接跳过 —— 窗口随选中页移动时只补缺，
        // 不重复打阅读器加载器。
        if (published.has(key) || failed.has(key)) continue;
        running += 1;
        void (async () => {
          try {
            const blob = await makeGodThumbnail(await loadPageRef.current(page));
            if (cancelled) return;
            if (blob === null) throw new Error('封面缩略图解码失败');
            published.set(key, URL.createObjectURL(blob));
            if (published.size > THUMB_CACHE_SIZE) {
              const oldest = published.keys().next().value;
              if (oldest !== undefined) {
                releaseGodCoverUrl(published.get(oldest) ?? null);
                published.delete(oldest);
              }
            }
            setThumbUrls(new Map(published));
          } catch {
            if (cancelled) return;
            failed.add(key);
            setThumbFailed((prev) => {
              if (prev.has(key)) return prev;
              const next = new Set(prev);
              next.add(key);
              return next;
            });
          } finally {
            running -= 1;
            pump();
          }
        })();
      }
    };
    pump();

    return () => {
      cancelled = true;
    };
  }, [pageKey, anchor, thumbEpochKey]);

  // 旧 epoch（面板请求重试前）的 URL 不再被任何列表项引用：回收它们，
  // 只保留当前 epoch，避免重试多次后 blob 累积到组件卸载。
  useEffect(() => {
    const prefix = `${thumbEpochKey}\u0000`;
    const published = publishedUrlsRef.current;
    for (const [key, url] of [...published]) {
      if (!key.startsWith(prefix)) {
        URL.revokeObjectURL(url);
        published.delete(key);
      }
    }
    for (const key of [...failedIdsRef.current]) {
      if (!key.startsWith(prefix)) failedIdsRef.current.delete(key);
    }
  }, [thumbEpochKey]);

  // 只把当前 epoch 的条目交给面板（旧 epoch 的结果既不可见也不参与跳过判断）。
  const visibleThumbUrls = useMemo(() => {
    const prefix = `${thumbEpochKey}\u0000`;
    const out = new Map<string, string>();
    for (const [key, url] of thumbUrls) {
      if (key.startsWith(prefix)) out.set(key.slice(prefix.length), url);
    }
    return out as ReadonlyMap<string, string>;
  }, [thumbUrls, thumbEpochKey]);
  const visibleThumbFailed = useMemo(() => {
    const prefix = `${thumbEpochKey}\u0000`;
    const out = new Set<string>();
    for (const key of thumbFailed) {
      if (key.startsWith(prefix)) out.add(key.slice(prefix.length));
    }
    return out as ReadonlySet<string>;
  }, [thumbFailed, thumbEpochKey]);

  // 卸载：回收全部缩略图 URL（避免 WKWebView 里 blob 泄漏到会话结束）。
  useEffect(
    () => () => {
      for (const url of publishedUrlsRef.current.values()) URL.revokeObjectURL(url);
      publishedUrlsRef.current.clear();
      failedIdsRef.current.clear();
    },
    [],
  );

  /* ── 相册选择（Kotlin L489-493 launch + L325-335 结果回调的宿主半边） ── */
  const onPickAlbum = useCallback(
    (onPicked: (uri: string | null) => void): void => {
      let settled = false;
      const finishPicked = (uri: string | null): void => {
        if (settled) return;
        settled = true;
        onPicked(uri);
      };
      getPlatform()
        .documents.pickFile({ accept: 'image/*' })
        .then((files) => {
          const file = files[0];
          if (file === undefined) {
            // PickVisualMedia 单选；空数组 = 用户取消（Kotlin uri == null）。
            finishPicked(null);
            return;
          }
          const blob = new Blob([file.bytes as unknown as BlobPart], { type: file.mime });
          const uri = URL.createObjectURL(blob);
          releaseGodCoverUrl(pickedSourceRef.current?.uri ?? null);
          pickedSourceRef.current = { uri, blob };
          finishPicked(uri);
        })
        .catch(() => {
          showToast(tr(GOD_TOAST_OPEN_FAILED));
        });
    },
    [],
  );

  useEffect(() => () => releaseGodCoverUrl(pickedSourceRef.current?.uri ?? null), []);

  /**
   * 保存（Kotlin `doSave` L349-392）。
   *
   * - 纯元数据编辑：来源 + 归一化 crop 都没变 → 不重合成、不写文件，沿用旧封面。
   * - 新封面：applyCrop → compose 900×1200 → `writeGodCover` 落盘 → SQLite。
   * - 合成 / 落盘失败：**仍然保存**（Kotlin L365-367 `path = cropped?.let { composeAndSave(…) }
   *   ?: existing?.coverPath`）—— 元数据（评分 / 名称 / 随笔）不该因为一张封面重算失败
   *   而整条丢失；旧封面原样留着，用户随时可以再进来换封面。
   * - 落库失败：删除刚写的新文件（旧封面原样保留），原因原样抛回面板 + Toast。
   */
  const onSave = useCallback(
    async (input: GodEditorSaveInput): Promise<void> => {
      const nextCropTag = cropParamsToTag(input.crop);
      const prevCropTag =
        existing !== null ? cropParamsToTag(parseCropParams(existing.cropParams)) : null;
      const coverChanged =
        existing === null ||
        existing.coverPath === null ||
        input.coverSourceTag !== existing.coverSource ||
        nextCropTag !== prevCropTag;

      const base: GodMomentInput = {
        bookId: request.bookId,
        chapterId: request.chapterId,
        bookTitle: request.bookTitle,
        chapterTitle: request.chapterTitle,
        chapterNumber: request.chapterNumber,
        contentType: request.contentType,
        title: input.title,
        titleIsCustom: input.titleIsCustom,
        rating: input.rating,
        note: input.note,
        coverSource: input.coverSourceTag,
        cropParams: nextCropTag,
      };

      const oldCoverPath: string | null = existing?.coverPath ?? null;
      // Kotlin L367：合成失败时 `?: existing?.coverPath` —— 旧封面继续用。
      let coverPath: string | null = oldCoverPath;
      let writtenPath: string | null = null;
      let writtenAlbum: string | null = null;
      const selectedSource = parseCoverSource(input.coverSourceTag);
      const picked = pickedSourceRef.current;

      if (coverChanged) {
        let dataUrl: string | null = null;
        try {
          const sourceBlob = liveSource?.blob ?? await loadSourceBlob(input.coverSourceTag);
          if (sourceBlob !== null) {
            const cropped = await applyCropWeb(sourceBlob, input.crop);
            if (cropped !== null) {
              // Kotlin L354：成品恒定 900×1200（`composeAndSave` 默认尺寸）。
              dataUrl = await composeGodCoverWeb(cropped);
            }
          }
        } catch {
          dataUrl = null;
        }

        if (dataUrl === null) {
          // Kotlin 这里**不提示也不抛**（`path = null ?: existing?.coverPath`）。
          // 端口仍给一条 Toast：保存照常完成，但要让用户知道封面没换成 ——
          // 否则「换了封面、重开还是旧图」会被当成保存失败。
          showToast(tr(TOAST_COVER_MISSING));
        } else {
          try {
            writtenPath = await writeGodCover(dataUrl);
            coverPath = writtenPath;
          } catch {
            // 落盘失败：同上，沿用旧封面继续保存（Kotlin `composeAndSave` 返回 null）。
            writtenPath = null;
            showToast(tr(TOAST_COVER_WRITE_FAILED));
          }
        }
      }

      try {
        if (selectedSource.kind === 'album' && picked && selectedSource.uri === picked.uri) {
          writtenAlbum = await writeGodAlbumOriginal(picked.blob);
          base.coverSource = coverSourceToTag({ kind: 'album', uri: writtenAlbum });
        }
        await saveGodMomentPersisted(
          { ...base, coverPath },
          oldCoverPath,
          openedEpoch,
        );
      } catch (error) {
        await Promise.all([removeOwnedGodCover(writtenPath), removeOwnedGodCover(writtenAlbum)]);
        // 不吞原因：core 抛的「本地漫画已移除」「神回封面已更新，请重新打开」
        // 都是用户能据以行动的提示；压成「保存失败」会让链路看起来成功了。
        showToast(reasonOf(error, tr(TOAST_SAVE_FAILED)));
        throw error;
      }

      // 落库成功后才回收旧封面（`removeOwnedGodCover` 只删本 App 生成的
      // `god_covers/<uuid>.*`；导入存档复用的路径不会被误删）。
      if (writtenPath !== null && oldCoverPath !== null && oldCoverPath !== writtenPath) {
        await removeOwnedGodCover(oldCoverPath);
      }
      const previousAlbum = ownedGodAlbumPath(existing?.coverSource ?? '');
      if (previousAlbum !== ownedGodAlbumPath(base.coverSource ?? '')) await removeOwnedGodCover(previousAlbum);

      // Kotlin 的编辑窗自身不弹 Toast：新建成功的那一句由阅读器宿主播
      // （MainActivity.kt:1534 / :1987 `"已加入神回排行榜 ✦"`），独立编辑路由
      // （L1393 `onSaved = { }`）保存成功是**静默**的。这里按同一条口径走。
      if (!editing) showToast(tr('已加入神回排行榜 ✦'));
    },
    [request, existing, editing, liveSource, loadSourceBlob, openedEpoch],
  );

  // 裁剪屏的源图：当前页原始位图 / 相册原图 → 已合成封面兜底。
  // 只用「当前来源」的原始位图（`liveSource`），不拿上一页的图顶替。
  const cropSourceUrl = liveSource?.originalUrl ?? existingCoverUrl ?? previewUrl;

  return (
    <GodMomentSheet
      request={request}
      existing={existing}
      previewUrl={previewUrl}
      loadingCover={loadingCover}
      thumbUrls={visibleThumbUrls}
      thumbFailed={visibleThumbFailed}
      cropSourceUrl={cropSourceUrl}
      onPickAlbum={onPickAlbum}
      onCoverSelected={onCoverSelected}
      onThumbScroll={setThumbAnchor}
      onCropApplied={onCropApplied}
      onSave={onSave}
      onDismiss={onClose}
      onSaved={onClose}
    />
  );
}

/* ══════════════ 阅读器内联入口（Android GodMomentHost） ══════════════ */

/**
 * 阅读器内（本地 / 在线漫画）可复用的内联 God 编辑器。
 *
 * 宿主（阅读器）只负责在工具栏点按后挂载本组件，并保持自己的阅读状态：
 * 查库、解码页、裁剪、合成、落库都在内部完成，关闭只回调 `onClose`。
 */
export function GodReaderEditor(props: GodReaderEditorProps) {
  const { request, loadPage, onClose } = props;
  // 按章节挂 key：换章节 = 换实例，查库门与预览状态一起重置（不靠 effect 重置）。
  return (
    <ChapterGodEditor
      key={`${request.bookId}\u0000${request.chapterId}`}
      request={request}
      loadPage={loadPage}
      onClose={onClose}
    />
  );
}

/** 查库 → 渲染（Android `GodMomentHost` L96-122 的加载门）。 */
function ChapterGodEditor(props: GodReaderEditorProps) {
  const { request, loadPage, onClose } = props;
  const resolved = useChapterMoment(request.bookId, request.chapterId, onClose);
  if (!resolved.ready) return null;
  return (
    <GodEditorSheet
      request={request}
      existing={resolved.moment}
      loadPage={loadPage}
      onClose={onClose}
    />
  );
}

/* ══════════════ 独立编辑路由（Android GodMomentEditHost） ══════════════ */

/**
 * `godEditor` 路由宿主。
 *
 * 进入方式不变：`setGodEditTarget(id)` + `setRoute('godEditor')`。目标 id 是
 * 全局一次性哨兵，必须先在惰性初始化里消费；随后按 id 查库（不是直接读内存
 * store —— store 可能尚未水合），查不到就提示并回排行榜。
 */
export function GodEditorPage() {
  const navigateBack = useAppStore((s) => s.goBack);
  const [targetId] = useState(peekGodEditTarget);
  const [resolved, setResolved] = useState<ResolvedMoment>({ ready: false, moment: null });

  const goBack = useCallback(() => {
    navigateBack('godRanking');
  }, [navigateBack]);

  useEffect(() => {
    if (targetId === null) {
      goBack();
      return;
    }
    takeGodEditTarget();
    let active = true;
    void (async () => {
      let moment: GodMoment | null = null;
      try {
        const repo = await openGodRepository();
        moment = await repo.byId(targetId);
      } catch {
        if (active) {
          showToast('神回资料库不可用');
          goBack();
        }
        return;
      }
      if (!active) return;
      setResolved({ ready: true, moment });
      if (moment === null) {
        showToast(tr(TOAST_MOMENT_MISSING));
        goBack();
      }
    })();
    return () => {
      active = false;
    };
  }, [targetId, goBack]);

  if (!resolved.ready || resolved.moment === null) return null;
  const request = godBindingOpenEdit(resolved.moment, [], parseCoverSource);

  return (
    <GodEditorSheet
      request={request}
      existing={resolved.moment}
      loadPage={loadLocalGodPage}
      onClose={goBack}
    />
  );
}
