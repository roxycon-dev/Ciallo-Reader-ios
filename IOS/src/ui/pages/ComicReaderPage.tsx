/**
 * ComicReaderPage.tsx — 逐行移植 Android `ui/comic/ComicReaderCore.kt`。
 *
 * Kotlin 源: novel-reader/app/src/main/java/com/example/ui/comic/ComicReaderCore.kt
 *            (2121 行 / 108 KB)
 * TS 目标:   IOS/src/ui/pages/ComicReaderPage.tsx
 * 配套:      IOS/src/core/comic/comicReaderCore.ts (纯逻辑) · IOS/src/styles/comic.css (视觉)
 *
 * 移植统计
 * --------
 * 源文件 2121 行。纯函数段(约 700 行)全部移入 comicReaderCore.ts 并逐行移植;
 * UI 段(约 1420 行)在本文件逐段移植, 每段在 "Kotlin → TS" 注释里标明行号。
 * skipped 行与原因集中列在文件末尾 "Skipped（未移植）"。
 *
 * Kotlin → TS 映射（行号 = ComicReaderCore.kt）
 * ---------------------------------------------
 *  107  ComicTocEntry                 → core/ComicTocEntry
 *  110  ComicPanel                    → core/ComicPanel
 *  118  LocalComicTranslationEpoch    → prop `translationEpoch`（外部注入）
 *  129  curlEngineActive              → core/curlEngineActive
 *  142  panelGlassSamplingActive      → core/panelGlassSamplingActive
 *  155  ComicVolumeKeyBridge          → core/ComicVolumeKeyBridge
 *  179  fun ComicReaderCore(...)      → export function ComicReaderPage (L~1150-1620)
 *  752  toneOf                        → core/toneOf
 *  770  effectiveSplitPosition        → core/effectiveSplitPosition
 *  788  resolveTapAction              → core/resolveTapAction
 *  811  PageBitmapState               → core/PageBitmapState
 *  818  rememberPageBitmap            → useComicPageBitmap (L~560)
 *  905  fadeCancelOffset              → core/fadeCancelOffset
 *  1148 fadeCrossAlpha (1.6.12/274)   → core/fadeCrossAlpha
 *  1155 fadeZIndex (1.6.12/274)       → core/fadeZIndex
 *  922  ComicPagedReader              → ComicPagedReader (L~1000)
 *  1078 dampEdgeDrag                  → core/dampEdgeDrag
 *  1094 magneticTargetShift           → core/magneticTargetShift
 *  1114 ComicMagneticPager            → ComicMagneticPager (L~890)
 *  1290 ComicVerticalList             → ComicVerticalList (L~700)
 *  1480 ComicVerticalItem             → ComicVerticalItem (L~640)
 *  1553 ComicSpreadCell               → ComicSpreadCell (L~380)
 *  1642 fittedSize / 1649 fittedSize   → core/fittedSize / fittedSizeWithCustom
 *  1696 visibleIntrinsicRect          → core/visibleIntrinsicRect
 *  1718 SinglePageContent             → ComicSpreadCell 的单页分支 (L~470-520)
 *  1881 DoubleSpreadContent           → ComicSpreadCell 的双页分支 (L~520-580)
 *  2009 ComicRefinementFeedback       → ComicRefinementFeedback (L~430)
 *  2024 ZoomableImageLayer            → ZoomableImageLayer (L~480)
 *  2058 PagePlaceholder               → PagePlaceholder (L~510)
 *  2090 ComicLoadingFeedback          → ComicLoadingFeedback (L~380)
 *  2117 enhanceHintFor                → core/enhanceHintFor
 *
 * Platform adaptations
 * --------------------
 *  - Box/Column/Row/BoxWithConstraints → div + flex；BoxWithConstraints 的
 *    constraints 用 ResizeObserver（useElementSize）取代。
 *  - graphicsLayer{scale/alpha/translation} → CSS transform / opacity。
 *  - rememberZoomState + comicZoomable（ComicZoomGesture.kt，不在本次范围）→
 *    Pointer Events 手写: setPointerCapture + 多 pointerId 跟踪，实现
 *    缩放 / 平移 / 双击档位 / 长按 QuickZoom / 双指合拢退出 / 触边翻页。
 *  - Animatable.snapTo/animateTo → React state + CSS transition
 *    （spring dampingRatio 0.85 / stiffness 380|420 以 transition 时长近似，
 *      近似点在代码处标注）。
 *  - HorizontalPager / VerticalPager / LazyColumn → scroll-snap-type 容器 +
 *    scrollLeft / scrollTop 定位。
 *  - detectTransformGestures / pinch-zoom → Pointer Events。
 *  - Coil AsyncImage → <img> + onError 回退（重试）。
 *  - Android Bitmap/BitmapFactory → 注入式 ComicPageLoaderPort（core 声明端口，
 *    本文件只提供 WebComicPageLoader：URL 解析 + 浏览器解码 + 缓存，
 *    不含裁边/拆片/调色/增强的像素管线 —— 那属于 ComicImagePipeline.kt）。
 *  - SharedPreferences → localStorage（comic_reader_store:* 命名空间）。
 *  - OrtSessions / TranslationCoordinator（ONNX）→ 外部注入 prop：
 *    translationEpoch / translatingKeys / onTranslationWindowSchedule /
 *    onTranslationSignatureChange。
 *  - layerBackdrop 毛玻璃 → CSS backdrop-filter（comic.css .comic-glass）。
 *  - WindowInsetsController 沉浸式系统栏 → 100dvh + env(safe-area-inset-*)。
 *  - withFrameNanos 逐帧动画 → requestAnimationFrame（垂直自动滚动）/ 挂钟
 *    淡入仍按 Kotlin 的 engineFadeAlpha 纯函数逐帧推进。
 *  - ComicVolumeKeyBridge 的 Activity dispatchKeyEvent → 键盘事件桥
 *    （ArrowUp/ArrowDown，见 core 中的说明）。
 *
 * React 19 约束
 * -------------
 *  - render 期不读 ref.current、不用 Math.random/Date.now
 *    （demo 数据是模块级常量；loader/store 用 useMemo 惰性构造）。
 *  - 派生数据（layout / spread / fitted / zoom contentSize / metrics）
 *    一律 render 期计算；useEffect 内不做同步 setState，
 *    只在定时器 / rAF / Promise 回调里 setState。
 *  - map 回调里没有 hook：每项都是独立组件（ComicVerticalItem / TocRow /
 *    DoubleSlot 语义都在组件内）。
 *  - 所有 hook 位于组件顶层，无条件调用。
 *
 * Skipped（未移植 / 仅保留端口）
 * ------------------------------
 *  L1-104   import 块                     → TS import，无实现
 *  L198     LocalContext.current          → Web 无 Context；配置仓库走 localStorage
 *  L199     rememberCoroutineScope        → 定时器 + Promise 代替协程作用域
 *  L264-272 OrtSessions.ensureCacheRoot /
 *           TranslationCoordinator / LlmBubbleTranslator /
 *           OnlineFallbackTranslator /
 *           translationScope / epoch / busyKeys
 *                                          → ONNX Runtime 无 Web 原样实现；
 *                                            改为注入 prop（translationEpoch /
 *                                            translatingKeys /
 *                                            onTranslationWindowSchedule /
 *                                            onTranslationSignatureChange）
 *  L273-279 coordinator.release / scope.cancel → 由注入方自行管理（页面不持有）
 *  L281-285 lastTranslationSig state     → useRef（effect 内写）
 *  L295     takeBakedKeys → evictProcessed → 保留接线：onTranslationSignatureChange(true)
 *                                            通知注入方执行 eviction
 *  L296-302 resetMarks / bumpEpoch / release → 同上，注入方负责
 *  L305-321 scheduleTranslationWindow    → onTranslationWindowSchedule 回调
 *  L324     loader.sizes.debounce(120)    → loader.subscribeSizes + setSizes（无 120ms 防抖：
 *                                            探测本身已是顺序异步，节流在探测端口内）
 *  L326-328 loader.probeSizes(pages.take(600)) → probeSizes(pages.slice(0, 600))
 *  L372-375 BuildConfig.DEBUG logcat 信标 → console 被 eslint 限制，改用
 *                                            data-* 属性暴露 currentSpread
 *  L376-379 bookState.copy + saveBookState → 保留（bookStateRef 同步 + store.saveBookState）
 *  L389     rememberUpdatedState(onExit)  → useCallback exit
 *  L400-423 WindowCompat / WindowInsetsControllerCompat 沉浸式系统栏
 *                                          → CSS position:fixed + env(safe-area-inset-*)
 *                                            （.comic-core.is-immersive）
 *  L445-462 音量键 handler 注册           → 保留语义，事件源改为 keydown/keyup 桥
 *  L500     Color(0xFF101014) 动态底色初值 → CSS '#101014'
 *  L502-511 ComicImagePipeline.dominantBackground → 注入 prop dominantColorOf
 *                                            （Android 位图主色提取，Web 侧交调用方）
 *  L554-561 rememberLayerBackdrop / layerBackdrop → CSS backdrop-filter（comic.css）
 *  L571-575 ComicReaderBackground(...)   → `<ComicReaderBackground>`（comicReaderBackground.tsx，
 *                                            纯色 / 程序化纸张 / 动态主色逐行移植）
 *  L584-604 withFrameNanos 逐帧 engineFade → rAF + engineFadeAlpha 挂钟推进
 *                                            （ticks<90 上限与 240ms 全部保留）
 *  L613-630 ComicVerticalList 参数集      → 保留（含 translationModelState 形参
 *                                            去掉：模型下载态属 TranslateModelManager）
 *  L639     ComicMagneticPager 参数集     → 保留
 *  L643-654 ComicPagedReader 参数集        → 保留（dynamicBgColor 未使用：
 *                                            背景由 ComicReaderBackground 负责）
 *  L659-661 ComicSceneEffectOverlay       → CSS .comic-scene-*（粒子引擎 core/comicSceneFx.ts
 *                                            已移植，但 Web 侧尚未接 SceneCanvas 绘制端口）
 *  L680     ComicAmbientAudio.create      → @core/audio/ambientAudio getAmbientAudio
 *  L694-748 ComicReaderChrome(...)       → `<ComicReaderChrome>`（comicReaderChrome.tsx，
 *                                            38 个参数 + 顶/底栏 + 缩略图气泡 + 面板调度逐行移植）；
 *                                            四个面板经 `sheets` 端口注入 ComicReaderSheets 真移植版
 *  L776-780 produceState0 扩展            → Compose Flow 扩展，Web 无 Flow
 *  L836-851 debug 日志（ComicSeedMiss / MTSeed）→ 省略（无 logcat）
 *  L861-867 previewEpoch 收集低清预览      → peekReadingPreview 只在播种时读一次；
 *                                            Web 端口无预览 epoch 流
 *  L945-952 ComicHarismCurlReader        → ComicHarismCurl.kt（GL 卷页引擎）不在本次
 *                                            范围；用 CSS 3D 容器 + perspective 近似
 *  L1032-1039 spacingHalf / beyondViewportPageCount=1 → CSS padding + 相邻槽预载
 *  L1044-1053 Modifier.comicChapterEdgeSwipe → `useComicChapterEdgeSwipe`
 *                                            （comicChapterEdgeGesture.tsx：Pointer Events +
 *                                            core 的轴判定 / 阻尼位移 / 派发）
 *  L1141-1142 rememberUpdatedState        → refs / useCallback
 *  L1159-1219 awaitEachGesture + VelocityTracker + slop
 *                                          → Pointer Events + 采样速度（6 点窗口）
 *  L1210     spring(damping 0.85, stiffness 420/380) → CSS transition 200/220ms
 *  L1262-1281 androidx key(idx) 三窗口    → 直接以 idx 为 React key
 *  L1305-1310 Animatable(0f) drag         → useState + CSS transition
 *  L1313     LocalDensity / dp→px        → dp 与 px 按 1:1
 *  L1315-1317 ComicScrollStrategy.forConfig → 内联策略对象（spacing/snap/prefetchWindow）
 *  L1318     measuredHeights map          → itemNodes Map + offsetHeight 实测
 *  L1325-1338 可见面积最大项 → onSpreadChanged → onScroll 里按 offsetTop/offsetHeight 求最大
 *  L1341-1345 scrollToItem 守卫           → 仅当目标项不在视口内才 scrollTo
 *  L1374-1375 preloadWindow + onScheduleTranslation → loader.preloadWindow + 注入回调
 *  L1381     with(density) { dp.toPx() } → dp 直接当 px/s
 *  L1386-1402 withFrameNanos + scrollBy + 3 秒节流 → rAF + scrollTop 赋值，节流常量保留
 *  L1405     rememberZoomState           → 缩放状态在 ComicSpreadCell 内（cell 级）
 *  L1437-1441 SnapFlingBehavior          → CSS scroll-snap（proximity）
 *  L1479-1546 ComicVerticalItem          → 全部移植
 *  L1564     ComicZoomState()            → Web 自实现 ZoomTransform（语义子集）
 *  L1567-1581 磁吸淡入 Animatable(0.45→1, tween 260) → 未单独实现：
 *                                            当前只在 isCurrentPage 切换时整树重建，
 *                                            未叠加 0.45 起始淡入（视觉差异，非语义）
 *  L1586-1602 mirrorX 坐标还原           → 保留（physicalCallbacks + scaleX(-1) 分支）
 *  L1613-1618 comicZoomable / comicEdgeSwipe → Pointer Events 手写实现
 *  L1642-1689 fittedSize                 → core（纯函数）
 *  L1696-1715 visibleIntrinsicRect      → core（纯函数）
 *  L1747-1752 loader.sizes 原始像素基准  → 保留（rawA/rawB）
 *  L1761-1763 SideEffect contentSize    → render 期派生（无副作用）
 *  L1783-1834 decodeRegion 高清重解码   → 判据全部保留并调用 decodeRegionWeb；
 *                                            高清覆盖层已挂载（E68 已关闭）
 *  L1853-1873 hiRes 覆盖层               → 已渲染
 *  L1916-1939 双页 contentSize/intrinsicSize + 主色门控 → render 期派生 + effect 门控
 *  L1941-1956 Row graphicsLayer scale/translation → CSS transform
 *  L1993-1997 enhanceHintFor             → core/enhanceHintFor
 *  L2010 ComicRefinementFeedback 早退    → 保留
 *  L2091-2092 LaunchedEffect 计时        → setInterval（1s tick）
 *  L2093-2097 ComicTransfers.state(url) → 注入 prop transferFor
 *  L2099 ChasingDots                     → comic.css .comic-chasing-dots
 */

import {
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { GodMomentContext, GodMomentRequest, GodPageRef } from '@core/god/godReaderBinding';
import { godBindingBuildRequest, godPageHeaders } from '@core/god/godReaderBinding';
import { ReaderTranslationContext, useReaderTranslation } from '@ui/hooks/useReaderTranslation';
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode, RefObject } from 'react';
import { preparingOcr, tr } from '@core/i18n';
import { getAmbientAudio } from '@core/audio/ambientAudio';
import {
  ChapterNavigationLatch,
  ComicVolumeKeyBridge,
  COMIC_SIZE_ZERO,
  EMPTY_COMIC_BOOK_STATE,
  comicCacheKey,
  comicLayoutSpreadCount,
  comicLoadingLabel,
  curlEngineActive,
  dampEdgeDrag,
  effectiveRotation,
  effectiveSplitPosition,
  enhanceHintFor,
  fadeCancelOffset,
  fadeCrossAlpha,
  fadeZIndex,
  fittedSizeWithCustom,
  geometryHasWork,
  imagePipelineFingerprint,
  magneticTargetShift,
  pageRotationOf,
  panelGlassSamplingActive,
  rectfHeight,
  rectfWidth,
  resolveTapAction,
  spreadFirstRawIndex,
  spreadOfRawPage,
  toneOf,
  visibleIntrinsicRect,
  type ComicBitmap,
  type ComicBookState,
  type ComicGestureCallbacks,
  type ComicLayout,
  type ComicPageLoaderPort,
  type ComicPageLoaderWindowEntry,
  type ComicPageRef,
  type ComicPanel,
  type ComicReaderConfig,
  type ComicRectF,
  type ComicScrollMetricsLike,
  type ComicSize,
  type ComicSizeInfo,
  type ComicSlot,
  type ComicSplitHalf,
  type ComicSpread,
  type ComicTocEntry,
  type ComicTransferLike,
  type ComicZoomSnapshot,
  type PageBitmapState,
} from '@core/comic/comicReaderCore';
import { ComicSettingsStore, comicPrefsKey, type ComicKeyValueStore } from '@core/comic/comicSettingsStore';
// 长按放大过渡（Android 1.6.12 / 92b7f922 `ComicZoomGesture.animateHoldZoomIn`）：
// 仅漫画阅读器专用，纯数学在 core，不碰共享的小说翻页引擎。
import {
  COMIC_ZOOM_ANIM_MS,
  COMIC_ZOOM_MIN_SCALE,
  comicHoldZoomTargetScale,
  comicZoomTransitionFrame,
  comicZoomTransitionSettled,
  planComicZoomTransition,
  type ComicZoomTransition,
} from '@core/comic/comicHoldZoom';
import {
  COMIC_DIRECTION_LABEL,
  COMIC_MODE_LABEL,
  COMIC_PAGE_ANIM_LABEL,
  DEFAULT_COMIC_READER_CONFIG,
  touchProfileKey,
  withComicTouchZones,
  zonesForCurrentMode,
} from '@core/comic/comicReaderConfig';
import { comicTurnTravel } from '@core/comic/comicTurnGesture';
import {
  comicChapterStartPage,
  createComicChapterResume,
  LAST_PAGE_REQUEST,
  type ComicChapterResume,
} from '@core/comic/comicChapterResume';
import {
  comicDefaultTouchZones,
  resolveComicZoneTapAction,
  type TouchAction,
  type TouchZoneConfig,
} from '@core/reader/touchZones';
import { comicZoneAllowsEngineSwipe } from '@core/comic/comicSwipeGesture';
import { TouchZoneEditor } from '@ui/components/reader/TouchZoneEditor';
// E43：WebGL2 卷页渲染器（harism CurlGL 的 Web 实现）。
import { htmlImageToPixImage, WebCurlGl } from '@platform/web/webCurlGl';
// E43：`CurlPageSink.setTexture` 的 side 常量 + 指针动作常量（父级 pager 指针流
// 转成 `CurlInputEvent` 时用，与 Android `MotionEvent` 的 action 同值）。
import {
  ACTION_CANCEL,
  ACTION_DOWN,
  ACTION_MOVE,
  ACTION_UP,
  CURL_SIDE_FRONT,
  type CurlPagePlacement,
  curlPageRects,
  curlStaticPlacements,
  curlTextureSize,
  curlZoomBounds,
  finalPageBitmap,
  curlRigidPageDecider,
  curlViewSetup,
  pageRectsClose,
  rawSlotDisplaySize,
} from '@core/comic/comicHarismCurl';
import { DECODE_MAX_EDGE } from '@core/comic/comicPageLoader';
// 显式页面矩形的纯几何类型（`curlPageRects` 的返回值，设备像素坐标系）。
import type { RectF } from '@core/comic/comicPortTypes';
// E68：区域重解码的 `targetEdge` 常量，必须与 core 的 `sampleSizeFor` 同源，
// 否则页面与解码器会算出不同的采样率。
import { decodeRegionWeb } from '@platform/web/webRegionDecoder';
import { useAppStore } from '@ui/state/appStore';
import {
  ComicCropSheet,
  ComicPresetSheet,
  ComicSettingsSheet,
  ComicTocSheet,
  type ComicCropLoader,
  type ComicPreviewLoader,
  type ComicThumbLoader,
} from '../components/comic/sheets';
// 两档 MangaJaNai 的可用性都由**原生只读快照**决定，不是"iOS 一律没有引擎"：
// `MANGAJANAI` 看 `mangaJaNaiMobileStatus()`，`MANGAJANAI_FULL` 看
// `mangaJaNaiFullStatus()`（在位 `full.onnx` 的 pin 校验）。能力判定与面板同源，
// 避免「面板说支持、阅读器却说增强不可用」。
import { isEnhanceModeUnsupported } from '../components/comic/sheets/ComicSettingsImageTab';
import {
  mangaJaNaiFullAvailable,
  mangaJaNaiMobileAvailable,
  subscribeMangaJaNaiFullAvailability,
  subscribeMangaJaNaiMobileAvailability,
} from '@platform/ios-native/mangaJaNaiNative';
import {
  COMIC_TRANSLATION_SETTINGS_TAB,
  SCENE_OPTIONS,
  type ComicSheetsConfig,
  type ComicSheetsCustomFitPreset,
  type ComicSheetsPreset,
} from '@core/comic/comicReaderSheets';
import {
  ComicReaderChrome,
  type ComicReaderChromeProps,
  type ComicSheetPorts,
} from '@ui/components/comic/comicReaderChrome';
import { ComicReaderBackground } from '@ui/components/comic/comicReaderBackground';
import { ComicScrollMetrics } from '@ui/components/comic/comicScrollMetrics';
import {
  buildComicLayoutForReader as buildComicLayout,
  comicSliceBounds,
  comicScrollStrategyForConfig,
  engineFadeAlpha,
  verticalPreloadIndices,
} from '@ui/components/comic/comicPageLayout';
import { useComicChapterEdgeSwipe } from '@ui/components/comic/comicChapterEdgeGesture';
import { useComicTouchZoneSwipe } from '@ui/components/comic/comicTouchZoneGesture';
import { scrollElementTo } from '@ui/lib/scroll';
// 触觉：唯一走 `useAppHaptics()`（`@capacitor/haptics` 原生后端），不再直调
// `navigator.vibrate`（iOS Safari / WKWebView 从不实现 Vibration API → 永远不震，E28/E47/E65）。
import { useAppHaptics } from '@ui/components/feedback/Motion';
import type { HapticKind } from '@core/glass/motion';
import '../../styles/comic.css';

/* ═══════════════════════════════════════════════════════════════════════════
 * 神回（God moment）绑定 —— Android `god/GodReaderBinding.kt` 的宿主半边
 * ═══════════════════════════════════════════════════════════════════════
 *
 * Android 调用点（`ComicReaderScreen.kt` L79-96 / `OnlineComicReaderScreen.kt`
 * L163-207）：
 *
 * ```kotlin
 * val godPages = remember(pages) { pages.map { ref -> GodPageRef(…) } }
 * val godBinding = rememberGodMomentBinding(ctx, godPages, currentPage = { currentPageIndex })
 * ComicReaderCore(… onGodMoment = godBinding.onOpenCurrent)
 * GodMomentHost(binding = godBinding, ctx = ctx, onSaved = …)   // 覆盖在阅读页之上
 * ```
 *
 * 以及 `ComicReaderCore.kt` L925 的工具栏接线：
 *
 * ```kotlin
 * onGodMoment = onGodMoment?.let { open -> { autoRead = false; open() } },
 * ```
 *
 * 本移植的三点对应关系：
 *   ① `godContext` + `loadGodPage` 由路由层注入（本地 = 整本一话 `local_<id>`，
 *      在线 = `sourceId::comicId`）—— 与 Android MainActivity L1523-1530 /
 *      L1973-1983 组装的 `GodMomentContext` 同字段；
 *   ② 请求用**原始页号** `currentRawPage`（不是 spread 序号）：Android 的
 *      `currentPageIndex` 就是 `onPageChanged` 回传的 raw page，进度持久化也用
 *      同一个量，二者不能混；
 *   ③ 编辑窗在 `.comic-core` 内部、阅读引擎之上就地渲染（不是路由跳转），
 *      所以阅读页保持挂载 —— 与 Android `GodMomentHost` 是 `Box` 的兄弟节点一致。
 *
 * 与 Android 的差异（均属宿主层，不改变行为）：
 *   - `GodMomentHost` 里的「先查已有神回再首帧渲染」加载门在
 *     `GodReaderEditor` 内部（同一份 request 契约），本页只负责传 request；
 *   - Android 的 `imageLoader`（`ctx.copy(remoteLoader = …)`）在 Web 侧由平台
 *     端口承载：本地走 `@platform/godCoverStorage.loadGodCoverPage`，在线走
 *     `ProductionComicSurface` 里与阅读器**同一个** `loadPageBytes`（即
 *     `createComicImagePipeline` 的 authenticated 解析链路），见该文件。
 */

const LazyGodReaderEditor = lazy(() => import('./GodEditorPage').then((page) => ({ default: page.GodReaderEditor })));

/**
 * 把 caught 值压成一行可读原因，供 `console.warn` 使用。
 *
 * 为什么不直接把 `error` 传给 console：下面三处端口 catch 都跑在**每次挂载**的
 * effect 里，把 Error 对象丢进 console 会连带打出完整堆栈（jsdom 下路径还特别长），
 * 测试日志里一次挂载刷 5 行、25 个用例刷 125 行，真正的失败信息反而被埋掉。
 * `message` 里保留了 `STATUS_BAR_UNAVAILABLE` / `NETWORK_UNAVAILABLE` 这类
 * 可搜索关键字，排障能力不受影响。
 *
 * 与 `ReaderPage.tsx` 的同名函数保持一致（两页各自本地声明，不进共享模块 ——
 * 它只服务日志格式化，不值得为它建一层依赖）。
 */
function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/* ═══════════════════════════════════════════════════════════════════════════
 * 模块级常量（禁止 render 期生成随机/时间数据 → 全部提升）
 * ═══════════════════════════════════════════════════════════════════════ */

/** Kotlin L594 帧计数上限 / L596 的 240ms 挂钟淡入 */
const ENGINE_FADE_MAX_TICKS = 90;
const ENGINE_FADE_DURATION_MS = 240;

/**
 * `fadeZIndex` 的 CSS 量化系数。
 *
 * Android 1.6.12 `ComicReaderCore.kt` L1155-1159（92b7f922 选带）的 `fadeZIndex(off) = -off`
 * 是 Float，Compose 允许小数 zIndex；CSS `z-index` 只接受整数，因此按同一
 * 单调函数 ×100 取整 —— 符号与两页相对层序不变（进场页在上、离场页在下），
 * 只在 0.01 量级以下合并了同层。
 */
const FADE_Z_QUANTUM = 100;

/** Kotlin L1393 换章节流节流：3 秒内不重复触发 */
const REACH_END_COOLDOWN_MS = 3000;
const REACH_END_STALL_FRAMES = 30;

/** Kotlin ComicLoadingFeedback L2092 / L2110 / L2106 */
const LOADING_TICK_MS = 1000;
const RETRY_HINT_SEC = 8;

/** Kotlin L1512 / L1524 / L1978 占位高度（dp 按 1:1 落到 px） */
const VERTICAL_LOADING_HEIGHT_PX = 360;

/** 触控区编辑器的真实阅读视口（CSS px、视口坐标 = Kotlin `positionInWindow()`）。 */
interface ComicTouchViewport {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** ComicReaderCore.kt L924-932 `fun action(old: ComicGestureAction): TouchAction`。 */
function toTouchAction(action: ComicReaderConfig['gestureTapLeft']): TouchAction {
  switch (action) {
    case 'PREV':
      return 'PREVIOUS';
    case 'NEXT':
      return 'NEXT';
    case 'TOGGLE_CONTROLS':
      return 'CONTROLS';
    case 'TOC':
      return 'CONTENTS';
    case 'SETTINGS':
      return 'SETTINGS';
    case 'EXIT':
      return 'EXIT';
    default:
      return 'NONE';
  }
}
const VERTICAL_FAILED_HEIGHT_PX = 240;
const DOUBLE_SLOT_HEIGHT_PX = 320;

/** Kotlin L1390 自动滚动"到底"阈值 */
const AUTO_SCROLL_STALL_PX = 0.1;

/**
 * Kotlin L1585 `debounce(200)` —— 条漫滚动位置的落盘节流（`ComicVerticalList`）。
 * 每次滚动事件都调用 `onScrollPosition(raw, offset, false)`，但真正写盘只在
 * 滚动停下 200ms 后进行；`flush = true`（ON_STOP / onDispose）绕过节流。
 */
const POSITION_REPORT_DEBOUNCE_MS = 200;

/**
 * 自动阅读「等拖动落定」的阈值（Kotlin L1221 `snapshotFlow { isScrollInProgress }.first { !it }`）。
 *
 * Web 侧没有 pager 状态对象，等价判据是**当前槽位的残余偏移**：`ComicPagedReader`
 * 把 `scrollLeft/Top` 的小数部分存进 `offsetFraction`，吸附途中非零、落定后归零。
 * 2% 与 `settledSpread()`（章边缘手势）用的是同一档位。
 */
const AUTO_READ_SETTLE_FRACTION = 0.02;

/**
 * 「等落定」的帧数上限（≈1 秒 @60fps）。
 *
 * Kotlin 的 `snapshotFlow { isScrollInProgress }.first { !it }` 最终一定会结束（Compose
 * 自己驱动 pager 动画）；Web 侧只能从 `scrollLeft` 的小数部分推断「还在吸附」，在
 * **不支持的宿主**（无 scroll-snap）上这个判据可能一直为真。没有上限就是两个后果：
 * 自动阅读静默冻死 + 每秒 60 次空转。超过上限后照常翻页，与「拖动结束后翻」同向。
 */
const AUTO_READ_SETTLE_MAX_FRAMES = 60;

/**
 * `HapticFeedbackConstants.VIRTUAL_KEY` 的档位（三个调用点共用）。
 *
 * Kotlin 用同一常量表达三件事，本移植也必须同档，否则「翻页落定」比「裁边贴边」重：
 *   - `ComicReaderCore.kt` L1197-1199（Pager 的 `settledPage` 落定）
 *   - `ComicReaderCore.kt` L1498-1500（磁吸吸附成功）
 *   - `ComicReaderSheets.kt` L1944-1946（裁边框贴边）
 *   - `ComicHarismCurl.kt` L226-228（GL 卷页落定，本页由滚动落定覆盖）
 *
 * 为什么是 `LIGHT` 而不是 `SELECTION`：Android `VIRTUAL_KEY` 是「虚拟按键按下」的轻击
 * （12ms / amplitude 110 一档），对应 iOS 的 `UIImpactFeedbackGenerator(style: .light)`；
 * `SELECTION`（8ms / 48）在本仓另有所指 —— `TextHandleMove`（`WenkuGlass` /
 * `TouchZoneEditor`）与 `CLOCK_TICK`（`GodStarRatingEditable`）这类「刻度步进」。
 * 分档依据见 `core/glass/motion.ts` 的 `HAPTIC_TABLE` 与 E65。
 */
const COMIC_VIRTUAL_KEY_HAPTIC: HapticKind = 'LIGHT';

/**
 * 章节边缘手势宿主的能力垫片（`ComicChapterEdgeGesture.kt` 的 Pointer Capture）。
 *
 * 移植 hook（`comicChapterEdgeGesture.tsx` L222-232）在 `pointerdown` 里无条件调
 * `node.setPointerCapture(...)` / `hasPointerCapture(...)`；Compose 的
 * `awaitEachGesture` 本来就没有「捕获 API 可能不存在」这个概念，所以那里没有守卫。
 * 但 Web 侧确实存在缺这套 API 的宿主（jsdom 与部分老 WebView），而本页其它手势点
 * 都写成 `typeof … === 'function'` 才调用 —— 不垫平就会在**非同源的**测试/旧内核里
 * 从 React 事件处理器里抛出未捕获的 TypeError，把整个阅读面一起带走。
 *
 * 垫片只在该节点确实缺 API 时补三个空实现：hook 的 `pointermove/pointerup` 本来就
 * 监听在 `window` 上（不依赖捕获），所以「无捕获」只退化成「事件不再定向重投」，
 * 手势判定与跨章派发完全不变。
 */
function ensurePointerCapture(node: HTMLElement): void {
  if (typeof node.setPointerCapture !== 'function') node.setPointerCapture = () => undefined;
  if (typeof node.releasePointerCapture !== 'function') node.releasePointerCapture = () => undefined;
  if (typeof node.hasPointerCapture !== 'function') node.hasPointerCapture = () => false;
}

/** 把章节边缘手势的 `pointerdown` 挂到某个宿主上（三处引擎共用同一写法）。 */
function chapterEdgePointerDown(
  binding: { onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void },
  event: ReactPointerEvent<HTMLElement>,
): void {
  ensurePointerCapture(event.currentTarget);
  binding.onPointerDown(event);
}

/** demo 页面（Kotlin 的 pages 由调用方注入；Web 默认用模块级常量） */
function demoPage(index: number): ComicPageRef {
  return {
    kind: 'REMOTE',
    id: `demo-p${String(index + 1)}`,
    url: `mock:page-${String(index + 1)}`,
    headers: {},
    referer: null,
  };
}

const DEMO_PAGES: readonly ComicPageRef[] = Array.from({ length: 6 }, (_, i) => demoPage(i));

const MOCK_TONES = ['#5c6bc0', '#26a69a', '#ef6c00', '#8e24aa', '#00838f', '#6d4c41'] as const;

/** mock: URL → 内联 SVG data URI（模块级常量；避免 render 期生成） */
function mockSrc(index: number): string {
  const tone = MOCK_TONES[index % MOCK_TONES.length] ?? '#5c6bc0';
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1350">' +
    '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">' +
    `<stop offset="0" stop-color="${tone}"/><stop offset="1" stop-color="#1a1a1a"/>` +
    '</linearGradient></defs>' +
    '<rect width="900" height="1350" fill="url(#g)"/>' +
    `<text x="450" y="700" font-family="sans-serif" font-size="130" fill="#ffffff" ` +
    `text-anchor="middle" opacity="0.85">P${String(index + 1)}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

/* ═══════════════════════════════════════════════════════════════════════════
 * ComicSettingsStore — 存储端口接线（实现见 @core/comic/comicSettingsStore）
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * ComicSettingsStore.kt 的逐行移植已落地为 `@core/comic/comicSettingsStore`
 * （← `comicSettingsStore.ts`，含全局配置 / 内置与用户预设 / 自定义缩放预设 /
 * 每本漫画覆盖与阅读状态 / effectiveConfig 优先级）。本文件此前那份重复的
 * `WebComicSettingsStore` 实现已删除，这里只保留两样接线：
 *
 *   1. `createWebComicPrefs()` —— `ComicKeyValueStore` 的 localStorage 实现。
 *      core 层不能碰 DOM（硬约束），适配器留在页面层。键名经 `comicPrefsKey()`
 *      加上 `comic_reader_store:` 命名空间前缀，与 Kotlin
 *      `getSharedPreferences("comic_reader_store")` 内部的键**逐字一致**，也与
 *      被删掉的那份实现完全一致 → 存量用户数据零迁移。
 *   2. `WebComicSettingsStorePort` —— 注入端口（Kotlin L179 形参是具体的
 *      `ComicSettingsStore`；Web 侧写成结构类型，好让 App / 测试注入替身，
 *      与 `comicReaderChrome.tsx` 的 `ComicSettingsStorePort` 同一惯例）。
 *
 * 附带的能力变化：预设系统（`loadPresets()` / `createPreset()` /
 * `favoritePresets()` / `setDefaultPreset()` / 自定义缩放预设等）现在随
 * `ComicSettingsStore` 一并可用，且 `loadGlobalConfig()` 会按 Kotlin L72-80
 * 先 `ensureBuiltinPresets()` —— 首次读取时把三个内置预设写进
 * `comic_reader_store:presets`，并以**默认预设（日漫）**的配置起步。
 */

/** `ComicKeyValueStore` 的 localStorage 实现（键 = `comicPrefsKey(key)`）。 */
function createWebComicPrefs(): ComicKeyValueStore {
  return {
    getString: (key) => window.localStorage.getItem(comicPrefsKey(key)),
    putString: (key, value) => window.localStorage.setItem(comicPrefsKey(key), value),
    remove: (key) => window.localStorage.removeItem(comicPrefsKey(key)),
  };
}

/**
 * 本页面实际调用的仓库方法（Kotlin L198-218 + L376-379）。
 * config / state 的类型沿用 `@core/comic/comicReaderCore` 的同名字段，
 * 与 `@core/comic/comicSettingsStore` 的形参结构兼容（可双向赋值）。
 */
export interface WebComicSettingsStorePort {
  loadGlobalConfig(): ComicReaderConfig;
  saveGlobalConfig(config: ComicReaderConfig): void;
  loadBookConfig(bookKey: string): ComicReaderConfig | null;
  saveBookConfig(bookKey: string, config: ComicReaderConfig): void;
  clearBookConfig(bookKey: string): void;
  loadBookState(bookKey: string): ComicBookState;
  saveBookState(bookKey: string, state: ComicBookState): void;
  effectiveConfig(bookKey: string | null): { config: ComicReaderConfig; hasOverride: boolean };
}

/** Kotlin `ComicBookState()`（bookKey == null 时的初始状态）。 */
const NO_BOOK_STATE = EMPTY_COMIC_BOOK_STATE;

/**
 * 垂直模式下的「无合页锚点」常量。
 *
 * Kotlin L358 是 `bookState.copy(mergeAnchors = emptySet())` —— 每次都是新对象，
 * 但 Compose 的 `remember` key 只比较 `equals`，`emptySet() == emptySet()` 为真，
 * 所以不会引起重算。TS 侧 `useMemo` 依赖比较的是**引用**，`new Set()` 每次都是新引用
 * 会让 memo 永远失效，因此这里必须提一个模块级常量。
 */
const EMPTY_MERGE_ANCHORS: ReadonlySet<number> = new Set<number>();

/* ═══════════════════════════════════════════════════════════════════════════
 * 面板族接线（ComicReaderSheets.kt 的四个面板）
 *
 * Kotlin `ComicReaderChrome.kt` L269-307 在 `when (panel)` 里把四个面板
 * 挂出来：`ComicSettingsSheet` / `ComicTocSheet` / `ComicPresetSheet` /
 * `ComicCropSheet`，它们各自需要 store（预设 + 自定义缩放预设）、loader
 * （预览 / 缩略图）、pages、bookState 与若干回调。
 *
 * 本页此前把这段替换成了 `ComicReaderPage.tsx` 内部的一份 5 select + 3 slider
 * + 4 checkbox 的精简面板，并在 PRESET / CROP 两个分支渲染占位文案
 * 「该面板由 ComicReaderSheets.kt 提供，本次未移植。」——用户点得到但没实现。
 * 现已改为直接渲染 `../components/comic/sheets` 的真移植版，缺口见下：
 *
 *   - `store`：`WebComicSettingsStorePort` 只声明本页读配置用的 7 个方法；
 *     面板要的预设 / 自定义缩放预设方法在 Kotlin 里同一个 `ComicSettingsStore`
 *     上。这里用结构判定补上（`asPresetStore`）：真实现（`ComicSettingsStore`）
 *     全都具备；只实现了 7 个方法的测试替身则退化为 `null`，面板按
 *     Kotlin `PageTab(store = null)` 的既有约定隐藏自定义缩放预设区。
 *   - `loader`：Kotlin `loader.loadPreview(...)` / `loader.loadThumb(...)` 属于
 *     `ComicPageLoader.kt`（像素管线，本次范围外）；`ComicPageLoaderPort` 上
 *     没有同名方法，故按「先看宿主是否原生提供，再退化到 loadForDisplay」接线，
 *     退化时用带前缀的独立 cacheKey，避免把缩略图塞进整页处理缓存。
 * ═══════════════════════════════════════════════════════════════════════════ */

/** 面板预设系统的最小结构（= `ComicPresetSheet` 的 `PresetStore` + `PageTab` 的 `CustomFitStore`）。 */
export interface WebComicPresetStorePort {
  loadPresets(): ComicSheetsPreset[];
  /** Kotlin `ComicSettingsStore.favoritePresets()`：顶栏长按快捷应用。 */
  favoritePresets(): ComicSheetsPreset[];
  defaultPresetId(): string;
  createPreset(name: string, emoji: string, config: ComicSheetsConfig): unknown;
  togglePresetFavorite(id: string): unknown;
  setDefaultPreset(id: string): void;
  duplicatePreset(id: string): unknown;
  updatePreset(id: string, name?: string, config?: ComicSheetsConfig): unknown;
  deletePreset(id: string): boolean;
  loadCustomFitPresets(): ComicSheetsCustomFitPreset[];
  saveCustomFitPreset(name: string, base: string, scalePct: number): unknown;
  deleteCustomFitPreset(id: string): boolean;
}

/** 结构判定：宿主仓库是否同时具备面板要的预设 / 自定义缩放预设方法。 */
function asPresetStore(
  store: WebComicSettingsStorePort,
): (WebComicSettingsStorePort & WebComicPresetStorePort) | null {
  const candidate = store as Partial<WebComicPresetStorePort>;
  const required = [
    'loadPresets',
    'favoritePresets',
    'defaultPresetId',
    'createPreset',
    'togglePresetFavorite',
    'setDefaultPreset',
    'duplicatePreset',
    'updatePreset',
    'deletePreset',
    'loadCustomFitPresets',
    'saveCustomFitPreset',
    'deleteCustomFitPreset',
  ] as const;
  for (const key of required) {
    if (typeof candidate[key] !== 'function') return null;
  }
  return store as WebComicSettingsStorePort & WebComicPresetStorePort;
}

/** loader 若原生提供了面板用的三个方法就直接用（结构判定，不用 `any`）。 */
interface NativeSheetLoader {
  loadPreview?: (ref: ComicPageRef, config: ComicReaderConfig) => Promise<string | null>;
  loadThumb?: (ref: ComicPageRef) => Promise<string | null>;
  loadCropPreview?: (ref: ComicPageRef) => Promise<string | null>;
}

function nativeSheetLoader(loader: ComicPageLoaderPort): NativeSheetLoader {
  return loader as ComicPageLoaderPort & NativeSheetLoader;
}

/** 缩略图退化路径的 cacheKey 前缀（避免污染整页处理缓存；Kotlin 用独立的 `loadThumb` 管线）。 */
const SHEET_THUMB_CACHE_PREFIX = 'thumb|';

/**
 * `comicReaderCore.ComicReaderConfig.scene` 声明为 `string`（与
 * `@core/audio/sceneTypes` 的 ComicScene 同名值共用），而面板侧要枚举联合。
 * 这里按面板自己的场景表收窄 —— 未知值一律回落到 `'NONE'`
 * （Kotlin `ComicScene` 只有八档，`safe("scene", ComicScene.NONE, entries)` 同理）。
 */
function toSheetsScene(scene: string): ComicSheetsConfig['scene'] {
  const hit = SCENE_OPTIONS.find((option) => option.scene === scene);
  return hit === undefined ? 'NONE' : hit.scene;
}

/**
 * `ComicReaderConfig` → 面板的 `ComicSheetsConfig`。
 *
 * 两边的字段名与类型**逐个相同**，只有两处需要显式转换：
 *   1. `manualCrop` 的数组可变性（core 侧 `readonly number[]`，面板侧 `number[]`）
 *      —— 显式复制一份：面板的 `clampCrop` / 裁边编辑器本来就会产出新数组，
 *      给它可写副本最贴近 Kotlin `List<Float>` 的可变语义；
 *   2. `scene` 的 string → 枚举收窄（见 `toSheetsScene`）。
 * 不用 `as` 断言掩盖这两处。
 */
function toSheetsConfig(config: ComicReaderConfig): ComicSheetsConfig {
  return {
    ...config,
    manualCrop: config.manualCrop === null ? null : [...config.manualCrop],
    scene: toSheetsScene(config.scene),
  };
}

/**
 * 面板回传的 `ComicSheetsConfig` → 阅读器 `ComicReaderConfig`。
 * 两边字段逐项同名；仅把面板侧的可变裁边数组复制回只读数组，避免面板后续
 * 原地修改把阅读器 state 里的配置一起改掉（Kotlin `List<Float>` 为不可变视图）。
 */
function fromSheetsConfig(config: ComicSheetsConfig): ComicReaderConfig {
  return {
    ...config,
    manualCrop: config.manualCrop === null ? null : [...config.manualCrop],
  };
}

/**
 * 面板只读写 `ComicBookState` 的两个字段（`ComicReaderSheets.kt` L847/854），
 * 其余字段（`lastPage` / `lastChapterSig`）由阅读器进度链路维护。这里做一次
 * 显式的窄→宽合并，语义与 Kotlin `bookState.copy(pageRotations = …,
 * mergeAnchors = …)` 完全一致（未列出的字段原样保留）。
 */
function toBookStatePatch(
  base: ComicBookState,
  patch: { pageRotations: Record<string, number>; mergeAnchors: ReadonlySet<number> },
): ComicBookState {
  return { ...base, pageRotations: patch.pageRotations, mergeAnchors: patch.mergeAnchors };
}

/**
 * Kotlin `ComicImagePipeline.Geometry()` / `.Toning()` 的**默认构造**零值
 * （`ComicReaderSheets.kt` L1657：裁边编辑器用空几何 + 空色调取未处理的小图）。
 * Kotlin 两个数据类的字段都带默认值，`Geometry()` / `Toning()` 即全默认值。
 */
const DEFAULT_SHEET_PREVIEW_CONFIG = DEFAULT_COMIC_READER_CONFIG;

/** 预览/缩略图/裁边预览的 loader 适配（见上方说明）。 */
function makeSheetLoaders(
  pages: readonly ComicPageRef[],
  loader: ComicPageLoaderPort,
  sizes: Readonly<Record<string, ComicSizeInfo>>,
): { preview: ComicPreviewLoader; thumb: ComicThumbLoader; crop: ComicCropLoader } {
  const byId = new Map(pages.map((ref) => [ref.id, ref]));
  const native = nativeSheetLoader(loader);

  const preview: ComicPreviewLoader = {
    // Kotlin 940-952 `loader.loadPreview(page, Geometry(cropMode, manualCrop,
    // rotationDeg = bookRotation), Toning(...))`
    loadPreview: async (page, config) => {
      const ref = byId.get(page.id);
      if (ref === undefined) return null;
      if (native.loadPreview !== undefined) return native.loadPreview(ref, config);
      const geometry = {
        half: 'FULL' as const,
        splitPosition: effectiveSplitPosition(
          config,
          sizes[ref.id]?.gutterPos ?? null,
        ),
        rotationDeg: effectiveRotation(config.bookRotation, 0),
        cropMode: config.cropMode,
        manualCrop: config.manualCrop,
      };
      const bitmap = await loader.loadForDisplay({
        ref,
        cacheKey: comicCacheKey(ref, 'FULL', imagePipelineFingerprint(config), config.bookRotation),
        geometry,
        tone: toneOf(config),
        visible: false,
      });
      return bitmap.src;
    },
  };

  const thumb: ComicThumbLoader = {
    // Kotlin 1359 `loader.loadThumb(page)`；`edge = 220` 是 Kotlin 侧默认。
    loadThumb: async (page) => {
      const ref = byId.get(page.id);
      if (ref === undefined) return null;
      if (native.loadThumb !== undefined) return native.loadThumb(ref);
      const bitmap = await loader.loadForDisplay({
        ref,
        cacheKey: `${SHEET_THUMB_CACHE_PREFIX}${ref.id}`,
        geometry: {
          half: 'FULL',
          splitPosition: effectiveSplitPosition(
            DEFAULT_SHEET_PREVIEW_CONFIG,
            sizes[ref.id]?.gutterPos ?? null,
          ),
          rotationDeg: 0,
          cropMode: 'OFF',
          manualCrop: null,
        },
        tone: toneOf(DEFAULT_SHEET_PREVIEW_CONFIG),
        visible: false,
      });
      return bitmap.src;
    },
  };

  const crop: ComicCropLoader = {
    // Kotlin 1657 `loader.loadPreview(page, Geometry(), Toning())`
    // （**默认**几何/色调 —— 与设置面板的实时预览不同，Kotlin 原样）
    loadCropPreview: async (page) => {
      const ref = byId.get(page.id);
      if (ref === undefined) return null;
      if (native.loadCropPreview !== undefined) return native.loadCropPreview(ref);
      return thumb.loadThumb(page);
    },
  };

  return { preview, thumb, crop };
}


/* ═══════════════════════════════════════════════════════════════════════════
 * WebComicPageLoader — 注入式解码器端口的 Web 实现
 * （像素级处理管线属于 ComicImagePipeline.kt，本次只做 URL 解析 + 解码 + 缓存）
 * ═══════════════════════════════════════════════════════════════════════ */

function resolveComicSrc(ref: ComicPageRef): string {
  if (ref.kind === 'LOCAL') return ref.path;
  if (ref.url.startsWith('mock:')) {
    const parsed = Number.parseInt(ref.url.slice('mock:'.length).replace(/\D+/g, ''), 10);
    return mockSrc(Number.isFinite(parsed) ? Math.max(0, parsed - 1) : 0);
  }
  return ref.url;
}

function measureBitmap(src: string): Promise<ComicBitmap> {
  return new Promise<ComicBitmap>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      resolve({
        src,
        width: img.naturalWidth > 0 ? img.naturalWidth : 1,
        height: img.naturalHeight > 0 ? img.naturalHeight : 1,
      });
    };
    img.onerror = () => reject(new Error('图片解码失败'));
    img.src = src;
  });
}

/**
 * 「仅 Wi-Fi 预加载」设置项（Kotlin `PreferencesManager(context).preloadWifiOnly`，
 * ComicPageLoader.kt:694）。
 *
 * 类外的模块级 ref：loader 在 `useMemo` 里只创建一次，设置项切换后要能读到最新值，
 * 用 ref 而非构造参数，避免为设置项重建整个 loader（丢掉已解码缓存）。
 * 由 `ComicReaderPage` 的 effect 在 prefs 变化时同步。
 */
const comicPreloadWifiOnlyRef: { current: boolean } = { current: false };

class WebComicPageLoader implements ComicPageLoaderPort {
  private readonly processed = new Map<string, ComicBitmap>();
  private readonly previews = new Map<string, ComicBitmap>();
  private readonly inflight = new Map<string, Promise<ComicBitmap>>();
  private sizeSnapshot: Readonly<Record<string, ComicSizeInfo>> = {};
  private readonly sizeListeners = new Set<(s: Readonly<Record<string, ComicSizeInfo>>) => void>();
  private probeGeneration = 0;

  peekProcessed = (cacheKey: string): ComicBitmap | null => this.processed.get(cacheKey) ?? null;

  peekReadingPreview = (cacheKey: string): ComicBitmap | null => this.previews.get(cacheKey) ?? null;

  sizes = (): Readonly<Record<string, ComicSizeInfo>> => this.sizeSnapshot;

  subscribeSizes = (
    listener: (s: Readonly<Record<string, ComicSizeInfo>>) => void,
  ): (() => void) => {
    this.sizeListeners.add(listener);
    return () => {
      this.sizeListeners.delete(listener);
    };
  };

  loadForDisplay(request: {
    ref: ComicPageRef;
    cacheKey: string;
    visible: boolean;
  }): Promise<ComicBitmap> {
    const cached = this.processed.get(request.cacheKey);
    if (cached !== undefined) return Promise.resolve(cached);
    const pending = this.inflight.get(request.cacheKey);
    if (pending !== undefined) return pending;
    const task = measureBitmap(resolveComicSrc(request.ref)).then(
      (bitmap) => {
        this.inflight.delete(request.cacheKey);
        this.processed.set(request.cacheKey, bitmap);
        return bitmap;
      },
      (error: unknown) => {
        this.inflight.delete(request.cacheKey);
        throw error instanceof Error ? error : new Error(tr('图片加载失败'));
      },
    );
    this.inflight.set(request.cacheKey, task);
    return task;
  }

  /**
   * 高倍缩放区域重解码（E68）。
   *
   * Kotlin `ComicPageLoader.decodeRegion(ref, rect, targetEdge, cacheTag)`：深放大时
   * 对**可视区域按原始像素**重新解码，而不是放大已解码的全页位图 —— 全页解码受
   * `DECODE_MAX_EDGE`(2800) 约束，深放大细节会发虚。
   *
   * 原实现恒返回 `null`（注释写「像素级 decodeRegion 未移植」），但解码原语其实
   * 早已存在于 `platform/web/webRegionDecoder.ts` 的 `decodeRegionWeb` —— 只是
   * 没人调用它。判定、夹取、采样率、32 MiB LRU 全部在 core 的
   * `ComicPageLoader.decodeRegion` 里逐行移植好了，本方法只负责把「显示 URL」
   * 交给 Web 实现裁一次。
   *
   * 与 Kotlin 的差异（已知且可接受）：
   *   - Kotlin 返回 `Bitmap`，本实现返回 data URL —— `ComicBitmap` 没有像素数组
   *     通道，页面只把它当 `<img src>` 用，这是唯一可渲染的等价物；
   *   - Kotlin 只对本地文件生效（`ref.kind !== Local` 直接返回 null），本实现
   *     同样只接 `LOCAL`，其余返回 null 以对齐。
   */
  private readonly regionCache = new Map<string, ComicBitmap>();

  private readonly regionInflight = new Map<string, Promise<ComicBitmap | null>>();

  decodeRegion(
    local: Extract<ComicPageRef, { kind: 'LOCAL' }>,
    rect: ComicRectF,
    cacheTag: string,
  ): Promise<ComicBitmap | null> {
    // Kotlin `if (ref.kind !== Local) return null` —— 仅本地文件。
    if (local.kind !== 'LOCAL') return Promise.resolve(null);
    // Kotlin `if (rect.width() < 8 || rect.height() < 8) return null`
    if (rect.right - rect.left < 8 || rect.bottom - rect.top < 8) {
      return Promise.resolve(null);
    }
    const key = `rgn|${local.path}|${cacheTag}|${rect.left | 0},${rect.top | 0},${rect.right | 0},${rect.bottom | 0}`;
    const hit = this.regionCache.get(key);
    if (hit !== undefined) return Promise.resolve(hit);
    const pending = this.regionInflight.get(key);
    if (pending !== undefined) return pending;

    const task = decodeRegionWeb(
      resolveComicSrc(local),
      { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
      DECODE_MAX_EDGE,
    ).then(
      (bitmap) => {
        this.regionInflight.delete(key);
        if (bitmap !== null) this.regionCache.set(key, bitmap);
        return bitmap;
      },
      () => {
        // Kotlin `catch { return null }` —— 解码失败不冒泡，静默回落到低清整页。
        this.regionInflight.delete(key);
        return null;
      },
    );
    this.regionInflight.set(key, task);
    return task;
  }

  preloadWindow(entries: readonly ComicPageLoaderWindowEntry[]): void {
    // Kotlin L548-549: 整窗一次提交（逐槽调用会互相取消预载任务）
    // Kotlin L719-722「仅 Wi-Fi 预加载」：非 Wi-Fi 且计费网络时，**在线页**不提前下载；
    // 本地页与当前页（visible）不受影响 —— E67（`platform.network`）。
    void (async () => {
      let skipRemote = false;
      try {
        const { getPlatform } = await import('@platform/index');
        const policy = comicPreloadWifiOnlyRef.current;
        if (policy && !getPlatform().network.wifiConnectedOrUnmetered()) {
          skipRemote = true;
        }
      } catch (error) {
        // 端口不可用：放行（等价 Kotlin `cm == null → return true` 的兜底）。
        console.warn('[comic] network 端口未生效，预载按放行处理：', describeError(error));
      }
      for (const entry of entries) {
        if (skipRemote && !entry.visible && entry.ref.kind === 'REMOTE') continue;
        void this.loadForDisplay(entry).catch(() => {
          // 预载失败不阻断阅读（缓存未命中，渲染路径会自行报错）
        });
      }
    })();
  }

  replaceProcessed(cacheKey: string, bitmap: ComicBitmap): void {
    this.processed.set(cacheKey, bitmap);
  }

  evictProcessed(cacheKey: string): void {
    this.processed.delete(cacheKey);
    this.previews.delete(cacheKey);
    this.inflight.delete(cacheKey);
  }

  async probeSizes(pages: readonly ComicPageRef[]): Promise<void> {
    const generation = ++this.probeGeneration;
    const next: Record<string, ComicSizeInfo> = { ...this.sizeSnapshot };
    // 顺序探测避免抢占 CPU（Kotlin L326-328）
    for (const ref of pages) {
      if (generation !== this.probeGeneration) return;
      try {
        const bitmap = await measureBitmap(resolveComicSrc(ref));
        next[ref.id] = {
          width: bitmap.width,
          height: bitmap.height,
          gutter: null,
          gutterPos: null,
        };
      } catch {
        // 探测失败保留旧值（Kotlin 同语义）
      }
    }
    if (generation !== this.probeGeneration) return;
    this.sizeSnapshot = next;
    for (const listener of this.sizeListeners) listener(next);
  }

  clearProcessedCache(): void {
    this.processed.clear();
    this.previews.clear();
    this.inflight.clear();
  }

  shutdown(): void {
    this.probeGeneration += 1;
    this.clearProcessedCache();
    this.sizeSnapshot = {};
    for (const listener of this.sizeListeners) listener({});
  }
}

/* ═══════════════════════════════════════════════════════════════════════════
 * 通用 hook / 工具
 * ═══════════════════════════════════════════════════════════════════════ */

/** BoxWithConstraints 的等价：ResizeObserver 取代 constraints */
function useElementSize(ref: RefObject<HTMLElement | null>): ComicSize {
  const [size, setSize] = useState<ComicSize>(COMIC_SIZE_ZERO);
  useEffect(() => {
    const el = ref.current;
    if (el === null) return;
    const apply = (): void => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      setSize((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}

/**
 * `LocalLifecycleOwner.current.lifecycle.currentStateFlow.collectAsStateWithLifecycle()`
 * → `readerResumed`（ComicReaderCore.kt L459-462）。
 *
 * ```kotlin
 * val lifecycleState by lifecycle.currentStateFlow.collectAsStateWithLifecycle()
 * val readerResumed = lifecycleState.isAtLeast(Lifecycle.State.RESUMED)
 * val autoReadingActive = autoRead && !panelShown && readerResumed && !showTouchEditor
 * ```
 *
 * 这个值只用于**自动阅读**的让位判定（Kotlin 全文只有 `autoReadingActive` 一个消费者，
 * 见 L745 / L762 / L773 三处引擎实参）。Web 侧 `RESUMED` 的等价物就是
 * 「页面在前台」：`@platform/index` 的 `appLifecycle` 端口（浏览器
 * `document.visibilityState !== 'hidden'`；iOS 走 Capacitor 的 App 插件）。
 *
 * 端口缺失/抛错时退回 `true`（= 不因宿主限制而禁用自动阅读），而不是 `false`：
 * 拿不到生命周期信息时把自动阅读永久关掉，会让一个**功能**在无提示的情况下失效，
 * 而 Kotlin 从不会有「拿不到 lifecycle」这条分支。
 */
function useComicAppForeground(): boolean {
  const [foreground, setForeground] = useState(true);
  useEffect(() => {
    let cancelled = false;
    let unsubscribe: (() => void) | null = null;
    const apply = (next: boolean): void => {
      if (!cancelled) setForeground(next);
    };
    void (async () => {
      try {
        const { getPlatform } = await import('@platform/index');
        const lifecycle = (
          getPlatform() as {
            appLifecycle?: {
              isForeground(): boolean;
              subscribe(listener: (foreground: boolean) => void): () => void;
            };
          }
        ).appLifecycle;
        if (cancelled) return;
        if (lifecycle === undefined) return;
        apply(lifecycle.isForeground());
        unsubscribe = lifecycle.subscribe(apply);
      } catch (error) {
        // 端口不可用：保持 `true`（不改变自动阅读的可用性）。
        console.warn('[comic] appLifecycle 端口未生效，自动阅读按前台处理：', describeError(error));
      }
    })();
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, []);
  return foreground;
}

function clampIndex(value: number, count: number): number {
  if (count <= 0) return 0;
  return Math.min(count - 1, Math.max(0, value));
}

/** Kotlin `value.coerceIn(0, (size - 1).coerceAtLeast(0))` */
function coercePage(value: number, pageCount: number): number {
  return Math.min(Math.max(pageCount - 1, 0), Math.max(0, value));
}

function bitmapSizeOf(state: PageBitmapState): ComicSize {
  if (state.kind !== 'READY') return COMIC_SIZE_ZERO;
  return { width: state.bitmap.width, height: state.bitmap.height };
}

/* ═══════════════════════════════════════════════════════════════════════════
 * ComicLoadingFeedback (Kotlin L2089-2114)
 * ═══════════════════════════════════════════════════════════════════════ */

interface LoadingFeedbackProps {
  readonly ref_: ComicPageRef | null;
  readonly transfer: ComicTransferLike | null;
  readonly onRetry: (() => void) | null;
}

function ComicLoadingFeedback({ ref_, transfer, onRetry }: LoadingFeedbackProps): ReactNode {
  // Kotlin L2091-2092: 每秒 tick 计时
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setElapsed((prev) => prev + 1), LOADING_TICK_MS);
    return () => window.clearInterval(timer);
  }, []);

  const fraction = transfer?.fraction ?? null;
  const bytes = transfer?.bytes ?? 0;
  // Kotlin L2100-2108 的文案分支（纯函数在 core/comicLoadingLabel）
  const label = comicLoadingLabel(fraction, bytes, elapsed);

  return (
    <div className="comic-loading" data-page-id={ref_?.id ?? ''}>
      {/* Kotlin L2099 ChasingDots(size = 40.dp, secondary) → CSS 三点动画 */}
      <div className="comic-chasing-dots" aria-hidden>
        <span />
        <span />
        <span />
      </div>
      {fraction !== null && fraction < 1 ? (
        <div
          className="comic-linear-progress"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(fraction * 100)}
        >
          <div
            className="comic-linear-progress-fill"
            style={{ width: `${String(fraction * 100)}%` }}
          />
        </div>
      ) : null}
      <p className="comic-loading-label">{label}</p>
      {elapsed >= RETRY_HINT_SEC && onRetry !== null ? (
        <button type="button" className="comic-text-button" onClick={onRetry}>
          {tr('重新加载')}
        </button>
      ) : null}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
 * ComicRefinementFeedback (Kotlin L2008-2015)
 * ═══════════════════════════════════════════════════════════════════════ */

interface RefinementProps {
  readonly refining: boolean;
  readonly error: Error | null;
  readonly onRetry: () => void;
}

function ComicRefinementFeedback({ refining, error, onRetry }: RefinementProps): ReactNode {
  // Kotlin L2010: !refining && error == null → 不渲染
  if (!refining && error === null) return null;
  return (
    <div className="comic-refinement">
      {error === null ? (
        <p className="comic-refinement-text">高清图加载中…</p>
      ) : (
        <button type="button" className="comic-text-button" onClick={onRetry}>
          {tr('高清图加载失败 · 重试')}
        </button>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
 * PagePlaceholder (Kotlin L2057-2086)
 * ═══════════════════════════════════════════════════════════════════════ */

interface PlaceholderProps {
  readonly state: PageBitmapState;
  readonly onRetry: () => void;
  readonly enhanceHint: string | null;
  readonly ref_: ComicPageRef | null;
  readonly transfer: ComicTransferLike | null;
}

function PagePlaceholder({
  state,
  onRetry,
  enhanceHint,
  ref_,
  transfer,
}: PlaceholderProps): ReactNode {
  if (state.kind === 'READY') return null;
  if (state.kind === 'FAILED') {
    // Kotlin L2076-2083
    return (
      <div className="comic-placeholder comic-placeholder--failed">
        <p className="comic-failed-text">{tr('图片加载失败')}</p>
        <button type="button" className="comic-text-button" onClick={onRetry}>
          {tr('点击重试')}
        </button>
      </div>
    );
  }
  return (
    // Kotlin L2060-2075
    <div className="comic-placeholder">
      <ComicLoadingFeedback ref_={ref_} transfer={transfer} onRetry={onRetry} />
      {/* Kotlin L2071-2073 */}
      {enhanceHint !== null ? <p className="comic-hint">{enhanceHint}</p> : null}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
 * ZoomableImageLayer (Kotlin L2023-2055)
 * ═══════════════════════════════════════════════════════════════════════ */

interface ZoomLayerProps {
  readonly scale: number;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly contentWidth: number;
  readonly contentHeight: number;
  readonly stretch: boolean;
  /**
   * 双页位置修正的屏幕空间平移（Kotlin `DoubleSpreadContent` 的 `shiftXPx/YPx`）。
   * Compose `graphicsLayer` 的 translation 与 scale 同层、不乘 scale；因此它必须
   * 并入本层 translate，不能写进被 scale 的子层（否则 shift 会随缩放漂移）。
   * 单页保持默认 0（Kotlin 单页分支没有位置修正）。
   */
  readonly shiftX?: number;
  readonly shiftY?: number;
  readonly children: ReactNode;
}

function ZoomableImageLayer({
  scale,
  offsetX,
  offsetY,
  contentWidth,
  contentHeight,
  stretch,
  shiftX = 0,
  shiftY = 0,
  children,
}: ZoomLayerProps): ReactNode {
  // Kotlin L2041-2052: contentSize 未落值时兜底 fillMaxSize；  // 否则 requiredWidth/Height 不过父约束（超尺寸档不被压扁）。
  const inner: CSSProperties =
    stretch || contentWidth <= 0 || contentHeight <= 0
      ? { width: '100%', height: '100%' }
      : { width: `${String(contentWidth)}px`, height: `${String(contentHeight)}px` };

  return (
    <div
      className="comic-zoom-layer"
      style={{
        transform: `translate(${String(offsetX + shiftX)}px, ${String(offsetY + shiftY)}px) scale(${String(scale)})`,
      }}
    >
      <div className="comic-zoom-content" style={inner}>
        {children}
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
 * useComicPageBitmap — rememberPageBitmap 的等价 (Kotlin L817-894)
 * ═══════════════════════════════════════════════════════════════════════ */

interface PageBitmapArgs {
  readonly loader: ComicPageLoaderPort;
  readonly slot: ComicSlot | null;
  readonly config: ComicReaderConfig;
  readonly bookState: ComicBookState;
  readonly retry: number;
  readonly visible: boolean;
  readonly sizes: Readonly<Record<string, ComicSizeInfo>>;
}

function useComicPageBitmap({
  loader,
  slot,
  config,
  bookState,
  retry,
  visible,
  sizes,
}: PageBitmapArgs): PageBitmapState {
  const cacheKey =
    slot === null
      ? null
      : comicCacheKey(
          slot.ref,
          slot.half,
          imagePipelineFingerprint(config),
          effectiveRotation(config.bookRotation, pageRotationOf(bookState, slot.ref.id)),
          slot.slice,
        );
  const translation = useContext(ReaderTranslationContext);
  const subscribe = useCallback((listener: () => void) =>
    translation && cacheKey ? translation.subscribePage(cacheKey, listener) : () => {}, [translation, cacheKey]);
  const getTranslation = useCallback(() => config.translationEnabled && cacheKey ? translation?.get(cacheKey) ?? null : null,
    [config.translationEnabled, translation, cacheKey]);
  const translated = useSyncExternalStore(subscribe, getTranslation, getTranslation);
  const slotId = slot?.ref.id ?? '';
  const half = slot?.half ?? 'FULL';
  const rotation = slot === null ? 0 : effectiveRotation(config.bookRotation, pageRotationOf(bookState, slot.ref.id));
  const gutterPos = slot === null ? null : (sizes[slot.ref.id]?.gutterPos ?? null);
  const splitPosition = config.splitPosition;
  const cropMode = config.cropMode;
  const manualCrop = config.manualCrop;
  const brightness = config.filterBrightness;
  const contrast = config.filterContrast;
  const saturation = config.filterSaturation;
  const hue = config.filterHue;
  const gamma = config.filterGamma;
  const sharpen = config.filterSharpen;
  const shadow = config.filterShadow;
  const bw = config.filterBW;
  const enhanceMode = config.enhanceMode;
  const enhanceStrength = config.enhanceStrength;

  // Kotlin L838-859: 初值同步读缓存 —— 缓存命中时第一帧即 Ready（无 Loading 中间态）
  const [entry, setEntry] = useState<{
    key: string | null;
    state: PageBitmapState;
  }>(() => ({ key: cacheKey, state: seedBitmapState(loader, cacheKey) }));

  // Kotlin L857-859: state 按 cacheKey 键控 —— 键变化时不复用旧页状态
  // （render 期从缓存重新播种，不做 set-state-in-render）
  const state: PageBitmapState =
    entry.key === cacheKey ? entry.state : seedBitmapState(loader, cacheKey);

  useEffect(() => {
    if (slot === null || cacheKey === null) return;
    let cancelled = false;
    // Kotlin L872-879: Geometry = 拆分半页 + 有效拆分位置 + 旋转 + 裁边
    const geometry = {
      half,
      splitPosition: effectiveSplitPosition({ ...config, splitPosition }, gutterPos),
      rotationDeg: rotation,
      cropMode,
      manualCrop,
      ...(slot.slice === undefined ? {} : { slice: slot.slice }),
    } as const;
    const tone = {
      brightness,
      contrast,
      saturation,
      hue,
      gamma,
      sharpen,
      shadow,
      bw,
      enhanceMode,
      enhanceStrength,
    } as const;
    void loader
      .loadForDisplay({ ref: slot.ref, cacheKey, geometry, tone, visible })
      .then((bitmap) => {
        if (cancelled) return;
        setEntry({ key: cacheKey, state: { kind: 'READY', bitmap, refining: false, error: null } });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        const err = error instanceof Error ? error : new Error(tr('图片加载失败'));
        // Kotlin L886-888: 已有 Ready 时保留位图并标记错误
        setEntry((prev) => {
          const base = prev.key === cacheKey ? prev.state : state;
          return {
            key: cacheKey,
            state:
              base.kind === 'READY'
                ? { kind: 'READY', bitmap: base.bitmap, refining: false, error: err }
                : { kind: 'FAILED', error: err },
          };
        });
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    loader,
    slot,
    cacheKey,
    retry,
    visible,
    slotId,
    half,
    rotation,
    gutterPos,
    splitPosition,
    cropMode,
    manualCrop,
    brightness,
    contrast,
    saturation,
    hue,
    gamma,
    sharpen,
    shadow,
    bw,
    enhanceMode,
    enhanceStrength,
  ]);

  return translated ? { kind: 'READY', bitmap: translated, refining: false, error: null } : state;
}

/** Kotlin seed()（L838-855）：同步读缓存播种 */
function seedBitmapState(loader: ComicPageLoaderPort, cacheKey: string | null): PageBitmapState {
  if (cacheKey === null) return { kind: 'LOADING' };
  const hit = loader.peekProcessed(cacheKey);
  if (hit !== null) return { kind: 'READY', bitmap: hit, refining: false, error: null };
  const preview = loader.peekReadingPreview(cacheKey);
  if (preview !== null) return { kind: 'READY', bitmap: preview, refining: true, error: null };
  return { kind: 'LOADING' };
}

/* ═══════════════════════════════════════════════════════════════════════════
 * 缩放手势（ComicZoomGesture.kt：core/comicZoomGesture.ts 的机器已移植，但它是
 * `async generator` + PointerEventSource 端口；页面仍是 Pointer Events 手写实现，待适配）
 * 保留语义：缩放 / 平移 / 橡胶带回弹 / 双击档位 / 长按 QuickZoom /
 *           双指合拢退出 / 触边翻页 / 惯性回弹
 * ═══════════════════════════════════════════════════════════════════════ */

const DOUBLE_TAP_TOLERANCE_MS = 300;
const DOUBLE_TAP_DIST_PX = 40;
/** Kotlin `ComicZoomGesture.kt` L417 `longPressTimeout = 380L`。 */
const LONG_PRESS_MS = 380;
const LONG_PRESS_SLOP_PX = 12;
/** CURL 档：父级 pager 手势转给 GL 前必须越过的横向 slop（避免点按/抖动误开局）。 */
const CURL_GESTURE_SLOP_PX = 8;
/** Kotlin ComicZoomGesture：从 1x 合拢 < 0.62 → 退出请求 */
const PINCH_CLOSE_RATIO = 0.62;
/** Kotlin ComicZoomState(maxScale = 5f) */
const ZOOM_MAX = 5;
/** 回弹动画时长（近似 spring(dampingRatio = 0.85, stiffness = 380)） */
const ZOOM_RELEASE_MS = 200;

interface ZoomTransform {
  readonly scale: number;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly gestureActive: boolean;
  readonly releaseAnimating: boolean;
  readonly gestureEpoch: number;
}

const INITIAL_ZOOM: ZoomTransform = {
  scale: 1,
  offsetX: 0,
  offsetY: 0,
  gestureActive: false,
  releaseAnimating: false,
  gestureEpoch: 0,
};

/** 中档（ComicZoomState.mediumScale：≥2.5x、≤4x、钳 [minScale, maxScale]） */
function mediumScale(content: ComicSize, container: ComicSize): number {
  const fill =
    content.width > 1 && content.height > 1 && container.width > 1
      ? Math.max(container.width / content.width, container.height / content.height)
      : 2.5;
  return Math.min(5, Math.max(1, Math.max(2.5, Math.min(fill, 4))));
}

/** 1:1 原始像素档（oneToOneScale） */
function oneToOneScale(content: ComicSize, intrinsic: ComicSize): number {
  if (intrinsic.width < 1 || content.width < 1) return Number.NaN;
  const s = intrinsic.width / content.width;
  return s > mediumScale(content, { width: 1, height: 1 }) * 1.1 && s <= ZOOM_MAX ? s : Number.NaN;
}

/** 双击档位序列（去重、升序） */
function stepScales(content: ComicSize, container: ComicSize, intrinsic: ComicSize): number[] {
  const base = [1, mediumScale(content, container)];
  const one = oneToOneScale(content, intrinsic);
  if (!Number.isNaN(one)) base.push(one);
  return [...new Set(base.map((v) => Math.round(v * 100) / 100))].sort((a, b) => a - b);
}

/** 下一个双击目标（zoomimage 0.35 容差） */
function nextStepScale(steps: readonly number[], current: number): number {
  for (let i = 1; i < steps.length; i += 1) {
    const step = steps[i] ?? 1;
    const prev = steps[i - 1] ?? 1;
    if (step > current + 0.35 * (step - prev)) return step;
  }
  return steps[0] ?? 1;
}

/* ═══════════════════════════════════════════════════════════════════════════
 * ComicSpreadCell (Kotlin L1552-1639) + SinglePageContent (L1717-1877)
 *                              + DoubleSpreadContent (L1880-2006)
 * 结构性调整（已标注）：两个槽位的位图加载上提到 cell 内两次无条件 hook 调用，
 * 使 contentSize / intrinsicSize 全部在 render 期派生，避免 effect 内 setState。
 * ═══════════════════════════════════════════════════════════════════════ */

interface SpreadCellProps {
  readonly spread: ComicSpread;
  readonly config: ComicReaderConfig;
  readonly loader: ComicPageLoaderPort;
  readonly bookState: ComicBookState;
  readonly sizes: Readonly<Record<string, ComicSizeInfo>>;
  readonly callbacks: ComicGestureCallbacks;
  readonly onBitmapShown: (bitmap: ComicBitmap) => void;
  readonly onZoomChanged: (zoomed: boolean) => void;
  readonly mirrorX: boolean;
  readonly isCurrentPage: boolean;
  readonly transferFor: (ref: ComicPageRef) => ComicTransferLike | null;
  /**
   * `ComicZoomGesture.kt` L751-752 `comicEdgeSwipe(…, zones = …)` —— 自定义分区可以
   * 拦下侧边滑动退出（L763 `allowsNativeSwipe()`）。`undefined` 等价 Kotlin 默认
   * `zones = null`（无自定义区 ⇒ 放行）。
   */
  readonly zones?: TouchZoneConfig;
  /**
   * CURL 档静态层排版上下文：**只有** `ComicPagedReader` 传入，其它 pager 保持
   * `undefined`（不改变它们的单/双页 DOM）。
   *
   * `DOUBLE` 引擎按左右两个物理半页排版，即使当前 spread 只有一槽（封面/末页）：
   * GL 侧 `curlPageRects` 把 actual solo 放在 LTR 左 / RTL 右，伙伴留白。静态
   * DOM 必须复用同一个槽位矩形，否则它会按「单页 spread」居中铺满整屏，卷页
   * 交接时页面尺寸/位置会跳。这里只传布局域标记，矩形仍在 cell 内用**已加载**
   * 的成品内禀算 —— 与 GL 的 `intrinsicByKey` 同源。
   */
  readonly curlStatic?: { readonly twoPage: boolean };
  /** FADE 只移动纸面，不能改变父槽原生 scroll-snap 的定位点。 */
  readonly fadeTranslation?: readonly [number, number] | null;
}

/** Keep the original loader bitmap in the DOM. The WebGL texture is only for motion. */
export function ComicCurlStaticLayer({
  frame, placements, spread, bitmaps, error, onRetry,
}: {
  readonly frame: RectF;
  readonly placements: readonly CurlPagePlacement[];
  readonly spread: ComicSpread;
  readonly bitmaps: readonly (ComicBitmap | null)[];
  readonly error: Error | null;
  readonly onRetry: () => void;
}): ReactNode {
  return (
    <div className="comic-curl-static" data-testid="comic_curl_static">
      {placements.map(({ slotIndex, rect }) => {
        const bitmap = bitmaps[slotIndex];
        const slot = spread.slots[slotIndex];
        if (!slot || !bitmap) return null;
        return (
          <img
            key={slotIndex}
            data-curl-slot={slotIndex}
            className="comic-img comic-img--fillbounds"
            style={{
              position: 'absolute',
              left: rect.left - frame.left,
              top: rect.top - frame.top,
              width: rect.width(),
              height: rect.height(),
            }}
            src={bitmap.src}
            alt={`第 ${String(slot.rawIndex + 1)} 页`}
            draggable={false}
            onError={onRetry}
          />
        );
      })}
      <ComicRefinementFeedback refining={false} error={error} onRetry={onRetry} />
    </div>
  );
}

function ComicSpreadCell(props: SpreadCellProps): ReactNode {
  const {
    spread,
    config,
    loader,
    bookState,
    sizes,
    callbacks,
    onBitmapShown,
    onZoomChanged,
    mirrorX,
    isCurrentPage,
    transferFor,
    zones = null,
    curlStatic,
  } = props;

  /** 手机档增强的真实就绪状态（原生桥未就绪 ⇒ 加载占位说「不可用」）。 */
  const mobileReady = useMangaJaNaiMobileReady();
  /** 完整档增强的真实就绪状态（`full.onnx` 未通过 pin 校验 ⇒ 同样说「不可用」）。 */
  const fullReady = useMangaJaNaiFullReady();

  const hostRef = useRef<HTMLDivElement | null>(null);
  const container = useElementSize(hostRef);
  const rtl = config.direction === 'RTL';
  const isDouble = spread.slots.length === 2;

  const slotA: ComicSlot | null = spread.slots[0] ?? null;
  const slotB: ComicSlot | null = spread.slots[1] ?? null;
  const [retry, setRetry] = useState(0);
  const stateA = useComicPageBitmap({
    loader,
    slot: slotA,
    config,
    bookState,
    retry,
    visible: isCurrentPage,
    sizes,
  });
  const stateB = useComicPageBitmap({
    loader,
    slot: slotB,
    config,
    bookState,
    retry,
    visible: isCurrentPage,
    sizes,
  });

  const intrinsicA = bitmapSizeOf(stateA);
  const intrinsicB = bitmapSizeOf(stateB);

  // Kotlin L1758-1760 / L1906-1914: 适配尺寸在 render 期同步求值
  const gapPx = config.doubleGapDp;
  // Kotlin L2238-2243: 每页各自按 `config.fit`（含 CUSTOM 档）适配到半栏宽度，
  // 不是固定 contain——FIT_WIDTH/FILL/CUSTOM 在双页里也必须按各自定义贴合。
  const fitOne = (intrinsic: ComicSize): ComicSize =>
    fittedSizeWithCustom(
      intrinsic,
      { width: Math.max(1, (container.width - gapPx) / 2), height: container.height },
      config.fit,
      config.customFitScale,
      config.customFitBase,
    );
  // CSS 像素下密度为 1。静态图和 GL 必须使用相同的槽位、方向和 fit；
  // 任意槽位仍在精修/加载时保留原有的预览、失败和重试界面。
  const bitmaps = [finalPageBitmap(stateA), finalPageBitmap(stateB)];
  const staticLayout = (() => {
    if (!curlStatic || !spread.slots.every((_, index) => bitmaps[index] != null)) return null;
    const { twoPage } = curlStatic;
    const intrinsicOf = (slot: ComicSlot) => bitmaps[spread.slots.indexOf(slot)] ?? null;
    const pageConfig = spread.slots[0]?.slice === undefined ? config : { ...config, fit: 'FIT_PAGE' as const };
    const args = [twoPage, spread, pageConfig, container.width, container.height, 1, intrinsicOf] as const;
    const bounds = curlZoomBounds(twoPage, curlPageRects(...args));
    if (!bounds) return null;
    const placements = curlStaticPlacements(...args);
    if (placements.length !== spread.slots.length) return null;
    // 封面只画实际页，缩放中心仍按整张双页纸（包括留白伙伴）。
    const frame = twoPage && !isDouble ? placements[0]!.rect : bounds;
    return { bounds, placements, frame };
  })();
  const fittedA = isDouble
    ? fitOne(intrinsicA)
    : fittedSizeWithCustom(intrinsicA, container, slotA?.slice === undefined ? config.fit : 'FIT_PAGE', config.customFitScale, config.customFitBase);
  const fittedB = fitOne(intrinsicB);
  const contentSize: ComicSize = staticLayout
    ? { width: staticLayout.bounds.width(), height: staticLayout.bounds.height() }
    : isDouble
      ? { width: fittedA.width + fittedB.width + gapPx, height: Math.max(fittedA.height, fittedB.height) }
      : fittedA;

  // 1:1 档基准：loader.sizes 的原始文件像素优先（Kotlin L1747-1752 / L1922-1935）
  const rawA = slotA === null ? undefined : sizes[slotA.ref.id];
  const rawB = slotB === null ? undefined : sizes[slotB.ref.id];
  const intrinsicSize: ComicSize = isDouble
    ? rawA !== undefined && rawA.width > 0
      ? {
          width: rawA.width + (rawB?.width ?? intrinsicB.width),
          height: Math.max(rawA.height, rawB?.height ?? intrinsicB.height),
        }
      : { width: intrinsicA.width + intrinsicB.width, height: Math.max(intrinsicA.height, intrinsicB.height) }
    : slotA?.slice === undefined && rawA !== undefined && rawA.width > 0 && rawA.height > 0
      ? { width: rawA.width, height: rawA.height }
      : intrinsicA;

  /* ── 缩放 / 平移状态（render 期可变，事件回调里更新） ── */
  const [zoom, setZoom] = useState<ZoomTransform>(INITIAL_ZOOM);
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const pinchRef = useRef<{ dist: number; scale: number } | null>(null);
  const lastTapRef = useRef<{ t: number; x: number; y: number } | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const panOriginRef = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const movedRef = useRef(false);
  /**
   * 长按放大会话（Kotlin `92b7f922 ComicZoomGesture.kt` `animateHoldZoomIn`）：
   * `transition` 是本次动画的起止状态，`panX/Y` 是动画期间累计的跟手量。
   * 动画 220ms；结束后 `progress = 1`，跟手量按落定帧合成。
   */
  const holdZoomRef = useRef<{
    transition: ComicZoomTransition;
    panX: number;
    panY: number;
    progress: number;
    /** 上一个指针位置（与 Kotlin `point - previous` 同义）。 */
    lastX: number;
    lastY: number;
    /** 长按放大（而非双击回档/松手还原）：期间消费指针并累计平移。 */
    holding: boolean;
  } | null>(null);
  /** 过渡的 rAF 句柄与代次（新手势或松手立即作废旧帧）。 */
  const zoomFrameRef = useRef<number | null>(null);
  const zoomTokenRef = useRef(0);

  // 卸载即停帧：过渡可能还在跑，避免对已卸载组件 setZoom。
  useEffect(
    () => () => {
      zoomTokenRef.current += 1;
      if (zoomFrameRef.current !== null) {
        window.cancelAnimationFrame(zoomFrameRef.current);
        zoomFrameRef.current = null;
      }
    },
    [],
  );

  const panLimitX = Math.max(0, (contentSize.width * zoom.scale - container.width) / 2);
  const panLimitY = Math.max(0, (contentSize.height * zoom.scale - container.height) / 2);
  // Kotlin ComicZoomState.isZoomed: scale > 1.02f || canPan
  const isZoomed = zoom.scale > 1.02 || panLimitX > 0.5 || panLimitY > 0.5;

  const zoomSnapshot: ComicZoomSnapshot = {
    scale: zoom.scale,
    offsetX: zoom.offsetX,
    offsetY: zoom.offsetY,
    containerSize: container,
    contentSize,
    intrinsicSize,
    gestureActive: zoom.gestureActive,
    releaseAnimating: zoom.releaseAnimating,
    gestureEpoch: zoom.gestureEpoch,
  };

  // 镜像容器内的局部坐标还原为物理坐标（Kotlin L1586-1595）
  const physicalCallbacks: ComicGestureCallbacks = mirrorX
    ? {
        onTapZone: (pos, size) =>
          callbacks.onTapZone({ width: size.width - pos.width, height: pos.height }, size),
        onLongPress: callbacks.onLongPress,
        onPinchClose: callbacks.onPinchClose,
        onEdgeBack: callbacks.onEdgeBack,
        onZoomedEdgeSwipe: (dir) => callbacks.onZoomedEdgeSwipe?.(-dir),
      }
    : callbacks;

  // 边缘滑动退出（Kotlin L1614-1618 comicEdgeSwipe）
  const edgeRef = useRef<{ x: number; y: number; active: boolean } | null>(null);

  // 高倍缩放区域重解码（Kotlin L1783-1834）：手势结束（gestureEpoch 变化）后触发
  const pipelineIdle = useMemo(() => {
    if (slotA === null) return true;
    return !geometryHasWork(
      {
        half: slotA.half,
        splitPosition: effectiveSplitPosition(config, rawA?.gutterPos ?? null),
        rotationDeg: effectiveRotation(config.bookRotation, pageRotationOf(bookState, slotA.ref.id)),
        cropMode: config.cropMode,
        manualCrop: config.manualCrop,
      },
      toneOf(config),
    );
  }, [slotA, rawA, config, bookState]);

  useEffect(() => {
    if (slotA === null || slotA.ref.kind !== 'LOCAL') return;
    if (!pipelineIdle || slotA.slice !== undefined) return;
    if (zoom.gestureActive || zoom.releaseAnimating) return;
    if (intrinsicSize.width <= 0 || contentSize.width <= 0) return;
    // 显示比例相对「原始文件像素」< 1.15 → 不触发
    const fitScale = contentSize.width / intrinsicSize.width;
    const downsample = rawA !== undefined && rawA.width > 0 ? intrinsicA.width / rawA.width : 1;
    const dispPerOrig = fitScale * zoom.scale * downsample;
    if (dispPerOrig < 1.15) return;
    if (rawA === undefined) return;
    if (rawA.width <= intrinsicA.width && rawA.height <= intrinsicA.height) return;
    const rect = visibleIntrinsicRect(zoomSnapshot);
    if (rect === null) return;
    // 外扩 12% 缓冲，平移小幅抖动不重复解码（Kotlin L1815-1823）
    const expanded: ComicRectF = {
      left: Math.max(0, rect.left - rectfWidth(rect) * 0.12),
      top: Math.max(0, rect.top - rectfHeight(rect) * 0.12),
      right: Math.min(rawA.width, rect.right + rectfWidth(rect) * 0.12),
      bottom: Math.min(rawA.height, rect.bottom + rectfHeight(rect) * 0.12),
    };
    // Kotlin L1824 `loader.decodeRegion(local, expanded, cacheTag = cacheKey)`：
    // local 即上面守卫过的 LOCAL 页引用 `slotA.ref`（不是整个 slot）。
    void loader.decodeRegion(slotA.ref, expanded, cacheKeyOf(slotA, config, bookState));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    zoom.gestureEpoch,
    zoom.gestureActive,
    zoom.releaseAnimating,
    zoom.scale,
    zoom.offsetX,
    zoom.offsetY,
    pipelineIdle,
    intrinsicA.width,
    intrinsicA.height,
    intrinsicSize.width,
    intrinsicSize.height,
    contentSize.width,
    contentSize.height,
    container.width,
    container.height,
    rawA?.width,
    rawA?.height,
  ]);

  const clampOffsets = (scale: number, ox: number, oy: number): readonly [number, number] => {
    const lx = Math.max(0, (contentSize.width * scale - container.width) / 2);
    const ly = Math.max(0, (contentSize.height * scale - container.height) / 2);
    // 缩放阻尼回弹（panpf/zoomimage limitScaleWithRubberBand，c = 0.55）
    const rubber = (value: number, limit: number): number => {
      if (limit <= 0) return value * 0.3;
      const over = Math.abs(value) - limit;
      if (over <= 0) return value;
      const sign = value > 0 ? 1 : -1;
      return sign * (limit + over / (1 + over / (limit * 0.55)));
    };
    return [rubber(ox, lx), rubber(oy, ly)];
  };

  /** 松手回弹：近似 Animatable.animateTo(spring) + gestureEpoch 递增 */
  const releaseZoom = (target: number): void => {
    const [ox, oy] = clampOffsets(target, 0, 0);
    setZoom((prev) => ({
      ...prev,
      scale: target,
      offsetX: ox,
      offsetY: oy,
      gestureActive: false,
      releaseAnimating: true,
    }));
    window.setTimeout(() => {
      setZoom((prev) => ({
        ...prev,
        releaseAnimating: false,
        gestureEpoch: prev.gestureEpoch + 1,
      }));
    }, ZOOM_RELEASE_MS);
    onZoomChanged(target > 1.02);
  };

  /** 作废尚未结束的过渡帧（Kotlin `transformToken++` 的等价物）。 */
  const cancelZoomAnimation = (): void => {
    zoomTokenRef.current += 1;
    if (zoomFrameRef.current !== null) {
      window.cancelAnimationFrame(zoomFrameRef.current);
      zoomFrameRef.current = null;
    }
  };

  /**
   * 长按放大（`ComicZoomGesture.kt` `animateHoldZoomIn`，Android 1.6.12 / 92b7f922）：
   * 220ms 内从当前倍率渐变到 `min(2.8, mediumScale())`，焦点钉在长按点；
   * 动画期间手指位移累计到 `holdZoomRef.panX/Y`，由帧合成，不直接写 offset。
   */
  const animateHoldZoomIn = (
    targetScale: number,
    focal: { readonly x: number; readonly y: number },
  ): void => {
    cancelZoomAnimation();
    const token = zoomTokenRef.current;
    const transition = planComicZoomTransition(
      {
        containerWidth: container.width,
        containerHeight: container.height,
        contentWidth: contentSize.width,
        contentHeight: contentSize.height,
      },
      { scale: zoom.scale, offsetX: zoom.offsetX, offsetY: zoom.offsetY },
      targetScale,
      focal,
    );
    holdZoomRef.current = {
      transition,
      panX: 0,
      panY: 0,
      progress: 0,
      lastX: focal.x,
      lastY: focal.y,
      holding: true,
    };
    const started = window.performance.now();
    const step = (): void => {
      zoomFrameRef.current = null;
      const session = holdZoomRef.current;
      // 代次已过期（松手还原 / 新手势接管）：只停帧，不再写变换
      if (session === null || token !== zoomTokenRef.current) return;
      const elapsed = window.performance.now() - started;
      const progress = Math.min(1, Math.max(0, elapsed / COMIC_ZOOM_ANIM_MS));
      session.progress = progress;
      const frame = comicZoomTransitionFrame(transition, progress, {
        x: session.panX,
        y: session.panY,
      });
      setZoom((prev) => ({
        ...prev,
        scale: frame.scale,
        offsetX: frame.offsetX,
        offsetY: frame.offsetY,
      }));
      onZoomChanged(frame.scale > 1.02);
      if (progress < 1) {
        zoomFrameRef.current = window.requestAnimationFrame(step);
      }
    };
    zoomFrameRef.current = window.requestAnimationFrame(step);
  };

  /**
   * 长按期间的跟手平移：过渡未结束时只累计（动画帧负责合成），结束后回落为
   * 带橡胶带的普通平移（`ComicZoomState.holdPanBy`）。
   */
  const holdZoomPanBy = (dx: number, dy: number): void => {
    if (dx === 0 && dy === 0) return;
    const session = holdZoomRef.current;
    if (session !== null && session.progress < 1) {
      session.panX += dx;
      session.panY += dy;
      return;
    }
    const scaleNow = zoom.scale;
    const [ox, oy] = clampOffsets(scaleNow, zoom.offsetX + dx, zoom.offsetY + dy);
    setZoom((prev) => ({ ...prev, offsetX: ox, offsetY: oy }));
  };

  /**
   * 长按松手还原（`animateReset`）：从**当前**倍率/偏移出发，220ms 渐回 1x，
   * 不是先跳回 1x 再淡出；中途松手因此连续，不闪跳。
   */
  const releaseHoldZoom = (): void => {
    const session = holdZoomRef.current;
    holdZoomRef.current = null;
    if (session === null) {
      releaseZoom(1);
      return;
    }
    // 还原从**当前帧**出发：中途松手不得先跳到目标倍率再缩回
    // （Kotlin 先 `pending?.cancel(); pending?.join()` 再 `animateReset()`，同义）。
    const current =
      session.progress >= 1
        ? comicZoomTransitionSettled(session.transition, { x: session.panX, y: session.panY })
        : comicZoomTransitionFrame(session.transition, session.progress, {
            x: session.panX,
            y: session.panY,
          });
    cancelZoomAnimation();
    const token = zoomTokenRef.current;
    const transition = planComicZoomTransition(
      {
        containerWidth: container.width,
        containerHeight: container.height,
        contentWidth: contentSize.width,
        contentHeight: contentSize.height,
      },
      { scale: current.scale, offsetX: current.offsetX, offsetY: current.offsetY },
      COMIC_ZOOM_MIN_SCALE,
    );
    const started = window.performance.now();
    const step = (): void => {
      zoomFrameRef.current = null;
      if (token !== zoomTokenRef.current) return;
      const elapsed = window.performance.now() - started;
      const progress = Math.min(1, Math.max(0, elapsed / COMIC_ZOOM_ANIM_MS));
      const frame = comicZoomTransitionFrame(transition, progress);
      setZoom((prev) => ({
        ...prev,
        scale: frame.scale,
        offsetX: frame.offsetX,
        offsetY: frame.offsetY,
        gestureActive: progress < 1,
        // 缩回过程中保持「动画进行中」信号：区域重解码等空闲逻辑要继续让位
        releaseAnimating: progress < 1,
      }));
      if (progress >= 1) {
        setZoom((prev) => ({
          ...prev,
          scale: 1,
          offsetX: 0,
          offsetY: 0,
          gestureActive: false,
          releaseAnimating: false,
          gestureEpoch: prev.gestureEpoch + 1,
        }));
        onZoomChanged(false);
        return;
      }
      zoomFrameRef.current = window.requestAnimationFrame(step);
    };
    zoomFrameRef.current = window.requestAnimationFrame(step);
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    // `transformToken++`：新手势立即接管，旧过渡帧自停
    cancelZoomAnimation();
    holdZoomRef.current = null;
    // jsdom / 旧 WebView 缺 setPointerCapture —— 缺失时降级为普通事件流
    if (typeof event.currentTarget.setPointerCapture === 'function') {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    movedRef.current = false;
    edgeRef.current = { x: event.clientX, y: event.clientY, active: false };
    setZoom((prev) => ({ ...prev, gestureActive: true, releaseAnimating: false }));
    onZoomChanged(isZoomed);

    if (pointersRef.current.size >= 2) {
      const pts = [...pointersRef.current.values()];
      const a = pts[0];
      const b = pts[1];
      if (a !== undefined && b !== undefined) {
        pinchRef.current = {
          dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
          scale: zoom.scale,
        };
      }
      if (longPressTimerRef.current !== null) window.clearTimeout(longPressTimerRef.current);
      return;
    }

    panOriginRef.current = {
      x: event.clientX,
      y: event.clientY,
      ox: zoom.offsetX,
      oy: zoom.offsetY,
    };

    // 长按（`ComicZoomGesture.kt` L463-476 的两条互斥分支）
    //
    // ```kotlin
    // var longPressJob: Job? = ... scope.launch {
    //     delay(longPressTimeout)                       // L417 = 380L
    //     if (!moved && !transformMode && pointers == 1) {
    //         if (latestConfig.longPressZoom) {         // ← 放大优先
    //             holdZoomFired = true; holdZoomConsuming = true; state.holdZoomActive = true
    //             … animateHoldZoomIn / holdPanBy …     // 1.6.12 / 92b7f922
    //         } else if (latestConfig.gestureLongPressPanel) {   // ← 放大关掉才轮到「呼出控制层」
    //             panelLongPressed = true; holdZoomConsuming = true
    //             latestCallbacks.onLongPress(down.position)
    //         }
    //     }
    // }
    // ```
    //
    // 旧移植把两件事写在同一个定时器里，于是：
    //   · 默认配置（`longPressZoom = true`、`gestureLongPressPanel = false`）下，
    //     长按会**同时**进入 QuickZoom 与呼出控制栏 —— Android 只放大，不动控制栏；
    //   · 关掉长按放大、打开「长按呼出控制层」时，长按反而什么都不做。
    // 现在按 Kotlin 的优先级重排：放大优先，两者都关则不装定时器。
    const downX = event.clientX;
    const downY = event.clientY;
    if (config.longPressZoom) {
      longPressTimerRef.current = window.setTimeout(() => {
        const origin = panOriginRef.current;
        // 与 Kotlin 相同的门：未移动、单指、未进双指变换
        if (movedRef.current || pointersRef.current.size !== 1) return;
        if (origin !== null) {
          // 长按点相对缩放内容的坐标（容器局部坐标 = client - host 原点）
          const rect = hostRef.current?.getBoundingClientRect();
          animateHoldZoomIn(
            comicHoldZoomTargetScale(mediumScale(contentSize, container)),
            { x: downX - (rect?.left ?? 0), y: downY - (rect?.top ?? 0) },
          );
        }
      }, LONG_PRESS_MS);
    } else if (config.gestureLongPressPanel) {
      longPressTimerRef.current = window.setTimeout(() => {
        callbacks.onLongPress();
      }, LONG_PRESS_MS);
    }
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (!pointersRef.current.has(event.pointerId)) return;
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const edge = edgeRef.current;
    if (edge !== null && !edge.active) {
      const dist = Math.hypot(event.clientX - edge.x, event.clientY - edge.y);
      if (dist > LONG_PRESS_SLOP_PX) {
        edge.active = true;
        movedRef.current = true;
      }
    }

    // 双指：缩放 + 合拢退出
    if (pointersRef.current.size >= 2) {
      const pts = [...pointersRef.current.values()];
      const a = pts[0];
      const b = pts[1];
      const start = pinchRef.current;
      if (a !== undefined && b !== undefined && start !== null) {
        const dist = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
        const rawScale = (dist / start.dist) * start.scale;
        // Kotlin: 从 1x 合拢 < 0.62 → 退出请求
        if (config.gesturePinchClose && start.scale > 0 && rawScale / start.scale < PINCH_CLOSE_RATIO) {
          callbacks.onPinchClose();
          return;
        }
        const scale = Math.min(ZOOM_MAX, Math.max(1, rawScale));
        const [ox, oy] = clampOffsets(scale, zoom.offsetX, zoom.offsetY);
        setZoom((prev) => ({ ...prev, scale, offsetX: ox, offsetY: oy }));
        onZoomChanged(scale > 1.02);
      }
      return;
    }

    // 长按放大会话（`holdZoomRef.holding`）同样在移动里消费：动画未走完时
    // 位移累计到 holdPan，走完后回落为普通平移（与 Kotlin `holdPanBy` 一致）。
    // 位移取「本次点 − 上次点」，不是相对按下点，避免累计值被重复叠加。
    const holdingSession = holdZoomRef.current;
    if (holdingSession !== null && holdingSession.holding) {
      const dx = event.clientX - holdingSession.lastX;
      const dy = event.clientY - holdingSession.lastY;
      holdingSession.lastX = event.clientX;
      holdingSession.lastY = event.clientY;
      holdZoomPanBy(dx, dy);
      return;
    }

    if (longPressTimerRef.current !== null) {
      const origin = panOriginRef.current;
      if (origin !== null && Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > LONG_PRESS_SLOP_PX) {
        window.clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }
    }

    const origin = panOriginRef.current;
    if (origin === null) return;
    const dx = event.clientX - origin.x;
    const dy = event.clientY - origin.y;

    // 未放大时单指拖动不消费 → 交给 Pager / 滚动容器翻页
    if (!isZoomed) return;

    const scaleNow = zoom.scale;
    const lx = Math.max(0, (contentSize.width * scaleNow - container.width) / 2);
    const ly = Math.max(0, (contentSize.height * scaleNow - container.height) / 2);
    const nextX = origin.ox + dx;
    const nextY = origin.oy + dy;

    // 触边继续拖 → 翻页（Kotlin onZoomedEdgeSwipe）
    if (lx > 0.5 && nextX >= lx && dx > 0) {
      callbacks.onZoomedEdgeSwipe?.(1);
      panOriginRef.current = { x: event.clientX, y: event.clientY, ox: zoom.offsetX, oy: zoom.offsetY };
      return;
    }
    if (lx > 0.5 && nextX <= -lx && dx < 0) {
      callbacks.onZoomedEdgeSwipe?.(-1);
      panOriginRef.current = { x: event.clientX, y: event.clientY, ox: zoom.offsetX, oy: zoom.offsetY };
      return;
    }

    const [ox, oy] = clampOffsets(scaleNow, nextX, nextY);
    setZoom((prev) => ({
      ...prev,
      offsetX: ox,
      offsetY: ly > 0.5 ? oy : origin.oy,
    }));
  };

  const finishGesture = (event: ReactPointerEvent<HTMLDivElement>): void => {
    pointersRef.current.delete(event.pointerId);
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    if (pointersRef.current.size > 0) return;

    // 原生滚动接管的 CANCEL、双指最后一指抬起都不能充当点击或侧滑退出。
    if (event.type === 'pointercancel' || pinchRef.current !== null) {
      pinchRef.current = null;
      edgeRef.current = null;
      panOriginRef.current = null;
      lastTapRef.current = null;
      if (holdZoomRef.current !== null) releaseHoldZoom();
      else setZoom((prev) => ({ ...prev, gestureActive: false }));
      return;
    }

    const edge = edgeRef.current;
    const hostRect = hostRef.current?.getBoundingClientRect();
    // Kotlin L1614-1618 comicEdgeSwipe：侧边滑动快速关闭
    // + `ComicZoomGesture.kt` L763 `if (!latestZones.zoneAt(...).allowsNativeSwipe()) return`
    if (
      config.gestureEdgeSwipe &&
      edge !== null &&
      edge.active &&
      !isZoomed &&
      holdZoomRef.current === null &&
      event.clientX - edge.x > 96 &&
      comicZoneAllowsEngineSwipe(
        zones,
        edge.x - (hostRect?.left ?? 0),
        edge.y - (hostRect?.top ?? 0),
        {
          width: hostRect?.width ?? container.width,
          height: hostRect?.height ?? container.height,
        },
      )
    ) {
      callbacks.onEdgeBack();
      edgeRef.current = null;
      setZoom((prev) => ({ ...prev, gestureActive: false }));
      return;
    }
    edgeRef.current = null;

    const prev = lastTapRef.current;
    const isDoubleTap =
      prev !== null &&
      event.timeStamp - prev.t < DOUBLE_TAP_TOLERANCE_MS &&
      Math.hypot(event.clientX - prev.x, event.clientY - prev.y) < DOUBLE_TAP_DIST_PX;
    lastTapRef.current = { t: event.timeStamp, x: event.clientX, y: event.clientY };

    // 长按放大松手还原（`animateReset`：从当前倍率 220ms 渐回 1x）
    if (holdZoomRef.current !== null) {
      releaseHoldZoom();
      return;
    }

    if (isDoubleTap && config.doubleTapZoom) {
      releaseZoom(nextStepScale(stepScales(contentSize, container, intrinsicSize), zoom.scale));
      return;
    }

    if (!movedRef.current) {
      // 单击 → 点按区（Kotlin L464-483 的动作分发在父层）
      const rect = hostRef.current?.getBoundingClientRect();
      physicalCallbacks.onTapZone(
        {
          width: event.clientX - (rect?.left ?? 0),
          height: event.clientY - (rect?.top ?? 0),
        },
        container,
      );
    }
    setZoom((prev) => ({ ...prev, gestureActive: false }));
  };

  /* ── 渲染 ── */
  // Kotlin L1494/L1737: 位图 → 内禀尺寸；Kotlin L1610: 磁吸淡入 alpha
  const enhanceHintA =
    stateA.kind === 'LOADING'
      ? enhanceStatusHint(config, Math.max(rawA?.width ?? 0, rawA?.height ?? 0) || 2400, mobileReady, fullReady)
      : null;
  const enhanceHintB =
    stateB.kind === 'LOADING'
      ? enhanceStatusHint(config, Math.max(rawB?.width ?? 0, rawB?.height ?? 0) || 2400, mobileReady, fullReady)
      : null;

  // 主色喂入门控（第 25 条）：仅当前页可喂 —— effect 键含 isCurrentPage
  useEffect(() => {
    if (isCurrentPage && stateA.kind === 'READY') onBitmapShown(stateA.bitmap);
  }, [isCurrentPage, stateA, onBitmapShown]);

  // ZoomableImageLayer 以容器中心缩放；将画框中心移回真实纸面位置，
  // 并使单槽封面的位移围绕双页书脊变化，而非绕图片中心漂移。
  const shift = (frameCenter: number, origin: number, viewport: number): number =>
    origin - viewport / 2 + (frameCenter - origin) * zoom.scale;
  const frame = staticLayout?.frame;
  const bounds = staticLayout?.bounds;
  const shiftX = frame && bounds
    ? shift((frame.left + frame.right) / 2, (bounds.left + bounds.right) / 2, container.width)
    : isDouble ? config.doubleShiftXDp : 0;
  const shiftY = frame && bounds
    ? shift((frame.top + frame.bottom) / 2, (bounds.top + bounds.bottom) / 2, container.height)
    : isDouble ? config.doubleShiftYDp : 0;

  const align =
    config.doubleAlign === 'TOP' ? 'flex-start' : config.doubleAlign === 'BOTTOM' ? 'flex-end' : 'center';

  return (
    <div
      ref={hostRef}
      className="comic-spread-cell"
      style={props.fadeTranslation ? {
        transform: `translate(${String(props.fadeTranslation[0])}%, ${String(props.fadeTranslation[1])}%)`,
      } : undefined}
      data-spread-index={spread.index}
      data-spread-current={isCurrentPage ? '1' : '0'}
      role="presentation"
    >
      <div
        className="comic-spread-cell-zoom"
        style={{ touchAction: isZoomed ? 'none' : 'auto' }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finishGesture}
        onPointerCancel={finishGesture}
        onContextMenu={(event) => event.preventDefault()}
      >
        <ZoomableImageLayer
          scale={zoom.scale}
          offsetX={zoom.offsetX}
          offsetY={zoom.offsetY}
          contentWidth={frame?.width() ?? contentSize.width}
          contentHeight={frame?.height() ?? contentSize.height}
          stretch={!staticLayout && config.fit === 'STRETCH'}
          shiftX={shiftX}
          shiftY={shiftY}
        >
          {staticLayout ? (
            <ComicCurlStaticLayer
              frame={staticLayout.frame}
              placements={staticLayout.placements}
              spread={spread}
              bitmaps={bitmaps}
              error={(stateA.kind === 'READY' ? stateA.error : null) ??
                (stateB.kind === 'READY' ? stateB.error : null)}
              onRetry={() => setRetry((prev) => prev + 1)}
            />
          ) : isDouble ? (
            // Kotlin L1880-2006 DoubleSpreadContent
            <div
              className="comic-double-row"
              style={{
                gap: `${String(gapPx)}px`,
                alignItems: align,
              }}
            >
              {(rtl ? [...spread.slots].reverse() : [...spread.slots]).map((slot) => {
                const idx = spread.slots.indexOf(slot);
                const state = idx === 0 ? stateA : stateB;
                const size = idx === 0 ? fittedA : fittedB;
                const hint = idx === 0 ? enhanceHintA : enhanceHintB;
                return (
                  <DoubleSlot
                    key={`${String(slot.ref.id)}|${String(slot.half)}`}
                    slot={slot}
                    state={state}
                    size={size}
                    halfWidth={Math.max(0, (container.width - gapPx) / 2)}
                    enhanceHint={hint}
                    transfer={transferFor(slot.ref)}
                    onRetry={() => setRetry((prev) => prev + 1)}
                  />
                );
              })}
              <ComicRefinementFeedback
                refining={
                  (stateA.kind === 'READY' && stateA.refining) ||
                  (stateB.kind === 'READY' && stateB.refining)
                }
                error={
                  stateA.kind === 'READY'
                    ? stateA.error
                    : stateB.kind === 'READY'
                      ? stateB.error
                      : null
                }
                onRetry={() => setRetry((prev) => prev + 1)}
              />
            </div>
          ) : (
            // Kotlin L1717-1877 SinglePageContent
            <div className="comic-single-page">
              <div className="comic-single-page-frame">
                {stateA.kind === 'READY' ? (
                  <img
                    className="comic-img comic-img--fillbounds"
                    src={stateA.bitmap.src}
                    alt={`第 ${String((slotA?.rawIndex ?? 0) + 1)} 页`}
                    draggable={false}
                    onError={() => setRetry((prev) => prev + 1)}
                  />
                ) : (
                  <PagePlaceholder
                    state={stateA}
                    onRetry={() => setRetry((prev) => prev + 1)}
                    enhanceHint={enhanceHintA}
                    ref_={slotA?.ref ?? null}
                    transfer={slotA === null ? null : transferFor(slotA.ref)}
                  />
                )}
                <ComicRefinementFeedback
                  refining={stateA.kind === 'READY' && stateA.refining}
                  error={stateA.kind === 'READY' ? stateA.error : null}
                  onRetry={() => setRetry((prev) => prev + 1)}
                />
              </div>
            </div>
          )}
        </ZoomableImageLayer>
      </div>
    </div>
  );
}

function cacheKeyOf(
  slot: ComicSlot,
  config: ComicReaderConfig,
  bookState: ComicBookState,
): string {
  return comicCacheKey(
    slot.ref,
    slot.half,
    imagePipelineFingerprint(config),
    effectiveRotation(config.bookRotation, pageRotationOf(bookState, slot.ref.id)),
    slot.slice,
  );
}

/**
 * 加载占位里的增强状态文案（Kotlin L2117 `enhanceHintFor` 的调用点）。
 *
 * 与 `enhanceHintFor` 的唯一差别：原生快照判定为跑不起来的 MangaJaNai 档不再给出
 * 「AI 增强处理中 · 约 0s」这种假进度（`enhanceEstimateSec` 对它们返回 0），
 * 而是直接说明「增强不可用 · 已保留原图」。其余档位逐字走原函数。
 *
 * 两档的可用性都由调用方从原生快照读出（`useSyncExternalStore`）：
 * 完整档 `full.onnx` 通过 pin 校验、手机档原生回报会话就绪时，照常走
 * `enhanceHintFor` 的真实估算。
 */
function enhanceStatusHint(
  config: ComicReaderConfig,
  longEdge: number,
  mobileAvailable: boolean,
  fullAvailable: boolean,
): string | null {
  if (isEnhanceModeUnsupported(config.enhanceMode, mobileAvailable, fullAvailable)) {
    return tr('增强不可用 · 已保留原图');
  }
  return enhanceHintFor(config, longEdge);
}

/** 原生手机档增强就绪状态（订阅原生桥；未探测到即 `false`）。 */
function useMangaJaNaiMobileReady(): boolean {
  return useSyncExternalStore(
    subscribeMangaJaNaiMobileAvailability,
    mangaJaNaiMobileAvailable,
    () => false,
  );
}

/** 原生完整档增强就绪状态（只读 pin 校验；未安装 / 未探测到即 `false`）。 */
function useMangaJaNaiFullReady(): boolean {
  return useSyncExternalStore(
    subscribeMangaJaNaiFullAvailability,
    mangaJaNaiFullAvailable,
    () => false,
  );
}

interface DoubleSlotProps {
  readonly slot: ComicSlot;
  readonly state: PageBitmapState;
  readonly size: ComicSize;
  readonly halfWidth: number;
  readonly enhanceHint: string | null;
  readonly transfer: ComicTransferLike | null;
  readonly onRetry: () => void;
}

function DoubleSlot({
  slot,
  state,
  size,
  halfWidth,
  enhanceHint,
  transfer,
  onRetry,
}: DoubleSlotProps): ReactNode {
  if (state.kind === 'READY' && (size.width !== 0 || size.height !== 0)) {
    // Kotlin L1966-1973
    return (
      <img
        className="comic-img comic-img--fillbounds"
        src={state.bitmap.src}
        alt={`第 ${String(slot.rawIndex + 1)} 页`}
        style={{ width: `${String(size.width)}px`, height: `${String(size.height)}px` }}
        draggable={false}
        onError={onRetry}
      />
    );
  }
  if (state.kind === 'FAILED') {
    // Kotlin L1974-1984
    return (
      <div
        className="comic-double-fail"
        style={{ width: `${String(halfWidth)}px`, height: `${String(DOUBLE_SLOT_HEIGHT_PX)}px` }}
      >
        <button type="button" className="comic-text-button" onClick={onRetry}>
          {tr('加载失败·重试')}
        </button>
      </div>
    );
  }
  // Kotlin L1985-1999
  return (
    <div
      className="comic-double-loading"
      style={{ width: `${String(halfWidth)}px`, height: `${String(DOUBLE_SLOT_HEIGHT_PX)}px` }}
    >
      <ComicLoadingFeedback ref_={slot.ref} transfer={transfer} onRetry={onRetry} />
      {enhanceHint !== null ? <p className="comic-hint">{enhanceHint}</p> : null}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
 * ComicVerticalItem (Kotlin L1479-1546)
 * ═══════════════════════════════════════════════════════════════════════ */

interface VerticalItemProps {
  readonly spread: ComicSpread;
  readonly config: ComicReaderConfig;
  readonly loader: ComicPageLoaderPort;
  readonly bookState: ComicBookState;
  readonly sizes: Readonly<Record<string, ComicSizeInfo>>;
  readonly isCurrentPage: boolean;
  readonly onBitmapShown: (bitmap: ComicBitmap) => void;
  readonly transferFor: (ref: ComicPageRef) => ComicTransferLike | null;
}

function ComicVerticalItem(props: VerticalItemProps): ReactNode {
  const { spread, config, loader, bookState, sizes, isCurrentPage, onBitmapShown, transferFor } = props;
  /** 手机档增强的真实就绪状态（原生桥未就绪 ⇒ 加载占位说「不可用」）。 */
  const mobileReady = useMangaJaNaiMobileReady();
  /** 完整档增强的真实就绪状态（`full.onnx` 未通过 pin 校验 ⇒ 同样说「不可用」）。 */
  const fullReady = useMangaJaNaiFullReady();
  const slot = spread.slots[0] ?? null;
  const [retry, setRetry] = useState(0);
  const state = useComicPageBitmap({
    loader,
    slot,
    config,
    bookState,
    retry,
    visible: isCurrentPage,
    sizes,
  });

  // Kotlin L1497-1502: effect 键含 isCurrentPage —— 晋升为最可见项时补喂主色
  useEffect(() => {
    if (state.kind === 'READY' && isCurrentPage) onBitmapShown(state.bitmap);
  }, [state, isCurrentPage, onBitmapShown]);

  const raw = slot === null ? undefined : sizes[slot.ref.id];
  const enhanceHint =
    state.kind === 'LOADING'
      ? enhanceStatusHint(config, Math.max(raw?.width ?? 0, raw?.height ?? 0) || 2400, mobileReady, fullReady)
      : null;

  return (
    <div
      className={`comic-vertical-item${config.mode === 'WEBTOON' ? ' is-webtoon' : ''}`}
      data-spread-index={spread.index}
      data-spread-current={isCurrentPage ? '1' : '0'}
    >
      {state.kind === 'LOADING' ? (
        // Kotlin L1511-1522
        <div className="comic-vertical-loading" style={{ height: `${String(VERTICAL_LOADING_HEIGHT_PX)}px` }}>
          <ComicLoadingFeedback
            ref_={slot?.ref ?? null}
            transfer={slot === null ? null : transferFor(slot.ref)}
            onRetry={() => setRetry((prev) => prev + 1)}
          />
          {enhanceHint !== null ? <p className="comic-hint">{enhanceHint}</p> : null}
        </div>
      ) : state.kind === 'FAILED' ? (
        // Kotlin L1523-1530
        <div
          className="comic-vertical-failed"
          style={{ height: `${String(VERTICAL_FAILED_HEIGHT_PX)}px` }}
        >
          <p className="comic-failed-text">{tr('图片加载失败')}</p>
          <button type="button" className="comic-text-button" onClick={() => setRetry((prev) => prev + 1)}>
            {tr('点击重试')}
          </button>
        </div>
      ) : (
        // Kotlin L1531-1543
        <div className="comic-vertical-ready">
          <img
            className="comic-img comic-img--fillwidth"
            src={state.bitmap.src}
            alt={`第 ${String(spreadFirstRawIndex(spread) + 1)} 页`}
            draggable={false}
            onError={() => setRetry((prev) => prev + 1)}
          />
          <ComicRefinementFeedback
            refining={state.refining}
            error={state.error}
            onRetry={() => setRetry((prev) => prev + 1)}
          />
        </div>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
 * 垂直滚动指标 — 直接构造 ComicScrollMetrics.kt 的移植类（comicScrollMetrics.tsx）
 * `starts` / `scrollRange` / `fraction` / `target(fraction)` 全部由 core 计算，
 * 页面只负责把 listState 的三个量（首可见项 / 项内偏移 / 双向可滚）喂进去。
 * ═══════════════════════════════════════════════════════════════════════ */

function buildVerticalScrollMetrics(
  itemSizes: readonly number[],
  itemSpacing: number,
  viewportSize: number,
  firstVisibleItemIndex: number,
  firstVisibleItemScrollOffset: number,
  canScrollBackward: boolean,
  canScrollForward: boolean,
): ComicScrollMetricsLike {
  return new ComicScrollMetrics(
    itemSizes,
    itemSpacing,
    viewportSize,
    firstVisibleItemIndex,
    firstVisibleItemScrollOffset,
    canScrollBackward,
    canScrollForward,
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
 * ComicVerticalList (Kotlin L1290-1474)
 * ═══════════════════════════════════════════════════════════════════════ */

interface VerticalListProps {
  readonly layout: ComicLayout;
  readonly config: ComicReaderConfig;
  readonly loader: ComicPageLoaderPort;
  readonly bookState: ComicBookState;
  readonly sizes: Readonly<Record<string, ComicSizeInfo>>;
  readonly currentSpread: number;
  readonly onSpreadChanged: (spread: number) => void;
  readonly callbacks: ComicGestureCallbacks;
  readonly onAreaSizeChanged: (size: ComicSize) => void;
  readonly onBitmapShown: (bitmap: ComicBitmap) => void;
  /**
   * Kotlin L1550 / L1572-1581 `initialScrollOffset`：条漫续读的**像素级**位置。
   * `> 0` 时启动后先滚到 `currentSpread` 项内的该偏移，再开始上报（`restoring`）。
   */
  readonly initialScrollOffset: number;
  /**
   * Kotlin L1551 / L1583-1599 `onScrollPosition(raw, offset, flush)`：
   * 200ms 防抖上报「首可见项的首原始页号 + 项内像素偏移」；
   * `flush = true` 表示立即落盘（ON_STOP / onDispose）。
   */
  readonly onScrollPosition: (raw: number, offset: number, flush: boolean) => void;
  readonly autoScrollActive: boolean;
  readonly autoScrollSpeedDp: number;
  readonly onReachEnd: () => void;
  readonly onScrollMetrics: (metrics: ComicScrollMetricsLike) => void;
  readonly scrollJump: { readonly seq: number; readonly fraction: number } | null;
  readonly onPreviousChapter: () => void;
  readonly onNextChapter: () => void;
  readonly transferFor: (ref: ComicPageRef) => ComicTransferLike | null;
  /** ComicReaderCore.kt L1740 `zones = config.touchZones` —— 跨章外翻要先过分区闸门。 */
  readonly zones: TouchZoneConfig;
}

function ComicVerticalList(props: VerticalListProps): ReactNode {
  const translation = useContext(ReaderTranslationContext);
  const {
    layout,
    config,
    loader,
    bookState,
    sizes,
    currentSpread,
    onSpreadChanged,
    callbacks,
    onAreaSizeChanged,
    onBitmapShown,
    initialScrollOffset,
    onScrollPosition,
    autoScrollActive,
    autoScrollSpeedDp,
    onReachEnd,
    onScrollMetrics,
    scrollJump,
    onPreviousChapter,
    onNextChapter,
    transferFor,
    zones,
  } = props;

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const itemNodes = useRef(new Map<number, HTMLElement>());
  const metricsRef = useRef<ComicScrollMetricsLike | null>(null);
  const spreadCount = comicLayoutSpreadCount(layout);

  // 条漫 vs 无缝滚动独立策略（Kotlin ComicScrollStrategy.forConfig）
  const strategy = useMemo(() => comicScrollStrategyForConfig(config), [config]);

  const container = useElementSize(scrollRef);
  useEffect(() => {
    onAreaSizeChanged(container);
  }, [container, onAreaSizeChanged]);

  const measure = useCallback((): ComicScrollMetricsLike => {
    const el = scrollRef.current;
    const heights: number[] = [];
    for (let i = 0; i < spreadCount; i += 1) {
      const node = itemNodes.current.get(i);
      heights.push(node === undefined ? 1 : Math.max(1, node.offsetHeight));
    }
    const scrollTop = el?.scrollTop ?? 0;
    const viewport = el?.clientHeight ?? 0;
    let firstIndex = 0;
    let firstOffset = 0;
    for (let i = 0; i < heights.length; i += 1) {
      const start = nodeTop(itemNodes.current.get(i), i);
      const size = heights[i] ?? 1;
      if (start + size > scrollTop) {
        firstIndex = i;
        firstOffset = scrollTop - start;
        break;
      }
    }
    return buildVerticalScrollMetrics(
      heights,
      strategy.spacingDp,
      viewport,
      firstIndex,
      firstOffset,
      scrollTop > 0.5,
      (el?.scrollHeight ?? 0) - scrollTop - viewport > 0.5,
    );
  }, [spreadCount, strategy.spacingDp]);

  /* ── 条漫续读的像素级恢复（Kotlin L1572-1581）────────────────────────────
   *
   * ```kotlin
   * var restoring by remember { mutableStateOf(initialScrollOffset > 0) }
   * LaunchedEffect(listState) {
   *     if (restoring) {
   *         snapshotFlow { readyPages[currentSpread] == true }.first { it }   // 等本页位图就绪
   *         withFrameNanos { }
   *         listState.scrollToItem(currentSpread, initialScrollOffset)
   *         restoring = false
   *     }
   * }
   * ```
   *
   * Web 侧没有「位图就绪」的 snapshotFlow，占位块高度（360px）与真实页高不同，
   * 一次 `scrollTop` 赋值会落在错误的绝对位置。做法：连续几帧重新对齐目标偏移，
   * 直到 `scrollTop` 稳定（或达到上限）为止 —— 页图解码完成、占位换真实高度的那一帧
   * 会被自动追上。上限 8 帧 ≈ 133ms，与 Kotlin「等一帧再滚一次」同量级。
   */
  const restoringRef = useRef(initialScrollOffset > 0);
  useEffect(() => {
    if (!restoringRef.current) return;
    const el = scrollRef.current;
    if (el === null) return;
    let raf = 0;
    let attempts = 0;
    const settle = (): void => {
      const host = scrollRef.current;
      const node = itemNodes.current.get(currentSpread);
      if (host === null || node === undefined) {
        attempts += 1;
        if (attempts < 8) raf = window.requestAnimationFrame(settle);
        return;
      }
      const target = nodeTop(node, currentSpread) + initialScrollOffset;
      if (Math.abs(host.scrollTop - target) > 0.5 && attempts < 8) {
        host.scrollTop = target;
        attempts += 1;
        raf = window.requestAnimationFrame(settle);
        return;
      }
      restoringRef.current = false;
    };
    raf = window.requestAnimationFrame(settle);
    return () => window.cancelAnimationFrame(raf);
  }, [currentSpread, initialScrollOffset, layout]);

  /*
   * 位置上报（Kotlin L1583-1599）：
   *
   * ```kotlin
   * snapshotFlow { firstVisibleItemIndex to firstVisibleItemScrollOffset }
   *     .distinctUntilChanged().debounce(200).filterNotNull()
   *     .collect { (index, offset) -> latestPosition(it.firstRawIndex, offset, false) }
   * // + ON_STOP / onDispose → latestPosition(firstRawIndex, offset, true)
   * ```
   *
   * `debounce(200)` → 滚动停下 200ms 才写一次；`flush = true` → 立刻写。
   */
  const positionTimerRef = useRef<number | null>(null);
  const latestPositionRef = useRef(onScrollPosition);
  useEffect(() => {
    latestPositionRef.current = onScrollPosition;
  }, [onScrollPosition]);
  /** `ComicScrollMetrics` 不对外暴露 firstVisible*（契约只给 fraction/方向标志），
   *  这里按同一套 `nodeTop` 规则直接量首可见项与它的项内偏移。 */
  const readFirstVisible = useCallback((): { index: number; offset: number } => {
    const el = scrollRef.current;
    const scrollTop = el?.scrollTop ?? 0;
    for (let i = 0; i < spreadCount; i += 1) {
      const node = itemNodes.current.get(i);
      const start = nodeTop(node, i);
      const size = Math.max(1, node?.offsetHeight ?? 1);
      if (start + size > scrollTop) return { index: i, offset: Math.max(0, scrollTop - start) };
    }
    return { index: Math.max(0, spreadCount - 1), offset: 0 };
  }, [spreadCount]);
  const reportPosition = useCallback(
    (flush: boolean): void => {
      // 恢复过程中上报会把「还没对齐的中间位置」写进续读记录（Kotlin 的 `restoring` 过滤）
      if (restoringRef.current) return;
      const { index, offset } = readFirstVisible();
      const spread = layout.spreads[clampIndex(index, spreadCount)];
      if (spread === undefined) return;
      const raw = spreadFirstRawIndex(spread);
      const rounded = Math.round(offset);
      if (flush) {
        if (positionTimerRef.current !== null) {
          window.clearTimeout(positionTimerRef.current);
          positionTimerRef.current = null;
        }
        latestPositionRef.current(raw, rounded, true);
        return;
      }
      if (positionTimerRef.current !== null) window.clearTimeout(positionTimerRef.current);
      positionTimerRef.current = window.setTimeout(() => {
        positionTimerRef.current = null;
        latestPositionRef.current(raw, rounded, false);
      }, POSITION_REPORT_DEBOUNCE_MS);
    },
    [layout, readFirstVisible, spreadCount],
  );
  // ON_STOP / onDispose → flush（Kotlin L1589-1599）
  useEffect(() => {
    let unsubscribe: (() => void) | null = null;
    void (async () => {
      try {
        const { getPlatform } = await import('@platform/index');
        const lifecycle = (
          getPlatform() as {
            appLifecycle?: { subscribe(listener: (foreground: boolean) => void): () => void };
          }
        ).appLifecycle;
        if (lifecycle !== undefined) {
          unsubscribe = lifecycle.subscribe((foreground) => {
            if (!foreground) reportPosition(true);
          });
        }
      } catch {
        // 端口不可用：只剩卸载 flush
      }
    })();
    return () => {
      unsubscribe?.();
      if (positionTimerRef.current !== null) {
        window.clearTimeout(positionTimerRef.current);
        positionTimerRef.current = null;
      }
      reportPosition(true);
    };
  }, [reportPosition]);

  // 每次项内像素偏移变化都上报（Kotlin L1411-1428）
  const handleScroll = useCallback(() => {
    const metrics = measure();
    metricsRef.current = metrics;
    onScrollMetrics(metrics);
    reportPosition(false);

    // 当前项 = 屏幕上可见面积最大的项（非首可见项）（Kotlin L1325-1338）
    const el = scrollRef.current;
    if (el === null) return;
    let bestIndex = 0;
    let bestArea = -1;
    for (const [index, node] of itemNodes.current) {
      const top = Math.max(0, node.offsetTop - el.scrollTop);
      const bottom = Math.min(el.clientHeight, node.offsetTop + node.offsetHeight - el.scrollTop);
      const area = Math.max(0, bottom - top);
      if (area > bestArea) {
        bestArea = area;
        bestIndex = index;
      }
    }
    onSpreadChanged(clampIndex(bestIndex, spreadCount));
  }, [measure, onScrollMetrics, onSpreadChanged, reportPosition, spreadCount]);

  // 外部跳转同步（Kotlin L1339-1347）：仅当目标项完全不在视口内才滚动定位
  useEffect(() => {
    const el = scrollRef.current;
    if (el === null) return;
    const node = itemNodes.current.get(currentSpread);
    if (node === undefined) return;
    const visible = node.offsetTop < el.clientHeight && node.offsetTop + node.offsetHeight > el.scrollTop;
    if (visible) return;
    // `el.scrollTo` 不是所有宿主都有（jsdom 未实现；WKWebView 有）。
    // 退化用 `scrollTop` 赋值 —— 对「无动画的瞬时定位」完全等价，且是更古老的
    // 通用属性。这里**不抛错**：滚动定位是尽力而为的辅助行为，缺失只影响
    // 「跳转后目标不在视口内」的视觉定位，不影响任何数据正确性；
    // 与 Kotlin `listState.scrollToItem`（Compose 状态 API，必可用）的差异仅此一处。
    if (typeof el.scrollTo === 'function') {
      scrollElementTo(el, { top: node.offsetTop, behavior: 'auto' });
    } else {
      el.scrollTop = node.offsetTop;
    }
  }, [currentSpread, layout]);

  // 滑条落点定位（Kotlin L1429-1433）
  const jumpSeq = scrollJump?.seq ?? -1;
  const jumpFraction = scrollJump?.fraction ?? 0;
  useEffect(() => {
    if (jumpSeq < 0) return;
    const metrics = metricsRef.current ?? measure();
    const target = metrics.target(jumpFraction);
    const el = scrollRef.current;
    const node = itemNodes.current.get(target.index);
    if (el === null || node === undefined) return;
    scrollElementTo(el, { top: node.offsetTop + target.offset, behavior: 'auto' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jumpSeq]);

  // 前瞻预载（Kotlin L1352-1376）
  useEffect(() => {
    const entries: ComicPageLoaderWindowEntry[] = [];
    const fingerprint = imagePipelineFingerprint(config);
    verticalPreloadIndices(currentSpread, strategy.prefetchWindow, spreadCount).forEach((si) => {
      const spread = layout.spreads[si];
      if (spread === undefined) return;
      spread.slots.forEach((slot) => {
        const rotationDeg = effectiveRotation(
          config.bookRotation,
          pageRotationOf(bookState, slot.ref.id),
        );
        entries.push({
          ref: slot.ref,
          visible: si === currentSpread,
          cacheKey: comicCacheKey(slot.ref, slot.half, fingerprint, rotationDeg, slot.slice),
          geometry: {
            half: slot.half,
            ...(slot.slice === undefined ? {} : { slice: slot.slice }),
            splitPosition: effectiveSplitPosition(config, sizes[slot.ref.id]?.gutterPos ?? null),
            rotationDeg,
            cropMode: config.cropMode,
            manualCrop: config.manualCrop,
          },
        });
      });
    });
    // Kotlin L1374-1375: 整窗一次提交
    const tone = toneOf(config);
    loader.preloadWindow(entries, tone);
    translation?.schedule(entries, config, tone);
  }, [currentSpread, strategy, layout, config, spreadCount, loader, bookState, sizes, translation]);

  // 连续自动滚动（Kotlin L1379-1403）：rAF + 挂钟自算 dt
  useEffect(() => {
    if (!autoScrollActive) return;
    const el = scrollRef.current;
    if (el === null) return;
    let raf = 0;
    let last = 0;
    let stallFrames = 0;
    let lastReachEndAt = 0;
    const step = (now: number): void => {
      if (last !== 0) {
        const dt = (now - last) / 1_000_000_000;
        const before = el.scrollTop;
        el.scrollTop = before + autoScrollSpeedDp * dt;
        const scrolled = el.scrollTop - before;
        const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight <= AUTO_SCROLL_STALL_PX;
        if (scrolled < AUTO_SCROLL_STALL_PX && atEnd) {
          stallFrames += 1;
          // 换章节流：3 秒内不重复触发
          if (stallFrames > REACH_END_STALL_FRAMES && now - lastReachEndAt > REACH_END_COOLDOWN_MS) {
            onReachEnd();
            lastReachEndAt = now;
            stallFrames = 0;
          }
        } else {
          stallFrames = 0;
        }
      }
      last = now;
      raf = window.requestAnimationFrame(step);
    };
    raf = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(raf);
  }, [autoScrollActive, autoScrollSpeedDp, onReachEnd]);

  /* ── 章节边缘手势（Kotlin L1443-1451 + ComicChapterEdgeGesture.kt） ──
     Kotlin 在 LazyColumn 外层挂 `Modifier.comicChapterEdgeSwipe`；Web 侧复用同一
     移植 hook（Pointer Events + core 的轴判定/阻尼/回调），不再在页面里手写判定。 */
  const verticalHostRef = useRef<HTMLElement | null>(null);
  const bindVerticalHost = useCallback((node: HTMLDivElement | null): void => {
    verticalHostRef.current = node;
  }, []);
  const chapterEdge = useComicChapterEdgeSwipe({
    enabled: config.gestureSwipe,
    direction: 'TTB',
    elementRef: verticalHostRef,
    atStart: () => {
      const el = scrollRef.current;
      return el === null || el.scrollTop <= 0.5;
    },
    atEnd: () => {
      const el = scrollRef.current;
      return el === null || el.scrollHeight - el.scrollTop - el.clientHeight <= 0.5;
    },
    bounce: false,
    // ComicChapterEdgeGesture.kt L38 / ComicReaderCore.kt L1740 —— 分区可以拦下跨章外翻
    zones,
    onPrevious: onPreviousChapter,
    onNext: onNextChapter,
  });

  // 点按区（垂直模式下用整列容器尺寸；Kotlin L1458 onSizeChanged 的 Web 等价）
  const tapPosRef = useRef<{ x: number; y: number } | null>(null);
  const onTapDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    tapPosRef.current = { x: event.clientX, y: event.clientY };
  };
  const onTapUp = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const down = tapPosRef.current;
    tapPosRef.current = null;
    if (down === null) return;
    const rect = scrollRef.current?.getBoundingClientRect();
    // 可选链在 ref 为 null 时得到 undefined（不是 null），守卫必须比 undefined。
    if (rect === undefined) return;
    callbacks.onTapZone(
      { width: event.clientX - rect.left, height: event.clientY - rect.top },
      { width: rect.width, height: rect.height },
    );
  };

  return (
    <div
      ref={bindVerticalHost}
      className="comic-vertical-host"
      onPointerDown={(event) => {
        chapterEdgePointerDown(chapterEdge, event);
        onTapDown(event);
      }}      onClick={onTapUp}
      role="presentation"
    >
      <div
        ref={scrollRef}
        className="comic-vertical-scroll"
        style={{
          gap: `${String(strategy.spacingDp)}px`,
          scrollSnapType: strategy.snapToPage ? 'y proximity' : 'none',
        }}
        onScroll={handleScroll}
        onPointerDown={onTapDown}
      >
        {layout.spreads.map((spread) => (
          <div
            key={`spread_${String(spread.index)}_${String(spreadFirstRawIndex(spread))}`}
            className="comic-vertical-slot"
            style={{ scrollSnapAlign: strategy.snapToPage ? 'start' : 'none' }}
            ref={(node) => {
              if (node === null) itemNodes.current.delete(spread.index);
              else itemNodes.current.set(spread.index, node);
            }}
          >
            <ComicVerticalItem
              spread={spread}
              config={config}
              loader={loader}
              bookState={bookState}
              sizes={sizes}
              isCurrentPage={spread.index === currentSpread}
              onBitmapShown={onBitmapShown}
              transferFor={transferFor}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

function nodeTop(node: HTMLElement | undefined, index: number): number {
  if (node !== undefined) return node.offsetTop;
  return index * 1;
}

/**
 * E43：取第 spread 个页面的引用。
 *
 * `comicLayoutSpreadEntries` 在 core 侧不存在（只有 `comicLayoutSpreadCount`），
 * 这里按 `layout.slots` 的线性序号取 —— 与 Kotlin `ComicHarismCurlReader`
 * 把 spread 折算成 flat index 的做法一致。
 */

/** E43：把 URL 加载成可上传纹理的 `HTMLImageElement`。 */
async function loadImageElement(src: string): Promise<HTMLImageElement | null> {
  if (typeof document === 'undefined') return null;
  return new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/**
 * E43：探测当前环境是否支持 WebGL2。
 *
 * 用一个**一次性** canvas 试探（不加入 DOM、不保留上下文），
 * 避免在组件里反复创建/销毁上下文。jsdom 等无 WebGL 环境返回 `false`，
 * 调用方据此回落到 CSS 3D —— 与 Kotlin 的 GL 不可用降级一致。
 */
function supportsWebGL2(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const probe = document.createElement('canvas');
    return probe.getContext('webgl2') !== null;
  } catch {
    return false;
  }
}
/* ═══════════════════════════════════════════════════════════════════════════
 * ComicCurlSurface (E43)
 * ═══════════════════════════════════════════════════════════════════════════ */

/**
 * curl 档的 WebGL2 卷页画布。
 *
 * 与 Kotlin 的 `ComicHarismCurlReader`（`GLSurfaceView` + harism `CurlRenderer`）
 * 对应。Web 侧没有 `GLSurfaceView`，但 `WebCurlGl` 实现了同一套 `CurlGL`
 * 接口（圆柱卷曲 + 背面镜像 + 掠射角压暗），故这里只负责：
 *   ① 建 canvas 与 `WebCurlGl`；
 *   ② 把 `loader` 产出的位图喂给它；
 *   ③ 通过 `gestureRef` 收父级 pager 的指针**副本**（画布自身
 *      `pointer-events: none`，不抢原生滚动/缩放/点按）；
 *   ④ 用 `setCurlLifecycleObserver` 决定覆盖层何时显示：只在当前会话、
 *      当前 spread 槽位纹理全部写入、且会话内新提交了有纹理的帧之后。
 *      落定/取消/几何过期立即交回静态页 —— 这里**不**提交页码。
 *
 * **降级**：WebGL2 不可用时 `WebCurlGl` 显式抛错 —— 不静默回落 CSS 3D，
 * 否则用户会以为看到的是完整卷页（那正是 E43 登记的近似问题）。
 * 返回 `null` 由调用方继续用 CSS 3D 容器，与 Kotlin 的 GL 不可用降级一致。
 */
/**
 * 父级 pager 指针流 → GL 的最小端口。
 *
 * 画布是 `pointer-events: none`（手势归 pager 宿主），所以真实单指拖动由
 * `ComicPagedReader` 的 down/move/up/cancel 转发到这里；Surface 挂载时写入、
 * 卸载时清空。只负责 `onTouch`，不决定页码、不提交页。
 */
interface ComicCurlGesturePort {
  down(x: number, y: number, downTime: number, eventTime: number): void;
  move(x: number, y: number, downTime: number, eventTime: number): void;
  up(x: number, y: number, downTime: number, eventTime: number): void;
  cancel(eventTime: number): void;
}

function ComicCurlSurface(props: {
  readonly layout: ComicLayout;
  readonly loader: ComicPageLoaderPort;
  readonly currentSpread: number;
  readonly config: ComicReaderConfig;
  readonly bookState: ComicBookState;
  readonly sizes: Readonly<Record<string, ComicSizeInfo>>;
  readonly gestureRef: RefObject<ComicCurlGesturePort | null>;
}): ReactNode {
  const { layout, loader, currentSpread, config, bookState, sizes, gestureRef } = props;
  const translation = useContext(ReaderTranslationContext);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  /**
   * WebGL2 可用性（一次性探测）。
   *
   * 用 `useState` 而不是「ref + forceRender」—— 后者会同时踩两条 lint 规则
   * （effect 内 setState → 级联渲染；渲染期读 ref）。`useState` 的惰性初始化
   * 在**首次渲染**跑一次，探测失败后重渲染时读到 `false`，符合 React 的
   * 「渲染期可读 state」约定。
   */
  const [glSupported] = useState(() => supportsWebGL2());
  const spreadCount = comicLayoutSpreadCount(layout);
  const glRef = useRef<WebCurlGl | null>(null);
  /**
   * 覆盖层可见性**不**走 React state：`onFrame` 是 GL 绘制同步回调，每帧
   * setState 会把整页重渲染拖进热路径。这里直接写画布的 `data-curl-live`
   * 属性（CSS 见 comic.css）—— 一个紧凑的 DOM 事实，测试可直接观察。
   *
   * 默认不存在 = 静态页拥有像素。只有「当前会话 + 当前 spread 的槽位纹理
   * 全部写入 + 会话内新提交的有纹理帧」才置 '1'；`onCurlEnd` /
   * `onCurlAborted` / 几何失效时立刻删除。
   */
  const curlSessionRef = useRef(0);
  /** 会话开始时的帧纪元：只接受严格晚于它的帧。 */
  const sessionBeginEpochRef = useRef(0);
  /** 上一次已交接的 textured 帧纪元（去重同一帧的重复通知）。 */
  const lastHandoffEpochRef = useRef(-1);
  /**
   * 本挂载的几何闭包（视口同步 + 页面矩形推送）。挂载 effect 里写入，
   * 重排 / 换 spread / 改配置的 effect 通过它触发重算 —— 避免在第二个
   * effect 里重新拼一份 layout/config 闭包，两份几何必然漂移。
   */
  const geometryRef = useRef<{
    syncViewport(): void;
    applyGeometry(): void;
  } | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null || !glSupported) return;
    let gl: WebCurlGl;
    try {
      gl = new WebCurlGl({ canvas });
    } catch {
      // 探测通过但构造仍失败（如上下文被占用）：静默不渲染画布，
      // 由外层 CSS 3D 容器接管。首次探测已覆盖「完全不支持」的情况。
      return;
    }
    glRef.current = gl;
    // Kotlin `AndroidView(factory = …)` 的视图级配置：RTL 镜像、单/双页模式、
    // 步进与末页禁卷都由 **config.mode == DOUBLE** 决定，不能按当前 spread 的
    // 槽位数推断（单槽 spread 会把双页引擎临时降成单页）。封面/封底按
    // StPageFlip 硬页模型走刚体翻转。
    const setup = curlViewSetup(config.direction, config.mode === 'DOUBLE');
    gl.setRightToLeft(setup.rightToLeft);
    gl.setViewMode(setup.viewMode);
    gl.setSpreadStep(setup.spreadStep);
    gl.setAllowLastPageCurl(setup.allowLastPageCurl);
    gl.setRigidPageDecider(curlRigidPageDecider(spreadCount));
    gl.setCurrentIndex(currentSpread);
    // IDLE：静态页拥有页面像素（与 Android `setPageMeshesVisible(false)` 同义）。
    // 卷页首帧由 WebCurlGl 在确认位移时自己打开网格，交接观察者只负责决定
    // **覆盖层**什么时候可见。
    gl.setPageMeshesVisible?.(false);
    /*
     * ── 显式页面矩形（Kotlin `ComicHarismController.applyPageRects` L757–783）──
     *
     * 缺这段时 GL 的纸张 = 整块画布：信箱式页面（宽高比与视口不符）一进卷页就
     * 被拉成整屏。这里用纯函数 `curlPageRects`（Kotlin L1258 逐行移植）把当前
     * spread 的真实页面矩形算出来推进 GL —— 不实例化旧的 `ComicHarismController`。
     *
     * 三点坐标约定，缺一条都会错位：
     *   · 视口 / 页面矩形 / 触摸点全部用**设备像素**（canvas backing store 坐标，
     *     与 `gl.size()` 同域）；CSS px 只在读布局与指针时出现，进来立刻乘 DPR。
     *   · `density` = devicePixelRatio：配置里的 dp（gap / shift）要乘它才是设备 px。
     *   · 内禀尺寸优先用 loader 刚产出的**槽位成品**宽高（已拆半页、已旋转），
     *     没有成品时才用 loader 原始内禀 + `rawSlotDisplaySize` 做权威换算兜底。
     */
    const deviceDensity = (): number => {
      const ratio = typeof window === 'undefined' ? 1 : window.devicePixelRatio;
      return Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
    };
    let density = deviceDensity();
    /** cacheKey → 成品位图显示尺寸（拆半页 / 旋转之后，即真正上传的尺寸）。 */
    const intrinsicByKey = new Map<string, { readonly width: number; readonly height: number }>();
    let lastAppliedRects: [RectF, RectF] | null = null;
    /**
     * `lastAppliedRects` 所属的几何域：视口 + density + spread + 单/双页。
     * 只有同一域内的亚阈值变化才允许沿用已应用矩形；换视口 / 换页 / 换模式
     * 必须重推。无内禀时的「保持上一次」也只在同域内成立 —— 否则会把上一页
     * 或旧视口的纸张几何交给新页（stale-page handoff）。
     */
    let lastAppliedGeometryKey: string | null = null;
    /** 会话进行中算出的新几何先挂起，落定后再推（不在交接中途重画旧纹理）。 */
    let geometryPending = false;

    const intrinsicOf = (slot: ComicSlot): { width: number; height: number } | null => {
      const exact = intrinsicByKey.get(cacheKeyOf(slot, config, bookState));
      if (exact !== undefined) return exact;
      // 回退链（Kotlin L713–734）：loader 原始内禀 → 按槽位的拆页/旋转权威换算。
      const raw = sizes[slot.ref.id];
      if (raw === undefined || raw.width <= 0 || raw.height <= 0) return null;
      const display = rawSlotDisplaySize(
        { width: raw.width, height: raw.height, gutterPos: raw.gutterPos ?? null },
        slot.half,
        effectiveSplitPosition(config, raw.gutterPos ?? null),
        effectiveRotation(config.bookRotation, pageRotationOf(bookState, slot.ref.id)),
      );
      if (slot.slice === undefined || display === null || display.height <= 0) return display;
      const { start, end } = comicSliceBounds(slot.slice, display.height);
      return { width: display.width, height: end - start };
    };

    /** 视口 = 画布 CSS 尺寸 × DPR；画布 backing store 与 GL 坐标都以此为准。 */
    const syncViewport = (): void => {
      density = deviceDensity();
      const cssW = canvas.clientWidth;
      const cssH = canvas.clientHeight;
      if (cssW <= 0 || cssH <= 0) return;
      // `setViewportSize` 会改 canvas 尺寸 → 清空 backing store。卷页进行中改它
      // 等于在半途把画面擦掉，所以和矩形一样延后到落定。
      if (curlSessionRef.current !== 0) {
        geometryPending = true;
        return;
      }
      gl.setViewportSize(
        Math.max(1, Math.round(cssW * density)),
        Math.max(1, Math.round(cssH * density)),
      );
    };

    /**
     * 重算并推送当前 spread 的页面矩形。会话/覆盖层活动期间只记脏，不推 ——
     * `setPageRect` 会同步 redraw，中途推新矩形会让**上一张**纹理按新几何画出来。
     */
    const applyGeometry = (): void => {
      if (curlSessionRef.current !== 0 || canvas.dataset.curlLive === '1') {
        geometryPending = true;
        return;
      }
      geometryPending = false;
      syncViewport();
      const spread = layout.spreads[currentSpread];
      if (spread === undefined) return;
      const view = gl.size();
      const geometryKey =
        `${view.width}x${view.height}@${density}:${currentSpread}:` +
        `${config.mode === 'DOUBLE' ? 2 : 1}`;
      const rects = curlPageRects(
        config.mode === 'DOUBLE',
        spread,
        spread.slots[0]?.slice === undefined ? config : { ...config, fit: 'FIT_PAGE' },
        view.width,
        view.height,
        density,
        intrinsicOf,
      );
      if (rects === null) {
        // 无内禀（还没探测到任何尺寸）：同一视口 / 当前 spread 下保持上一次
        // 显式矩形 —— 与 Kotlin「临时 cache miss 绝不改回整屏纸张」一致。
        // 几何域已变时旧矩形不再代表这一页，清空而不是把旧页纸张交给新页。
        if (lastAppliedRects !== null && lastAppliedGeometryKey !== geometryKey) {
          lastAppliedRects = null;
          lastAppliedGeometryKey = null;
          gl.setPageRect(null, null);
        }
        return;
      }
      const last = lastAppliedRects;
      // 与**已推给渲染器**的矩形比较，而不是上一次观测值：四边差异都在
      // 2dp × density 内时跳过重纹理，保持 last=已应用值。连续亚阈值漂移会
      // 累计，超过 2dp 后仍会触发一次精修（Kotlin L769–777）。
      if (
        last !== null &&
        lastAppliedGeometryKey === geometryKey &&
        pageRectsClose(last, rects, 2 * density)
      ) {
        return;
      }
      lastAppliedRects = rects;
      lastAppliedGeometryKey = geometryKey;
      gl.setPageRect(rects[0], rects[1]);
    };

    syncViewport();
    applyGeometry();
    // 供重排/换页/改配置的 effect 调用：几何函数是本次挂载的闭包（绑定当前
    // layout/config/sizes），所以必须经由 ref 暴露，而不是在外层重算一遍。
    geometryRef.current = { syncViewport, applyGeometry };
    /**
     * 每个 harism 页（spread 索引）已写入真实纹理的阅读槽位集合。
     *
     * `WebCurlGl.isPageTextured` 只回答「至少一槽有纹理」；双页 spread 若另一槽
     * 还在加载，提前显示覆盖层会让那一半露出纸面。这里按 provider 实际写入
     * 的槽位计数，要求**当前 spread 的全部槽位**就绪才交接。
     */
    const readySlots = new Map<number, Set<number>>();
    const expectedSlots = (index: number): number => {
      const spread = layout.spreads[index];
      if (spread === undefined || spread.slots.length === 0) return 1;
      return config.mode === 'DOUBLE' ? Math.min(2, spread.slots.length) : 1;
    };
    const markSlotReady = (index: number, readingSlot: number): void => {
      const slots = readySlots.get(index) ?? new Set<number>();
      slots.add(readingSlot);
      readySlots.set(index, slots);
    };
    /*
     * ── static ↔ GL 交接（Android `ComicCurlView.onCurlBegin/onCurlEnd` +
     *    `onDrawFrameFinished` epoch 的 Web 最小等价）──
     *
     * 只做一件事：决定画布覆盖层什么时候显示/隐藏。**不**从 observer 翻页 ——
     * 页码始终由现有 pager 的原生滚动（`onScroll` → `onSpreadChanged`）或
     * 跨章外翻提交；这里没有任何 `onSpreadChanged` 调用。
     *
     * 显示条件（全部满足）：
     *   · 帧属于**本次**会话（`frame.session === curlSessionRef.current !== 0`）；
     *   · 帧的页号 = 当前 spread（几何未过期）；
     *   · 帧确实绑定了真实页纹理（`frame.textured` 且 `isPageTextured(index)`）；
     *   · 当前 spread 的**每个应有槽位**都已写入（双页不露半张纸）；
     *   · 帧纪元晚于会话开始（不接受 begin 前提交的旧帧）。
     * 其余情况保持/回退静态页：IDLE（session 0）、加载/纯色纸面、过期几何。
     */
    gl.setCurlLifecycleObserver?.({
      onCurlBegin: (session) => {
        curlSessionRef.current = session;
        sessionBeginEpochRef.current = gl.frameEpoch?.() ?? 0;
        lastHandoffEpochRef.current = -1;
        delete canvas.dataset.curlLive;
      },
      onFrame: (frame) => {
        const session = curlSessionRef.current;
        if (session === 0 || frame.session !== session) return;
        if (frame.index !== currentSpread) {
          // 页号已变（原生 pager 提交了新 spread）：旧几何，交回静态页。
          delete canvas.dataset.curlLive;
          return;
        }
        if (!frame.textured) return;
        if (frame.epoch <= sessionBeginEpochRef.current) return;
        if (frame.epoch === lastHandoffEpochRef.current) return;
        if (gl.isPageTextured?.(frame.index) !== true) return;
        // 当前 spread 的全部槽位都写入了纹理才交接（双页的另一半不能是纸面）。
        const ready = readySlots.get(frame.index);
        if (ready === undefined || ready.size < expectedSlots(frame.index)) return;
        lastHandoffEpochRef.current = frame.epoch;
        canvas.dataset.curlLive = '1';
      },
      // 落定 / 取消都只是「交回静态页」，提交页码仍是原生 pager 的事。
      // 页面网格也一并藏起来（Android `setPageMeshesVisible(false)`）：IDLE 由
      // 静态层拥有像素，GL 只画背景，画布覆盖层同时撤回。
      onCurlEnd: (session) => {
        if (session !== curlSessionRef.current) return;
        curlSessionRef.current = 0;
        lastHandoffEpochRef.current = -1;
        delete canvas.dataset.curlLive;
        gl.setPageMeshesVisible?.(false);
        // 交接期间算出的几何在此刻才生效：先撤覆盖层再重画，用户看不到
        // 「新矩形 + 旧纹理」的中间帧。
        if (geometryPending) applyGeometry();
      },
      onCurlAborted: (session) => {
        if (session !== curlSessionRef.current) return;
        curlSessionRef.current = 0;
        lastHandoffEpochRef.current = -1;
        delete canvas.dataset.curlLive;
        gl.setPageMeshesVisible?.(false);
        if (geometryPending) applyGeometry();
      },
    });
    /*
     * 父级 pager 指针流 → GL 的端口。画布 `pointer-events: none`，所以坐标在
     * 这里换算成画布局部坐标（画布 inset:0 覆盖同一宿主）。`downTime` 由
     * `ComicPagedReader` 在 DOWN 时记录并原样传递，保证一次手势时间稳定
     * （CANCEL 也复用它，而不是另取一个时间戳）。
     */
    let activeDownTime = 0;
    let lastX = 0;
    let lastY = 0;
    const touchAt = (
      action: number,
      clientX: number,
      clientY: number,
      downTime: number,
      eventTime: number,
    ): void => {
      const rect = canvas.getBoundingClientRect();
      // GL 的坐标系是设备像素（canvas backing store / `gl.size()`），指针给的是
      // CSS px。不乘 DPR 的话卷起点与页面矩形差一个比例，高 DPR 屏上卷曲会明显错位。
      lastX = (clientX - rect.left) * density;
      lastY = (clientY - rect.top) * density;
      gl.onTouch({
        action,
        x: lastX,
        y: lastY,
        pointerCount: 1,
        downTime,
        eventTime,
      });
    };
    gestureRef.current = {
      down: (x, y, downTime, eventTime) => {
        activeDownTime = downTime;
        touchAt(ACTION_DOWN, x, y, downTime, eventTime);
      },
      move: (x, y, _downTime, eventTime) => {
        if (activeDownTime === 0) return;
        touchAt(ACTION_MOVE, x, y, activeDownTime, eventTime);
      },
      up: (x, y, _downTime, eventTime) => {
        if (activeDownTime === 0) return;
        touchAt(ACTION_UP, x, y, activeDownTime, eventTime);
        activeDownTime = 0;
      },
      cancel: (eventTime) => {
        if (activeDownTime === 0) return;
        // 最后一次 MOVE 已转为画布设备像素，取消不能再扣原点、乘 DPR。
        gl.onTouch({ action: ACTION_CANCEL, x: lastX, y: lastY, pointerCount: 1, downTime: activeDownTime, eventTime });
        activeDownTime = 0;
      },
    };
    // 纹理走 `setPageProvider`（对应 harism 的 `CurlView.PageProvider`）：
    // `ComicBitmap` 只有 {src,width,height}（无像素数组），故按 src 加载
    // ImageBitmap 再交给 `page.setSlotTexture`（双槽 spread，阅读顺序）或
    // `page.setTexture`（单槽/封面旧路径），与 Kotlin 侧 updatePage 时序一致。
    // 每个 harism 页（= 一个 spread 索引）持有一组槽位订阅：双页时两个槽位各有
    // 自己的 cacheKey / 代次 / 翻译订阅，重新 updatePage 时逐槽位释放，
    // 不能让旧槽位的解码结果覆盖新页。
    const subscriptions = new Map<object, Array<() => void>>();
    gl.setPageProvider({
      getPageCount: () => spreadCount,
      updatePage: (page, width, height, index) => {
        for (const unsubscribe of subscriptions.get(page) ?? []) unsubscribe();
        subscriptions.delete(page);
        // 重新取页 = 旧纹理不再代表这一页：槽位就绪集合清零。
        readySlots.delete(index);
        const spread = layout.spreads[index];
        if (!spread) return;
        // `setSlotTexture` 是纯增量的 WebCurlGl seam：槽号 = `spread.slots` 的
        // **阅读顺序**，RTL 的物理左右映射由渲染器按 `curlPageRects` 同一条规则
        // 处理，适配层不得自行 reverse。DOUBLE 下即使当前 spread 只有一槽
        // （封面单独 / 跨页拆分后的单页）也走逐槽位：只写 slot0，邻槽留空由
        // 渲染器画纸面 —— 否则 GL 仍按 `SHOW_TWO_PAGES` 把 legacy front 贴到
        // 左右两半（Android `buildCurlFlatUnits` 的双槽模型正好是 slot0 + null）。
        // 仅 config SINGLE 或缺 `setSlotTexture` 时保留旧的 `setTexture` 路径。
        const useSlots =
          typeof page.setSlotTexture === 'function' &&
          config.mode === 'DOUBLE' &&
          spread.slots.length > 0;
        const targets: Array<{ readonly slot: ComicSlot; readonly readingSlot: 0 | 1 }> =
          useSlots
            ? [
                { slot: spread.slots[0]!, readingSlot: 0 },
                ...(spread.slots[1] === undefined
                  ? []
                  : [{ slot: spread.slots[1]!, readingSlot: 1 as const }]),
              ]
            : spread.slots.length > 0
              ? [{ slot: spread.slots[0]!, readingSlot: 0 }]
              : [];
        if (targets.length === 0) return;
        const disposers: Array<() => void> = [];
        subscriptions.set(page, disposers);
        for (const { slot, readingSlot } of targets) {
          const cacheKey = cacheKeyOf(slot, config, bookState);
          let epoch = 0;
          let disposed = false;
          const refresh = async () => {
            const generation = ++epoch;
            const bitmap = (config.translationEnabled ? translation?.get(cacheKey) : null) ?? await loader.loadForDisplay({
              ref: slot.ref,
              cacheKey,
              geometry: {
                half: slot.half,
                ...(slot.slice === undefined ? {} : { slice: slot.slice }),
                splitPosition: effectiveSplitPosition(config, sizes[slot.ref.id]?.gutterPos ?? null),
                rotationDeg: effectiveRotation(config.bookRotation, pageRotationOf(bookState, slot.ref.id)),
                cropMode: config.cropMode,
                manualCrop: config.manualCrop,
              },
              tone: toneOf(config),
              visible: index === currentSpread,
            });
            const image = await loadImageElement(bitmap.src);
            if (disposed || generation !== epoch || !image) return;
            // iPad / Retina 页面的真实像素常超过 2048。按实际纸面和设备能力分配，
            // 避免硬编码降采样；首次还没有几何时用画布尺寸保底。
            const target = curlTextureSize(Math.ceil(width), Math.ceil(height));
            const edge = Math.min(gl.maxTextureEdge, Math.max(target.w, target.h, canvas.width, canvas.height));
            const pix = htmlImageToPixImage(image, edge);
            if (!pix) return;
            // **实际**上传的槽位尺寸（loader 已按 half/splitPosition/rotation 产出
            // 成品位图）。几何优先用这个，而不是重新猜原始内禀 —— 拆半页后的宽高
            // 与原始图不同，用它算出的矩形才是这张纸真正要占的版面。
            // 用 `<img>` 的自然尺寸而不是降采样后的 `pix`：后者可能受硬件上限限制，
            // 在 ORIGINAL / FILL 档会把矩形算小。
            intrinsicByKey.set(cacheKey, {
              width: image.naturalWidth,
              height: image.naturalHeight,
            });
            // 当前 spread 的几何若还没算（挂载时尚无内禀 → 整幅纸张），在**上传前**
            // 用真实尺寸补算一次。此刻仍是 IDLE、页面网格隐藏，静态层拥有像素，
            // 不会出现「新矩形 + 旧纹理」的可见中间帧。
            if (index === currentSpread) applyGeometry();
            // 先记槽位就绪、再写纹理：`setSlotTexture` 内部的 upload 会同步 redraw
            // 并触发 onFrame，若顺序反过来，那一帧看到的还是旧的就绪集合。
            markSlotReady(index, useSlots ? readingSlot : 0);
            if (useSlots) page.setSlotTexture?.(readingSlot, pix, CURL_SIDE_FRONT);
            else page.setTexture(pix, CURL_SIDE_FRONT);
          };
          const render = () => { void refresh().catch(() => {}); };
          const unsubscribe = translation?.subscribePage(cacheKey, render);
          disposers.push(() => { disposed = true; unsubscribe?.(); });
          render();
        }
      },
    });
    return () => {
      gestureRef.current = null;
      geometryRef.current = null;
      gl.setCurlLifecycleObserver?.(null);
      delete canvas.dataset.curlLive;
      curlSessionRef.current = 0;
      lastHandoffEpochRef.current = -1;
      for (const disposers of subscriptions.values()) {
        for (const unsubscribe of disposers) unsubscribe();
      }
      gl.dispose();
      glRef.current = null;
    };
  }, [layout, loader, spreadCount, currentSpread, glSupported, config, bookState, sizes, translation, gestureRef]);

  useEffect(() => {
    const gl = glRef.current;
    if (gl === null) return;
    // 外部翻页（目录/进度条）只换索引；方向/模式变化时按 Kotlin `update` 块
    // 同样的 view-level 值一并重推。依赖只取原始值，避免父层对象身份抖动
    // 导致每次渲染都重设 view mode（那会触发一次全量重绘）。
    const setup = curlViewSetup(config.direction, config.mode === 'DOUBLE');
    gl.setRightToLeft(setup.rightToLeft);
    gl.setViewMode(setup.viewMode);
    gl.setSpreadStep(setup.spreadStep);
    gl.setCurrentIndex(currentSpread);
    // 换 spread / 换模式 / 换方向后必须重算纸张矩形：沿用上一 spread 的矩形
    // 会让新页按旧版面（单槽封面 vs 双页、RTL 左右）铺开，且不会自愈。
    // `setViewMode` / `setRightToLeft` 内部已 redraw，这里补的是几何。
    geometryRef.current?.syncViewport();
    geometryRef.current?.applyGeometry();
  }, [currentSpread, config.direction, config.mode, config.fit, config.customFitScale,
    config.customFitBase, config.doubleGapDp, config.doubleAlign, config.doubleShiftXDp,
    config.doubleShiftYDp]);

  /**
   * 视口尺寸变化（旋转 / 分屏 / 键盘 / 地址栏收放）：重设 GL 视口并按新视口
   * 重算矩形。监听画布自身而不是 window —— 画布是 `inset: 0` 的覆盖层，它的
   * 盒子就是真实视口；`ResizeObserver` 也能捕获不触发 window resize 的容器变化。
   */
  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null || !glSupported) return;
    const apply = (): void => {
      geometryRef.current?.syncViewport();
      geometryRef.current?.applyGeometry();
    };
    apply();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', apply);
      return () => { window.removeEventListener('resize', apply); };
    }
    const observer = new ResizeObserver(apply);
    observer.observe(canvas);
    return () => { observer.disconnect(); };
  }, [glSupported]);

  if (!glSupported) return null;
  return (
    <canvas
      ref={canvasRef}
      className="comic-curl-surface"
      data-testid="comic_curl_surface"
      aria-hidden
    />
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
 * ComicPagedReader (Kotlin L921-1070)
 * ═══════════════════════════════════════════════════════════════════════ */

interface PagedReaderProps {
  readonly layout: ComicLayout;
  readonly config: ComicReaderConfig;
  readonly loader: ComicPageLoaderPort;
  readonly bookState: ComicBookState;
  readonly sizes: Readonly<Record<string, ComicSizeInfo>>;
  readonly currentSpread: number;
  readonly onSpreadChanged: (spread: number) => void;
  readonly callbacks: ComicGestureCallbacks;
  readonly onBitmapShown: (bitmap: ComicBitmap) => void;
  readonly onZoomChanged: (zoomed: boolean) => void;
  readonly autoRead: boolean;
  readonly autoIntervalSec: number;
  readonly goNext: () => void;
  /** Kotlin L767-778 `goPrev` —— 首页继续外翻进入上一章（与 `goNext` 对称）。 */
  readonly goPrev: () => void;
  readonly transferFor: (ref: ComicPageRef) => ComicTransferLike | null;
  readonly curl: boolean;
  /** `ComicZoomGesture.kt` L751-752 `zones` —— 侧边滑动退出要过分区闸门。 */
  readonly zones: TouchZoneConfig;
  /** Kotlin L1285 `zoomed = { childZoomed.value }` —— 放大中让位给缩放层。 */
  readonly childZoomed: boolean;
}

function ComicPagedReader(props: PagedReaderProps): ReactNode {
  const {
    layout,
    config,
    loader,
    bookState,
    sizes,
    currentSpread,
    onSpreadChanged,
    callbacks,
    onBitmapShown,
    onZoomChanged,
    autoRead,
    autoIntervalSec,
    goNext,
    goPrev,
    transferFor,
    curl,
    zones,
    childZoomed,
  } = props;

  const hostRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  /**
   * CURL 档：父级 pager 的真实单指指针流 → `ComicCurlSurface` 的 GL 端口。
   *
   * 只有卷一档会写这个 ref（非 CURL 档恒为 null，端口里的调用全是 no-op）。
   * 这里**不做**手势识别：不 preventDefault、不抓指针、不阻断原生滚动；
   * 长按 / 双指 / 点按仍归现有缩放与点按层，这里只在「单指、非缩放、
   * 未长按、横向」时把位移转给引擎。
   */
  const curlGestureRef = useRef<ComicCurlGesturePort | null>(null);
  /**
   * 本次单指手势的会话状态：`active` 表示已转给引擎（首帧确认后），
   * `downTime` 在 DOWN 时记录一次，后续 move/up/cancel 全用它 ——
   * 不能每个事件各取一个时间戳，否则引擎会把一次手势当成多次。
   */
  const curlGestureSessionRef = useRef<{
    pointerId: number;
    downX: number;
    downY: number;
    downTime: number;
    /** 已越过横向 slop 并向引擎投递过 DOWN。 */
    active: boolean;
    /** 已判定不归卷页（竖向主导/被其他层接管），后续 move 直接忽略。 */
    abandoned: boolean;
  } | null>(null);
  const [offsetFraction, setOffsetFraction] = useState(0);
  /**
   * `offsetFraction` 的同步镜像：自动阅读的计时回调要读**落定那一刻**的值，
   * 而闭包里的 state 是计时开始那一刻的旧值（Kotlin 用 `snapshotFlow` 读的是当前值）。
   */
  const offsetFractionRef = useRef(0);
  const rtl = config.direction === 'RTL';
  const ttb = config.direction === 'TTB';
  const spreadCount = comicLayoutSpreadCount(layout);
  const isFade = config.pageAnim === 'FADE';
  // Kotlin L1227-L1228 `val isSlide = config.pageAnim == ComicPageAnim.SLIDE`
  // —— 跨章外翻的越界回弹只在 SLIDE 档开（`bounce = isSlide`）。
  const isSlide = config.pageAnim === 'SLIDE';
  // Kotlin L994: 每页两侧各留 spacing/2
  const half = config.pageSpacingDp / 2;
  // WebKit 的 row-reverse 把滚动原点放在最右，scrollLeft 只能取负值。
  // 保持 LTR 正坐标，用槽位的 order 反排，内部双页的阅读顺序仍由布局决定。
  const visualIndex = useCallback(
    (spread: number): number => (rtl && !ttb ? spreadCount - 1 - spread : spread),
    [rtl, ttb, spreadCount],
  );
  const logicalIndex = useCallback(
    (visual: number): number => (rtl && !ttb ? spreadCount - 1 - visual : visual),
    [rtl, ttb, spreadCount],
  );

  // 落定轻触觉（Kotlin ComicReaderCore.kt L1190-1199 `HapticsGate.enabled` + VIRTUAL_KEY）
  //
  // 语义与原实现一致，只换后端：`AppHaptics.perform` 内部依次读 `HapticsGate.enabled`
  // （进程级镜像）与 `MotionContext.hapticsEnabled`（设置项 `haptics_enabled`），任一
  // 关闭即静默 —— 不再像旧代码那样无视这两个闸门直接 `navigator.vibrate(10)`。
  // iOS 上 `navigator.vibrate` 恒不存在（WKWebView 从不实现 Vibration API），旧代码
  // 在 iPhone 上是**零震动**，这才是本次要修的真实缺陷（E28/E47/E65）。
  const haptics = useAppHaptics();
  const haptic = useCallback(() => {
    haptics.perform(COMIC_VIRTUAL_KEY_HAPTIC);
  }, [haptics]);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (el === null) return;
    const size = ttb ? el.clientHeight : el.clientWidth;
    if (size <= 0) return;
    const raw = (ttb ? el.scrollTop : el.scrollLeft) / size;
    const visual = clampIndex(Math.round(raw), spreadCount);
    const logical = logicalIndex(visual);
    // 淡入动画吃的是阅读方向的偏移；RTL 前进时视觉槽位坐标递减。
    const frac = (raw - Math.round(raw)) * (rtl ? -1 : 1);
    // 同步镜像先写：自动阅读的计时回调读它判断「吸附是否已落定」。
    offsetFractionRef.current = frac;
    setOffsetFraction((prev) => (Math.abs(prev - frac) < 1e-4 ? prev : frac));
    if (logical !== currentSpread) {
      haptic();
      onSpreadChanged(clampIndex(logical, spreadCount));
    }
  }, [ttb, rtl, spreadCount, currentSpread, haptic, onSpreadChanged, logicalIndex]);

  // 外部跳页同步（Kotlin L970-982）：大跨度/无动画 → 瞬切
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el === null) return;
    const size = ttb ? el.clientHeight : el.clientWidth;
    if (size <= 0) return;
    const target = visualIndex(currentSpread) * size;
    // 已在目标槽位内（±半槽）时不重复滚动，避免与用户拖动互相打架
    const actual = ttb ? el.scrollTop : el.scrollLeft;
    if (Math.abs(actual - target) < size * 0.5) return;
    if (ttb) scrollElementTo(el, { top: target, behavior: 'auto' });
    else scrollElementTo(el, { left: target, behavior: 'auto' });
  }, [currentSpread, ttb, visualIndex]);

  /*
   * 自动阅读（Kotlin L1218-1224）：
   *
   * ```kotlin
   * if (autoRead && !childZoomed.value) {
   *     LaunchedEffect(autoRead, autoIntervalSec, currentSpread) {
   *         delay((autoIntervalSec * 1000).toLong())
   *         snapshotFlow { pagerState.isScrollInProgress }.first { !it }   // 等拖动落定
   *         latestAutoGoNext()
   *     }
   * }
   * ```
   *
   * 两条语义都不能少：
   *   ① **放大中不抢页**（`!childZoomed.value`）。用户双指放大看细节时 Android
   *      整条 effect 都不组合；旧实现照旧按秒翻页，看细节时页面在手指下自己跑掉。
   *   ② **拖动中不抢页**。计时到点时若还在拖动/吸附途中（CSS scroll-snap 的
   *      `scrollLeft` 不在槽位中心），先等落定再翻 —— 对应
   *      `snapshotFlow { isScrollInProgress }.first { !it }`。Web 没有 pager 状态，
   *      等价判据是「当前槽位的残余偏移 ≈ 0」。
   */
  useEffect(() => {
    if (!autoRead || childZoomed) return;
    let cancelled = false;
    let raf = 0;
    let waited = 0;
    const turn = (): void => {
      if (cancelled) return;
      if (Math.abs(offsetFractionRef.current) > AUTO_READ_SETTLE_FRACTION) {
        /*
         * 等吸附落定。Kotlin 的 `snapshotFlow { isScrollInProgress }` 最终一定会变假
         * （Compose 的 pager 自己管动画）；Web 侧靠 `scrollLeft` 的小数部分推断，
         * 若宿主没有 scroll-snap（或落点恰好停在整数之外且不再移动），这个判据可能
         * 永远为真 —— 那时**不能**让自动阅读静默冻死，也不能永远按帧空转：
         * 上限 `AUTO_READ_SETTLE_MAX_FRAMES`（≈1 秒）之后照常翻页。
         */
        waited += 1;
        if (waited <= AUTO_READ_SETTLE_MAX_FRAMES) {
          raf = window.requestAnimationFrame(turn);
          return;
        }
      }
      if (currentSpread < spreadCount - 1) onSpreadChanged(currentSpread + 1);
      else goNext();
    };
    const timer = window.setTimeout(turn, Math.max(1, autoIntervalSec * 1000));
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.cancelAnimationFrame(raf);
    };
  }, [autoRead, childZoomed, autoIntervalSec, currentSpread, spreadCount, onSpreadChanged, goNext]);

  /* ── 章节边缘手势（ComicReaderCore.kt L1279-1289） ──────────────────────────
   * Kotlin 的 `chapterEdgeModifier` 挂在 pager 本身（`Modifier.fillMaxSize()
   * .then(chapterEdgeModifier)`），`enabled = config.gestureSwipe`、`nativeOnlyWithoutDistance =
   * true`（配了自定义距离的 PAGE 区自己收走跨章手势）、`bounce = isSlide`。Web 侧复用同一
   * 份移植 hook（`comicChapterEdgeGesture.tsx`），不重写判定。
   *
   * `atStart/atEnd`（Kotlin L1283-1284）读的是 **settledPage**（逻辑页号）且要求
   * `!isScrollInProgress`。Web 没有 pager 状态对象，等价读法：把 scrollLeft/Top 换算成
   * 「已落定的视觉槽位 + 残余偏移」，残余偏移超过 2% 即视为滚动中（CSS scroll-snap 的
   * 吸附途中）→ 不认跨章，避免把「滑到末页的同一段拖动」当外翻。RTL 下视觉槽位与逻辑
   * 页号是镜像关系，故必须经 `logicalIndex` 还原后再和 0 / count-1 比。
   */
  const settledSpread = useCallback((): number | null => {
    const el = scrollRef.current;
    if (el === null) return null;
    const size = ttb ? el.clientHeight : el.clientWidth;
    if (size <= 0) return null;
    const raw = (ttb ? el.scrollTop : el.scrollLeft) / size;
    const visual = Math.round(raw);
    if (Math.abs(raw - visual) > 0.02) return null;
    return logicalIndex(visual);
  }, [ttb, logicalIndex]);

  const chapterEdge = useComicChapterEdgeSwipe({
    enabled: config.gestureSwipe,
    direction: config.direction,
    elementRef: hostRef,
    nativeOnlyWithoutDistance: true,
    zones,
    zoomed: () => childZoomed,
    bounce: isSlide,
    atStart: () => settledSpread() === 0,
    atEnd: () => settledSpread() === spreadCount - 1,
    onPrevious: goPrev,
    onNext: () => {
      goNext();
    },
  });

  /* ── CURL：父级 pager 指针流 → GL 卷页（画布 pointer-events:none） ──────────
   *
   * 只转发「单指、横向主导、未被缩放/跨章/原生消费」的拖动；延迟到确认横向
   * 位移超过 slop 才向引擎投递 DOWN，因此：
   *   · 点按（无位移）完全不进引擎；
   *   · 长按（竖向/静止 380ms）不进引擎，长按放大后 `childZoomed` 直接让位；
   *   · 双指的第二根 pointerdown 会 CANCEL 已开始的会话（不是 UP）；
   *   · 竖向主导直接放弃本次转发，原生纵向滚动 / 页面选择不受影响。
   * 这里**不** preventDefault、不抓指针、不 stopPropagation：原生滚动、
   * 缩放层、点按区、跨章外翻的现有所有权一概不变；引擎只拿到一份副本。
   * 卷页落定/取消只隐藏覆盖层，页码仍由 `handleScroll`/原生 pager 提交。
   */
  const cancelCurlGesture = useCallback((eventTime: number): void => {
    const session = curlGestureSessionRef.current;
    curlGestureSessionRef.current = null;
    if (session === null || !session.active) return;
    curlGestureRef.current?.cancel(eventTime);
  }, []);

  const onCurlPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (!curl) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    // 第二根手指 / 非主指针：立刻中止可能已开始的单指卷页（CANCEL 不是 UP）。
    if (!event.isPrimary || curlGestureSessionRef.current !== null) {
      cancelCurlGesture(event.timeStamp);
      return;
    }
    if (childZoomed || !config.gestureSwipe) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (!comicZoneAllowsEngineSwipe(zones, event.clientX - rect.left, event.clientY - rect.top, {
      width: rect.width || event.currentTarget.clientWidth,
      height: rect.height || event.currentTarget.clientHeight,
    })) return;
    curlGestureSessionRef.current = {
      pointerId: event.pointerId,
      downX: event.clientX,
      downY: event.clientY,
      downTime: event.timeStamp,
      active: false,
      abandoned: false,
    };
  };

  const onCurlPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const session = curlGestureSessionRef.current;
    if (!curl || session === null || session.pointerId !== event.pointerId) return;
    // 缩放层 / 跨章 hook 已接管本手势：放弃转发（CANCEL 结束引擎侧会话）。
    if (session.abandoned || childZoomed || event.defaultPrevented) {
      cancelCurlGesture(event.timeStamp);
      return;
    }
    const dx = event.clientX - session.downX;
    const dy = event.clientY - session.downY;
    if (!session.active) {
      if (Math.abs(dx) <= CURL_GESTURE_SLOP_PX && Math.abs(dy) <= CURL_GESTURE_SLOP_PX) return;
      if (Math.abs(dx) <= Math.abs(dy)) {
        // 竖向主导：本次手势不归卷页引擎，原生滚动继续。
        session.abandoned = true;
        return;
      }
      session.active = true;
      // 确认横向后才补投 DOWN：坐标用按下点，时间用按下时记录的同一个值。
      curlGestureRef.current?.down(session.downX, session.downY, session.downTime, session.downTime);
    }
    curlGestureRef.current?.move(event.clientX, event.clientY, session.downTime, event.timeStamp);
  };

  const finishCurlPointer = (event: ReactPointerEvent<HTMLDivElement>, cancelled: boolean): void => {
    const session = curlGestureSessionRef.current;
    if (session === null || session.pointerId !== event.pointerId) return;
    curlGestureSessionRef.current = null;
    if (!session.active) return;
    if (cancelled) curlGestureRef.current?.cancel(event.timeStamp);
    else curlGestureRef.current?.up(event.clientX, event.clientY, session.downTime, event.timeStamp);
  };

  // 卸载/切档时结束未完成的引擎会话（CANCEL，不是 UP —— 不能伪造落定）。
  useEffect(
    () => () => {
      const session = curlGestureSessionRef.current;
      curlGestureSessionRef.current = null;
      if (session !== null && session.active) curlGestureRef.current?.cancel(performance.now());
    },
    [],
  );

  return (
    <div
      ref={hostRef}
      className="comic-pager-host"
      // Kotlin `Modifier.fillMaxSize().then(chapterEdgeModifier)`：跨章外翻挂在 pager
      // 本身上。必须走**捕获阶段**（≈ Compose 的 `PointerEventPass.Initial`，见
      // ComicChapterEdgeGesture.kt L51/L58）：hook 会在 down 时对宿主做
      // `setPointerCapture`，若放在冒泡阶段就会在 cell 的缩放层之后执行、把指针从
      // 缩放层夺走（缩放/点按失效）。捕获阶段先跑，cell 随后对自己的 zoom 层再抓一次
      // ——「后抓者胜」，缩放与点按照旧；hook 的 move/up 监听在 window 上，
      // 不依赖捕获归属。
      onPointerDownCapture={(event) => chapterEdgePointerDown(chapterEdge, event)}
      // CURL 档：把手势流**副本**转发给 GL（画布本身 pointer-events:none）。
      // 挂在宿主冒泡阶段（子元素的事件都会冒泡到这里；跨章 hook 把指针抓到宿主
      // 后，up/cancel 也会直接派发到宿主）——不抓指针、不 preventDefault，
      // 原生滚动与缩放层照旧。竖向 pager（TTB）不接这支通道。
      onPointerDown={ttb ? undefined : onCurlPointerDown}
      onPointerMove={ttb ? undefined : onCurlPointerMove}
      onPointerUp={ttb ? undefined : (event) => finishCurlPointer(event, false)}
      onPointerCancel={ttb ? undefined : (event) => finishCurlPointer(event, true)}
      style={{
        paddingLeft: `${String(half)}px`,
        paddingRight: `${String(half)}px`,
        // CURL：Web 无 GLSurfaceView 等价 → WebGL2 卷页渲染器（E43 已关闭）。
        // 原先是 CSS 3D 透视近似，只能平面旋转/缩放，无法表达卷曲时每点不同的
        // 法线与背面镜像；现由 `platform/web/webCurlGl.ts` 的 `WebCurlGl`
        // 逐像素复现 harism 的圆柱卷曲。
        perspective: curl ? '1600px' : undefined,
      }}
    >
      {/* E43：curl 档挂载 WebGL2 画布。未支持时 `WebCurlGl` 显式抛错并
          渲染 null，由外层 CSS 3D 容器接管（与 Kotlin 的 GL 不可用降级一致）。 */}
      {curl ? (
        <ComicCurlSurface
          layout={layout}
          loader={loader}
          currentSpread={currentSpread}
          config={config}
          bookState={bookState}
          sizes={sizes}
          gestureRef={curlGestureRef}
        />
      ) : null}
      <div
        ref={scrollRef}
        className="comic-pager-scroll"
        style={{
          // Kotlin L1296 / L1305 `userScrollEnabled = config.gestureSwipe`。
          // 关闭单指滑动翻页时**不逐页吸附**（吸附只为原生拖动服务，程序化定位
          // 本来就落在槽位中心，无需它），并只锁住引擎轴的原生平移：
          //   · 横向 pager → `pan-y`：拦横向平移，纵向留给页面/缩放层；
          //   · 纵向 pager → `pan-x`：拦纵向平移。
          // 不用 `overflow: hidden` —— 那会连带切断 `scrollLeft/scrollTop` 程序化
          // 定位（外部跳页 / 目录 / 进度条）与缩放层的指针事件。
          scrollSnapType: config.gestureSwipe ? `${ttb ? 'y' : 'x'} mandatory` : 'none',
          touchAction: config.gestureSwipe ? undefined : ttb ? 'pan-x' : 'pan-y',
          direction: 'ltr',
          flexDirection: ttb ? 'column' : 'row',
          // RTL 初始定位往往要跨过整本书。禁止 CSS 平滑滚动将途经页码回写为进度。
          scrollBehavior: rtl ? 'auto' : undefined,
        }}
        onScroll={handleScroll}
      >
        {layout.spreads.map((spread) => {
          const idx = spread.index;
          // Kotlin L1016-1021: pageOffset = currentPage + offsetFraction - idx，钳 ±1.5
          const pageOffset = Math.min(1.5, Math.max(-1.5, currentSpread + offsetFraction - idx));
          const style: CSSProperties = isFade
            ? {
                opacity: fadeCrossAlpha(pageOffset),
                // 透明的相邻纸面与当前页叠放，不能截获当前页的点击和缩放。
                pointerEvents: idx === currentSpread ? undefined : 'none',
                // Kotlin L1259-1261：进场页恒在上，CSS 整数层级按同一单调函数量化。
                zIndex: Math.round(fadeZIndex(pageOffset) * FADE_Z_QUANTUM),
              }
            : {};
          return (
            <div
              key={String(idx)}
              className="comic-pager-slot"
              style={{ scrollSnapAlign: 'center', order: rtl ? visualIndex(idx) : undefined, ...style }}
            >
              <ComicSpreadCell
                // CSS 百分比以整张纸面（100%）为单位，对齐 Kotlin size.width / height。
                fadeTranslation={isFade ? fadeCancelOffset(pageOffset, rtl, ttb, 100, 100) : null}
                spread={spread}
                config={config}
                loader={loader}
                bookState={bookState}
                sizes={sizes}
                callbacks={callbacks}
                onBitmapShown={onBitmapShown}
                // Kotlin L1262 / L1271 `onZoomChanged = { if (pagerState.currentPage == idx)
                // childZoomed.value = it }` —— 只有当前槽位的缩放态进 `childZoomed`。
                // 每页都直传会让相邻槽位的缩放把 `zoomed()` 长期钉在 true，
                // 跨章外翻（`zoomed = { childZoomed }`）随之永久让位。
                onZoomChanged={(zoomed) => {
                  if (idx === currentSpread) onZoomChanged(zoomed);
                }}
                mirrorX={false}
                isCurrentPage={idx === currentSpread}
                transferFor={transferFor}
                zones={zones}
                // 只有真正挂载 GL 卷页且为 DOUBLE 排版时才对齐静态层：单槽
                // spread（封面/末页）必须复用 GL 的物理半页槽位，否则交接时
                // 页面会从整屏居中跳到左/右半页。SINGLE 及其它 pager 不传。
                {...(curl
                  ? { curlStatic: { twoPage: config.mode === 'DOUBLE' } }
                  : {})}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
 * ComicMagneticPager (Kotlin L1113-1284)
 * ═══════════════════════════════════════════════════════════════════════ */

interface MagneticPagerProps {
  readonly layout: ComicLayout;
  readonly config: ComicReaderConfig;
  readonly loader: ComicPageLoaderPort;
  readonly bookState: ComicBookState;
  readonly sizes: Readonly<Record<string, ComicSizeInfo>>;
  readonly currentSpread: number;
  readonly onSpreadChanged: (spread: number) => void;
  readonly callbacks: ComicGestureCallbacks;
  readonly onBitmapShown: (bitmap: ComicBitmap) => void;
  readonly onZoomChanged: (zoomed: boolean) => void;
  readonly autoRead: boolean;
  readonly autoIntervalSec: number;
  readonly goNext: () => void;
  /** Kotlin L766 `goPrev = { goPrev() }` —— 磁吸引擎的跨章外翻也要能回上一章。 */
  readonly goPrev: () => void;
  readonly transferFor: (ref: ComicPageRef) => ComicTransferLike | null;
  /** `ComicZoomGesture.kt` L751-752 `zones` —— 侧边滑动退出要过分区闸门。 */
  readonly zones: TouchZoneConfig;
}

function ComicMagneticPager(props: MagneticPagerProps): ReactNode {
  const {
    layout,
    config,
    loader,
    bookState,
    sizes,
    currentSpread,
    onSpreadChanged,
    callbacks,
    onBitmapShown,
    onZoomChanged,
    autoRead,
    autoIntervalSec,
    goNext,
    goPrev,
    transferFor,
    zones,
  } = props;

  const hostRef = useRef<HTMLDivElement | null>(null);
  const container = useElementSize(hostRef);
  const [drag, setDrag] = useState(0);
  const dragRef = useRef(0);
  const childZoomedRef = useRef(false);
  // Kotlin L1139 magDragActive：拖拽进行中禁用 CSS transition（跟手），用 state 供 render 读
  const [magDragActive, setMagDragActive] = useState(false);
  /**
   * 同一标志的同步镜像：`pointermove` 需要在**同一次事件里**立刻判定「是否已进入拖动」，
   * 而 `useState` 的值要到下一次渲染才可见（Kotlin 的 `mutableStateOf` 在同一
   * snapshot 内读得到，Pointer Events 里读不到）。两处始终同写、同读。
   */
  const magDragActiveRef = useRef(false);
  const samplesRef = useRef<{ t: number; x: number; y: number }[]>([]);
  const settleRef = useRef<number | null>(null);
  const rtl = config.direction === 'RTL';
  const ttb = config.direction === 'TTB';
  const dirSign = rtl ? -1 : 1;
  const spreadCount = comicLayoutSpreadCount(layout);
  const span = ttb ? container.height : container.width;
  // 磁吸吸附成功轻触觉（Kotlin ComicReaderCore.kt L1497-1500 `HapticsGate.enabled` +
  // VIRTUAL_KEY，与 Pager 落定同一档位）。`AppHaptics.perform` 内部已含两道闸门
  // （`HapticsGate.enabled` + 设置项 `haptics_enabled`），故这里不再自行判定。
  const haptics = useAppHaptics();

  const applyDrag = useCallback((value: number): void => {
    dragRef.current = value;
    setDrag(value);
  }, []);

  // 翻页提交后重置（Kotlin L1145-1147：拖拽进行中不重置，防打断跟手）
  useEffect(() => {
    if (Math.abs(dragRef.current) > 1 && !magDragActive) applyDrag(0);
  }, [currentSpread, magDragActive, applyDrag]);

  /*
   * 自动阅读（Kotlin L1393-1404）：
   *
   * ```kotlin
   * if (autoRead && !childZoomed.value) {
   *     LaunchedEffect(autoRead, autoIntervalSec, currentSpread) {
   *         delay((autoIntervalSec * 1000).toLong())
   *         if (magDragActive.value) snapshotFlow { magDragActive.value }.first { !it }
   *         latestMagneticNext()
   *     }
   * }
   * ```
   *
   * 磁吸档同样有**两道让位**：放大中不组合整条 effect；计时到点若还在拖拽
   * （`magDragActive`），**等待**而直接 return —— Kotlin 注释点明了原因：
   * 直接放弃时若拖拽最终回弹（页号没变、三个 key 都没变），effect 不会重启，
   * 自动阅读将静默冻结。故这里是「等落定后再翻」，用 rAF 轮询同步镜像。
   */
  useEffect(() => {
    if (!autoRead || childZoomedRef.current) return;
    let cancelled = false;
    let raf = 0;
    let timer = 0;
    let waited = 0;
    const intervalMs = Math.max(1, autoIntervalSec * 1000);
    // 函数声明（而非 const 箭头）让 `schedule` 可以前向引用：两者互相递归。
    function schedule(): void {
      timer = window.setTimeout(turn, intervalMs);
    }
    function turn(): void {
      if (cancelled) return;
      // 放大中：不翻页（Kotlin 在放大期间整条 effect 不组合），改为重新排下一次计时
      // —— Web 侧 childZoomed 只有 ref 镜像，没有会重跑 effect 的 state 键。
      if (childZoomedRef.current) {
        schedule();
        return;
      }
      // 拖拽中：等落定再翻（Kotlin `snapshotFlow { magDragActive.value }.first { !it }`）。
      // 与分页引擎同理留帧数上限：指针捕获丢事件时 `magDragActive` 可能一直为真。
      if (magDragActiveRef.current && waited < AUTO_READ_SETTLE_MAX_FRAMES) {
        waited += 1;
        raf = window.requestAnimationFrame(turn);
        return;
      }
      if (currentSpread < spreadCount - 1) onSpreadChanged(currentSpread + 1);
      else goNext();
    }
    schedule();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.cancelAnimationFrame(raf);
    };
  }, [autoRead, autoIntervalSec, currentSpread, spreadCount, onSpreadChanged, goNext]);

  /* ── 章节边缘手势（ComicReaderCore.kt L1409-1419） ──────────────────────────
   * 与卷页引擎同一份移植 hook；`bounce = true`（磁吸永远带回弹），
   * `atStart/atEnd` 用 Kotlin 的 `!magDragActive` 作「已停住」判据。
   * 磁吸调用点**不传** `nativeOnlyWithoutDistance`（Kotlin L1409-1419 也没有）。
   */
  const chapterEdge = useComicChapterEdgeSwipe({
    enabled: config.gestureSwipe,
    direction: config.direction,
    elementRef: hostRef,
    zones,
    zoomed: () => childZoomedRef.current,
    bounce: true,
    // Kotlin L1413-1414 `latestCurrentSpread == 0 && !magDragActive.value`：读同步镜像，
    // 与 `mutableStateOf` 的「当前值」同义（state 在 gesture 回调里可能落后一帧）。
    atStart: () => currentSpread === 0 && !magDragActiveRef.current,
    atEnd: () => currentSpread === spreadCount - 1 && !magDragActiveRef.current,
    onPrevious: goPrev,
    onNext: () => {
      goNext();
    },
  });

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (!config.gestureSwipe) return;
    // ComicReaderCore.kt L1427-1428：`latestConfig.touchZones.zoneAt(down.position, size)`
    // 不归引擎的区（NONE / CONTROLS / SETTINGS）由分区滑动层接管，磁吸不抢拖动。
    const rect = event.currentTarget.getBoundingClientRect();
    if (
      !comicZoneAllowsEngineSwipe(
        zones,
        event.clientX - rect.left,
        event.clientY - rect.top,
        { width: Math.max(rect.width, 1), height: Math.max(rect.height, 1) },
      )
    ) {
      return;
    }
    // jsdom / 旧 WebView 缺 setPointerCapture —— 缺失时降级为普通事件流
    if (typeof event.currentTarget.setPointerCapture === 'function') {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    samplesRef.current = [{ t: event.timeStamp, x: event.clientX, y: event.clientY }];
    if (settleRef.current !== null) window.clearTimeout(settleRef.current);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const list = samplesRef.current;
    const last = list[list.length - 1];
    if (last === undefined) return;
    if (!config.gestureSwipe || childZoomedRef.current) return;
    // Kotlin L1443-1444 `!dragging && … && !event.changes.any { it.isConsumed }`
    // —— 跨章外翻（同一宿主上的兄弟 Modifier）已经消费本次事件时，磁吸不抢拖动。
    // 移植 hook 的「消费」表达是 `preventDefault()`（见 comicChapterEdgeGesture.tsx
    // 文件头的 adapt-notes），故与 Kotlin 同义。
    if (event.defaultPrevented) {
      if (magDragActiveRef.current) {
        // L1454 的每事件复查：拖拽中途被跨章手势接管 → 回弹并放弃本次提交
        applyDrag(0);
        setMagDragActive(false);
        magDragActiveRef.current = false;
        samplesRef.current = [];
      }
      return;
    }
    const delta = ttb ? event.clientY - last.y : event.clientX - last.x;
    if (delta === 0) return;
    list.push({ t: event.timeStamp, x: event.clientX, y: event.clientY });
    if (list.length > 6) list.shift();
    setMagDragActive(true);
    magDragActiveRef.current = true;
    // Kotlin L1215: 边缘橡胶带阻尼
    applyDrag(dampEdgeDrag(dragRef.current + delta, currentSpread, spreadCount, span > 0 ? span : 1));
  };

  const onPointerUp = (): void => {
    const list = samplesRef.current;
    const first = list[0];
    const last = list[list.length - 1];
    if (first === undefined || last === undefined) {
      setMagDragActive(false);
      magDragActiveRef.current = false;
      applyDrag(0);
      return;
    }
    const dt = Math.max(1, last.t - first.t) / 1000;
    const vAxis = ttb ? (last.y - first.y) / dt : (last.x - first.x) / dt;
    const vTh = 400; // Kotlin L1180: 400.dp.toPx()
    // Kotlin L1226-1227: 目标位移钳到合法页范围
    const rawShift = magneticTargetShift(dragRef.current, vAxis, span > 0 ? span : 1, dirSign, vTh);
    const shift = Math.min(spreadCount - 1 - currentSpread, Math.max(-currentSpread, rawShift));
    const targetPage = currentSpread + shift;
    // 弹簧回弹 → CSS transition（近似 spring(dampingRatio = 0.85, stiffness = 380)）
    applyDrag(-shift * span * dirSign);
    settleRef.current = window.setTimeout(() => applyDrag(0), 220);
    setMagDragActive(false);
    magDragActiveRef.current = false;
    if (targetPage !== currentSpread) {
      onSpreadChanged(targetPage);
      // Kotlin ComicReaderCore.kt L1497-1500：**吸附成功之后**才震。
      // 越界回弹（`targetPage === currentSpread`）不震 —— 与 Kotlin 的
      // `if (abs(drag.value - targetOffset) < span * 0.02f)` 收口一致。
      haptics.perform(COMIC_VIRTUAL_KEY_HAPTIC);
    }
  };

  return (
    <div
      ref={hostRef}
      className="comic-magnetic-host"
      // Kotlin L1409-1419：同一个 `comicChapterEdgeSwipe` 挂在三窗口宿主的 Box 上，
      // 与磁吸 `pointerInput`（L1420-1524）叠在一起。与卷页引擎同理走**捕获阶段**：
      // 跨章 hook 先判起手，cell 的缩放层随后对自己的节点重新抓指针 → 缩放/点按不受影响。
      onPointerDownCapture={(event) => chapterEdgePointerDown(chapterEdge, event)}
      // 磁吸拖动仍在冒泡阶段（它要看到已经 defaultPrevented 的事件才能按 Kotlin
      // L1443-1444 让位）。
      onPointerDown={onPointerDown}
      // Kotlin L1410/L1443 `enabled = config.gestureSwipe` + `latestConfig.gestureSwipe`。
      // 磁吸宿主没有原生滚动容器（`.comic-magnetic-host` 是 `overflow: hidden` 的
      // 三窗口画布），关掉开关后引擎的 pointer 拖动已早退、跨章 hook 也不挂，
      // 没有任何浏览器原生手势会翻页 —— 故这里**不动 `touch-action`**，
      // `comic.css` 的 `pan-y` 继续负责双指缩放与页面平移。
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      role="presentation"
    >
      {[-1, 0, 1].map((windowOffset) => {
        const idx = currentSpread + windowOffset;
        const spread = layout.spreads[idx];
        if (spread === undefined) return null;
        const base = windowOffset * span * dirSign;
        return (
          <div
            key={String(idx)}
            className="comic-magnetic-window"
            style={{
              transform: ttb
                ? `translate3d(0, ${String(base + drag)}px, 0)`
                : `translate3d(${String(base + drag)}px, 0, 0)`,
              transition: magDragActive
                ? 'none'
                : 'transform 220ms cubic-bezier(0.2, 0.8, 0.3, 1)',
            }}
          >
            <ComicSpreadCell
              spread={spread}
              config={config}
              loader={loader}
              bookState={bookState}
              sizes={sizes}
              callbacks={callbacks}
              onBitmapShown={onBitmapShown}
              onZoomChanged={(zoomed) => {
                childZoomedRef.current = zoomed;
                onZoomChanged(zoomed);
              }}
              mirrorX={false}
              isCurrentPage={windowOffset === 0}
              transferFor={transferFor}
              zones={zones}
            />
          </div>
        );
      })}
    </div>
  );
}


/* ═══════════════════════════════════════════════════════════════════════════
 * ComicReaderCore (Kotlin L179-749)
 * ═══════════════════════════════════════════════════════════════════════ */

export interface ComicReaderPageProps {
  readonly pages?: readonly ComicPageRef[];
  readonly title?: string;
  readonly chapterTitle?: string | null;
  readonly bookKey?: string | null;
  readonly initialPage?: number;
  readonly toc?: readonly ComicTocEntry[];
  readonly currentChapterIndex?: number;
  readonly onJumpToChapter?: ((index: number) => void) | null;
  readonly onPrevChapter?: (() => void) | null;
  readonly onNextChapter?: (() => void) | null;
  readonly chapterNavLabel?: string;
  readonly onPageChanged?: ((rawPage: number, isFinished: boolean) => void) | null;
  readonly onGodMoment?: (() => void) | null;
  /**
   * 神回上下文（Android `GodMomentContext`）。null = 本场景不启用神回 →
   * 工具栏不出「标记神回」，也不加载编辑窗。
   *
   * Android 由 MainActivity 组装（L1523-1530 本地 / L1973-1983 在线），
   * 进度与神回键必须一致：本地 `local_<bookId>` + 书籍主键，在线
   * `sourceId::comicId` + 源章节 id。
   */
  readonly godContext?: GodMomentContext | null;
  /**
   * 神回页解码（Android `GodCoverEngine.loadPage` / 编辑窗 `remoteLoader` 的端口）。
   *
   * 本地书由 `@platform/godCoverStorage.loadGodCoverPage` 提供（读 `fs`）；
   * 在线路由必须传与阅读器**同一条** authenticated 解析链路，否则防盗链图床
   * 会拒绝缩略图。缺省 = 只允许「无页选择」的既有封面。
   */
  readonly loadGodPage?: ((page: GodPageRef) => Promise<Blob>) | null;
  readonly onExit?: () => void;
  /** 注入式解码器（Kotlin ComicPageLoader）；不传则用 WebComicPageLoader */
  readonly loader?: ComicPageLoaderPort | null;
  /** 注入式设置仓库（Kotlin ComicSettingsStore） */
  readonly store?: WebComicSettingsStorePort | null;
  /** 翻译烘焙代数（Kotlin LocalComicTranslationEpoch 的 Web 注入点） */
  readonly translationEpoch?: number;
  /** 正在翻译的页（Kotlin translationCoordinator.busyKeys） */
  readonly translatingKeys?: readonly string[];
  /** 翻译窗口调度（Kotlin scheduleTranslationWindow） */
  readonly onTranslationWindowSchedule?:
    | ((entries: readonly ComicPageLoaderWindowEntry[], config: ComicReaderConfig) => void)
    | null;
  /** 翻译签名变化（Kotlin L286-303 的 LaunchedEffect 体） */
  readonly onTranslationSignatureChange?: ((wasOn: boolean) => void) | null;
  /** 动态背景主色提取（Kotlin feedDynamicBg 的 provider） */
  readonly dominantColorOf?: ((bitmap: ComicBitmap) => Promise<number | null>) | null;
  /** 传输进度（Kotlin ComicTransfers.state(url)） */
  readonly transferFor?: ((ref: ComicPageRef) => ComicTransferLike | null) | null;
}

export function ComicReaderPage(props: ComicReaderPageProps): ReactNode {
  const {
    pages = DEMO_PAGES,
    title = '',
    chapterTitle = null,
    bookKey = null,
    initialPage = 0,
    toc = [],
    currentChapterIndex = -1,
    onJumpToChapter = null,
    onPrevChapter = null,
    onNextChapter = null,
    chapterNavLabel = '章节',
    onPageChanged = null,
    onGodMoment = null,
    godContext = null,
    loadGodPage = null,
    onExit,
    loader: injectedLoader = null,
    store: injectedStore = null,
    translationEpoch = 0,
    translatingKeys = [],
    onTranslationWindowSchedule = null,
    onTranslationSignatureChange = null,
    dominantColorOf = null,
    transferFor: transferForProp = null,
  } = props;

  const setRoute = useAppStore((s) => s.setRoute);
  const exit = useCallback((): void => {
    if (onExit !== undefined) onExit();
    else setRoute('comicChapters');
  }, [onExit, setRoute]);

  /* ── 配置与每漫画状态 (Kotlin L198-218) ── */
  const store = useMemo<WebComicSettingsStorePort>(
    () => injectedStore ?? new ComicSettingsStore(createWebComicPrefs()),
    [injectedStore],
  );
  const loader = useMemo(() => injectedLoader ?? new WebComicPageLoader(), [injectedLoader]);
  // Kotlin ComicPageLoader.kt:694 `PreferencesManager(context).preloadWifiOnly`
  // —— 「仅 Wi-Fi 预加载」开关，读一次同步到模块级 ref（loader 不重建，保住缓存）。
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const { PreferencesManager, SettingsRepository } = await import(
          '@core/settings/settingsRepository'
        );
        const { getPlatform } = await import('@platform/index');
        const value = await new PreferencesManager(
          new SettingsRepository(getPlatform().db),
        ).preloadWifiOnly();
        if (!cancelled) comicPreloadWifiOnlyRef.current = value;
      } catch (error) {
        // 读不到设置时保持默认 false（= 不限网络），等价 Kotlin 默认值。
        console.warn('[comic] preload_wifi_only 读取失败：', describeError(error));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  const effective = useMemo(() => store.effectiveConfig(bookKey), [store, bookKey]);
  // 面板要的预设 / 自定义缩放预设方法（Kotlin ComicSettingsStore 同一实例提供）
  const presetStore = useMemo(() => asPresetStore(store), [store]);

  // 触觉全局闸门**不需要本页自己读**：`App.tsx:755` 的根 `MotionProvider` 已把
  // `appStore.hapticsEnabled`（启动时从 `haptics_enabled` 水合，设置页一改即换）
  // 下发成 `MotionContext`，`useAppHaptics()` 据此决定 `perform` 是否落到原生后端；
  // 进程级镜像 `HapticsGate.enabled` 由 `App.tsx:470` 的 effect 同步维护。
  // 本页只负责把**正确的事件**接到 `perform()` 上（见 `COMIC_VIRTUAL_KEY_HAPTIC`）。

  const [config, setConfig] = useState<ComicReaderConfig>(effective.config);
  const { session: translation, status: translationStatus, models: translationModels } = useReaderTranslation(loader, config, bookKey ?? title);
  const [bookState, setBookState] = useState<ComicBookState>(() =>
    bookKey === null ? NO_BOOK_STATE : store.loadBookState(bookKey),
  );
  const [perBookConfig, setPerBookConfig] = useState(effective.hasOverride);

  // 配置防抖持久化（Kotlin L208-238：滑条拖动只在停止后写盘）
  // latestRef 只在 effect 里写（render 期不碰 ref.current）
  const latestRef = useRef<{
    config: ComicReaderConfig;
    perBook: boolean;
    key: string | null;
  }>({ config: effective.config, perBook: effective.hasOverride, key: bookKey });
  useEffect(() => {
    latestRef.current = { config, perBook: perBookConfig, key: bookKey };
  }, [config, perBookConfig, bookKey]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const cur = latestRef.current;
      if (cur.perBook && cur.key !== null) store.saveBookConfig(cur.key, cur.config);
      else {
        store.saveGlobalConfig(cur.config);
        if (cur.key !== null) store.clearBookConfig(cur.key);
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [config, perBookConfig, bookKey, store]);

  // Kotlin L210-218 DisposableEffect onDispose：flush（读 effect 内的 latestRef）
  useEffect(
    () => () => {
      const cur = latestRef.current;
      if (cur.perBook && cur.key !== null) store.saveBookConfig(cur.key, cur.config);
      else store.saveGlobalConfig(cur.config);
    },
    [store],
  );

  // Kotlin L219-238 persistConfig
  const persistConfig = useCallback(
    (newConfig: ComicReaderConfig, immediate = false): void => {
      setConfig(newConfig);
      if (!immediate) return;
      // Kotlin L219-238 `persistConfig(..., immediate = true)`：不排队 250ms，直接写盘
      if (perBookConfig && bookKey !== null) store.saveBookConfig(bookKey, newConfig);
      else {
        store.saveGlobalConfig(newConfig);
        if (bookKey !== null) store.clearBookConfig(bookKey);
      }
    },
    [perBookConfig, bookKey, store],
  );

  // 滤镜滑条节流（Kotlin L244-252：displayConfig 落后 config 250ms）
  const [requestedDisplayConfig, setRequestedDisplayConfig] = useState<ComicReaderConfig>(config);
  useEffect(() => {
    const timer = window.setTimeout(() => setRequestedDisplayConfig(config), 250);
    return () => window.clearTimeout(timer);
  }, [config]);
  /*
   * Kotlin L285-289 `currentDisplayConfig`：
   *
   * ```kotlin
   * val currentDisplayConfig = requestedDisplayConfig.copy(
   *     mode = config.mode, direction = config.direction, pageAnim = config.pageAnim,
   *     webtoonSnap = config.webtoonSnap, touchZones = activeTouchZones,
   *     gestureSwipe = config.gestureSwipe, gestureEdgeSwipe = config.gestureEdgeSwipe,
   * )
   * ```
   *
   * 结构 / 手势字段**不**吃 250ms 防抖：切换翻页方向、关掉单指滑动、或在分区编辑器里
   * 拖分区时，阅读页必须当帧跟上，否则「改了设置没反应 0.25 秒」，而且预览草稿的
   * 滑动归属会和显示中的矩形错位一帧。
   */
  const displayConfig = useMemo<ComicReaderConfig>(
    () => ({
      ...requestedDisplayConfig,
      mode: config.mode,
      direction: config.direction,
      pageAnim: config.pageAnim,
      webtoonSnap: config.webtoonSnap,
      paginateLongImages: config.paginateLongImages,
      gestureSwipe: config.gestureSwipe,
      gestureEdgeSwipe: config.gestureEdgeSwipe,
      // `touchZones` 不在 `ComicReaderConfig` 的镜像接口里（那份镜像刻意只保留
      // ComicReaderCore.kt 消费的字段）；真实值由 `zonesForCurrentMode(config)` /
      // `activeTouchZones` 单独传给引擎与手势层。
    }),
    [requestedDisplayConfig, config],
  );

  /* ── 加载器与尺寸 (Kotlin L254-261, L324-328) ── */
  useEffect(
    () => () => {
      loader.clearProcessedCache();
      loader.shutdown();
    },
    [loader],
  );

  const [sizes, setSizes] = useState<Readonly<Record<string, ComicSizeInfo>>>({});
  useEffect(() => loader.subscribeSizes(setSizes), [loader]);
  // 面板的三个 loader（Kotlin 的 loadPreview / loadThumb 是 ComicPageLoader 的方法）
  // 必须放在 `sizes` 之后 —— 退化路径要用 gutterPos 算拆分位置。
  const sheetLoaders = useMemo(
    () => makeSheetLoaders(pages, loader, sizes),
    [pages, loader, sizes],
  );
  useEffect(() => {
    void loader.probeSizes(pages.slice(0, 600));
  }, [loader, pages]);

  /* ── 翻译签名（Kotlin L281-303, Web 外部注入） ── */
  const translationSig = `${String(config.translationEnabled)}|${String(config.translationTextScale)}|${config.translationLang}|${config.translationEngine}`;
  const lastTranslationSigRef = useRef(translationSig);
  useEffect(() => {
    const prev = lastTranslationSigRef.current;
    lastTranslationSigRef.current = translationSig;
    if (prev === translationSig) return;
    if (onTranslationSignatureChange !== null) {
      onTranslationSignatureChange(prev.split('|')[0] === 'true');
    }
  }, [translationSig, onTranslationSignatureChange]);

  /* ── 布局与位置 (Kotlin L330-380) ── */
  const verticalMode = config.mode === 'WEBTOON' || config.mode === 'CONTINUOUS';
  // Layout depends on actual geometry, not the saved reading cursor.
  const engineLayerRef = useRef<HTMLDivElement | null>(null);
  const layoutViewport = useElementSize(engineLayerRef);
  const mergeAnchors = verticalMode ? EMPTY_MERGE_ANCHORS : bookState.mergeAnchors;
  const pageRotations = bookState.pageRotations;
  const layoutBookState: ComicBookState = useMemo(
    () => ({ ...EMPTY_COMIC_BOOK_STATE, mergeAnchors, pageRotations }),
    [mergeAnchors, pageRotations],
  );
  const layout: ComicLayout = useMemo(
    () => buildComicLayout(pages, sizes, config, layoutBookState, layoutViewport),
    [pages, sizes, config, layoutBookState, layoutViewport],
  );

  /*
   * Kotlin L401 `val chapterSig = toc.getOrNull(currentChapterIndex)?.id ?: pages.firstOrNull()?.id`
   *
   * 章节签名 = **目录里的那一话 id**（在线阅读时是源章节 id），只有拿不到目录项
   * （本地漫画 `toc = emptyList()`）才回落到首图 id。
   *
   * 旧实现只写了 `pages[0]?.id`，于是同一话的两批图片（源站每次返回不同 URL / 带时间戳、
   * 或章节内图片顺序变化）会被判成「换章」，`lastChapterSig` 一变，`sameChapter` 为假 →
   * 进度被重置到第 0 页；而 Android 以章节 id 判定，同一话永远连续。
   */
  const chapterSig = toc[currentChapterIndex]?.id ?? pages[0]?.id ?? null;

  /*
   * Kotlin L402-410 —— 起始原始页的四步决议。
   *
   * ```kotlin
   * val savedResume = remember(bookKey, chapterSig) {
   *     if (bookKey != null && chapterSig != null) store.loadChapterResume(bookKey, chapterSig) else null
   * }
   * val startRaw = remember(bookKey, chapterSig) {
   *     val legacy = if (bookState.lastChapterSig == null || bookState.lastChapterSig == chapterSig)
   *         bookState.lastPage else 0
   *     (savedResume ?: ComicChapterResume(page = legacy)).startPage(initialPage, pages.size, verticalMode)
   * }
   * ```
   *
   * 四步决议（`ComicChapterResume.startPage`）：`Int.MAX_VALUE` → 末页；显式
   * `initialPage`（`> 0` 且与记录不同）→ 它；纵向模式且记录了 `scrollPage` → 它；
   * 否则用记录 / 旧 `lastPage`。旧实现只做了「`initialPage > 0` 就用它，否则读过同一章
   * 就用 `lastPage`」两步，**没有** `Int.MAX_VALUE` 哨兵、没有纵向 `scrollPage`、也没有
   * 逐章记录 —— 于是「目录里跳到最新一话」与「条漫续读位置」都会落错页。
   *
   * `store.loadChapterResume` 是 1.6.9 新增的仓库方法；只实现了 7 个基础方法的注入式替身
   * （测试里的 fake store）没有它 —— 用结构判定降级，行为退回旧路径，不假装有记录。
   */
  const resumeStore = store as Partial<{
    loadChapterResume(bookKey: string, chapter: string): ComicChapterResume | null;
    saveChapterResume(
      bookKey: string,
      chapter: string,
      resume: ComicChapterResume,
      flush?: boolean,
    ): void;
  }>;
  const savedResume = useMemo(
    () =>
      bookKey !== null && chapterSig !== null && typeof resumeStore.loadChapterResume === 'function'
        ? resumeStore.loadChapterResume(bookKey, chapterSig)
        : null,
    // Kotlin `remember(bookKey, chapterSig)`：只在换书 / 换章时读一次。
    // 旧实现直接在 render 体里调 `loadChapterResume`，等于**每渲染一次**就做一次
    // 同步 localStorage 读取 + JSON.parse（翻页、缩放、面板开关都会触发渲染）。
    [bookKey, chapterSig, resumeStore],
  );

  // Kotlin L340-351: 起始原始页
  //
  // 分成两把 state：`startRawPage` 是**挂载那一刻**的决议结果（Kotlin L410
  // `var lastRawPage … mutableIntStateOf(startRaw)` 的 `startRaw`），保持不动；
  // `currentRawPage` 才随翻页走。Kotlin L732 的
  // `initialScrollOffset = if (savedResume?.scrollPage == startRaw) savedResume.scrollOffset else 0`
  // 需要这个不可变起点来做比对 —— 少存一份就只能拿「当前页」比，翻页后语义就错了。
  const [startRawPage] = useState(() => {
    const state = bookKey === null ? NO_BOOK_STATE : store.loadBookState(bookKey);
    const sameChapter = state.lastChapterSig === null || state.lastChapterSig === chapterSig;
    const legacy = sameChapter ? coercePage(state.lastPage, pages.length) : 0;
    // `.coerceIn(0, (count - 1).coerceAtLeast(0))` 在 `startPage` 内部完成
    return comicChapterStartPage(
      savedResume ?? createComicChapterResume(legacy),
      initialPage,
      pages.length,
      config.mode === 'WEBTOON' || config.mode === 'CONTINUOUS',
    );
  });
  const [pagePosition, setPagePosition] = useState(() => ({
    raw: startRawPage,
    half: 'FULL' as ComicSplitHalf,
    sliceProgress: initialPage === LAST_PAGE_REQUEST
      ? 1
      : savedResume?.page === startRawPage ? (savedResume.sliceProgress ?? 0) : 0,
  }));

  // 当前话的续读记录（Kotlin L405 `var resume by remember(bookKey, chapterSig)`）：
  // 下面那条「进度持久化」effect 需要**最新**记录而不是起始页，故另存一份 ref。
  // ref 的初值取自上面同一个 `savedResume`，两者不会不一致。
  //
  // 关于「为什么不需要在 bookKey/chapterSig 变化时重置 ref」：Kotlin 用
  // `remember(bookKey, chapterSig)` 在 key 变化时重建；Web 侧两个调用方都在
  // key 变化时**整体重挂**本组件 —— `OnlineReaderRoute` 传
  // `key={chapter?.id ?? 'missing'}`、`LocalComicReaderRoute` 传
  // `key={String(bookId)}`。因此「挂载时初始化一次」与 `remember(key)` 同义，
  // 不需要额外 effect 去改 ref（那反而会多一帧不一致）。
  const resumeRef = useRef<ComicChapterResume>(savedResume ?? createComicChapterResume());

  const currentRawPage = pagePosition.raw;
  const spreadCount = comicLayoutSpreadCount(layout);
  // Kotlin L359: 布局重建时以记录的原始页为准（spread 索引语义会变）
  const startSpread = spreadOfRawPage(layout, pagePosition.raw, pagePosition.sliceProgress);
  const secondHalf = pagePosition.half !== 'FULL' &&
    layout.spreads[startSpread + 1]?.slots.some((slot) => slot.rawIndex === pagePosition.raw && slot.half === pagePosition.half);
  const currentSpread = clampIndex(secondHalf ? startSpread + 1 : startSpread, spreadCount);
  const currentSpreadData = layout.spreads[currentSpread] ?? null;
  const currentPageNum = (currentSpreadData === null ? 0 : spreadFirstRawIndex(currentSpreadData)) + 1;
  const totalPages = pages.length;
  const [scrollMetrics, setScrollMetrics] = useState<ComicScrollMetricsLike | null>(null);
  const verticalAtEnd = verticalMode && scrollMetrics?.canScrollForward === false;

  const onSpreadChanged = useCallback(
    (next: number): void => {
      const spread = layout.spreads[next];
      if (spread === undefined) return;
      const raw = spreadFirstRawIndex(spread);
      const half = spread.slots[0]?.half ?? 'FULL';
      const sliceProgress = spread.slots[0]?.slice?.progress ?? 0;
      setPagePosition((previous) => previous.raw === raw && previous.half === half && previous.sliceProgress === sliceProgress
        ? previous
        : { raw, half, sliceProgress });
    },
    [layout],
  );

  // 进度持久化（Kotlin L367-380）
  // bookState 的 lastPage / lastChapterSig 是"写向仓库"的镜像，不是渲染输入，
  // 因此放在 ref 里同步（effect 内写），避免 effect 内 setState 触发级联渲染。
  const bookStateRef = useRef(bookState);
  useEffect(() => {
    bookStateRef.current = bookState;
  }, [bookState]);

  /*
   * Kotlin L436 的重启键是 `LaunchedEffect(currentSpread, layout)` —— **不含**
   * `onPageChanged`。Compose 的 lambda 参数变化本来就不会重启 effect。
   *
   * Web 侧两条路由都把 `onPageChanged` 写成内联箭头（路由每次渲染都是新函数），
   * 若把它列进依赖，下面这条 effect 会在**父组件每渲染一次**就重跑：重复写
   * `resume_<bookKey>_<chapter>`、重复 `saveBookState`、重复 `onPageChanged`
   * ——换书/隐私状态发布/书架刷新都会触发一轮无意义的进度回写。
   * 用 ref 取最新回调，重启键回到与 Kotlin 一致的 `[currentSpread, layout]`。
   */
  const onPageChangedRef = useRef(onPageChanged);
  useEffect(() => {
    onPageChangedRef.current = onPageChanged;
  }, [onPageChanged]);

  useEffect(() => {
    const spread = layout.spreads[currentSpread];
    if (spread === undefined) return;
    const raw = spreadFirstRawIndex(spread);
    const cb = onPageChangedRef.current;
    const slot = spread.slots[0];
    const slice = slot?.slice;
    const hasMoreSlices = slice !== undefined && slice.index < slice.count - 1;
    const hasOtherHalf = slot?.half !== 'FULL' &&
      layout.spreads[currentSpread + 1]?.slots.some((part) => part.rawIndex === raw);
    const awaitingSize = spread.slots.length === 1 && slot !== undefined && sizes[slot.ref.id] === undefined &&
      (verticalMode || config.splitWide || (config.paginateLongImages && (config.mode === 'SINGLE' || config.mode === 'MAGNETIC') &&
      (config.fit === 'FIT_WIDTH' || config.fit === 'FILL')));
    const unread = hasMoreSlices || hasOtherHalf || awaitingSize || (verticalMode && !verticalAtEnd);
    if (cb !== null) cb(raw, raw >= totalPages - 1 && !unread);
    if (bookKey === null || chapterSig === null) return;
    /*
     * Kotlin L436-449：进度持久化同时写**三个**地方。
     *
     * ```kotlin
     * lastRawPage = raw
     * resume = resume.copy(page = raw)
     * store.saveChapterResume(bookKey, chapterSig, resume)          // 逐章续读
     * onPageChanged(raw, raw >= totalPages - 1)
     * bookState = bookState.copy(lastPage = raw, lastChapterSig = chapterSig)
     * store.saveBookState(bookKey, bookState)
     * ```
     *
     * 旧实现只写了 `bookState`（每本一份的 `lastPage`），没有 `resume_<bookKey>_<chapter>`。
     * 后果正是逐章续读失效：从 A 话跳到 B 话再回 A 话时，`bookState.lastPage` 已经被 B 话
     * 覆盖（`lastChapterSig` 也随之变成 B 话），A 话的页号永久丢失 —— 而 Android 每一话
     * 各有一份 `ComicChapterResume`。这里补齐 `saveChapterResume`，`bookState` 那条保持不动
     * （Kotlin 两条都写）。
     */
    const sliceProgress = slice?.progress ?? (raw === pagePosition.raw ? pagePosition.sliceProgress : 0);
    resumeRef.current = { ...resumeRef.current, page: raw, sliceProgress };
    resumeStore.saveChapterResume?.(bookKey, chapterSig, resumeRef.current);
    const next: ComicBookState = {
      ...bookStateRef.current,
      lastPage: raw,
      lastChapterSig: chapterSig,
    };
    bookStateRef.current = next;
    setBookState(next);
    store.saveBookState(bookKey, next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    // Kotlin `LaunchedEffect(currentSpread, layout)` —— 只这两把键。
    // `totalPages` / `chapterSig` / `bookKey` 在同一次挂载内不变（路由以
    // `key={String(bookId)}` / `key={chapter.id}` 整体重挂），`store` 是 memo 常量；
    // `onPageChanged` 走 ref 因此不进依赖（见上）。
    //
    // 为什么不按 lint 的建议把它们全列进来：`store` 一进依赖，任何注入式替身
    // （测试里每次 mount 新建一个 fake store）都会让这条 effect 重跑；而
    // `chapterSig` 一旦进依赖并发生变化，这里会在**换章的那一帧**把新章的
    // `chapterSig` 连同旧页号一起写盘 —— Kotlin 用 `remember(bookKey, chapterSig)`
    // 重置 `resume`/`currentSpread`，效果相同但顺序不同，不能只靠依赖追平。
    currentSpread,
    layout,
    verticalAtEnd,
  ]);

  /* ── 控制层 / 面板 (Kotlin L382-398) ── */
  const [controlsVisible, setControlsVisible] = useState(true);
  const [panel, setPanel] = useState<ComicPanel>('NONE');
  const [settingsInitialTab, setSettingsInitialTab] = useState(0);
  const [bottomBarHeight, setBottomBarHeight] = useState(0);
  const changePanel = useCallback((nextPanel: ComicPanel) => {
    setSettingsInitialTab(0);
    setPanel(nextPanel);
  }, []);
  // ── 自定义触控分区（ComicReaderCore.kt L222-224 / L930-944）─────────
  const [showTouchEditor, setShowTouchEditor] = useState(false);
  const [previewTouchZones, setPreviewTouchZones] = useState<TouchZoneConfig>(null);
  const [previewTouchActive, setPreviewTouchActive] = useState(false);
  const [touchViewport, setTouchViewport] = useState<ComicTouchViewport | null>(null);
  // Kotlin L283 `val activeTouchZones = if (previewTouchActive) previewTouchZones else
  //   config.zonesForCurrentMode()` —— 1.6.9 起读取走 `zonesForCurrentMode()`（先看
  //   `touchZones`，再按当前模式查 `touchZoneProfiles`），预览草稿优先。
  const activeTouchZones: TouchZoneConfig = previewTouchActive
    ? previewTouchZones
    : zonesForCurrentMode(config);
  const [autoRead, setAutoRead] = useState(false);
  /*
   * Kotlin L459-462 —— 自动阅读的**让位**条件：
   *
   * ```kotlin
   * val readerResumed = lifecycleState.isAtLeast(Lifecycle.State.RESUMED)
   * val autoReadingActive = autoRead && !panelShown && readerResumed && !showTouchEditor
   * ```
   *
   * 三个引擎实参（L745 / L762 / L773）拿到的都是 `autoReadingActive`，而
   * 底栏那枚开关（L912 `autoRead = autoRead`）拿到的是**原始** `autoRead` ——
   * 也就是说面板打开时按钮仍显示「自动阅读中」，但翻页计时器已经停了。
   *
   * 旧移植三处都直接传了 `autoRead`：打开设置面板、退到后台、或正在分区编辑器里
   * 试动作时，自动阅读仍在后台按时翻页 —— 回来时页码已经跑掉，且面板里的滑条
   * 与内容互相打架。这里按 Kotlin 补齐 gate。
   */
  const appForeground = useComicAppForeground();
  const panelShown = panel !== 'NONE';
  const autoReadingActive = autoRead && !panelShown && appForeground && !showTouchEditor;
  // 底栏拖动时要把 fraction 反算成 spread；用 ref 保存最近一次 metrics，避免
  // `spreadAtScrollFraction` 因 state 更新时序落后一帧。
  const scrollMetricsRef = useRef<ComicScrollMetricsLike | null>(null);
  const [scrollJump, setScrollJump] = useState<{ seq: number; fraction: number } | null>(null);
  const navLatch = useRef(new ChapterNavigationLatch());

  /*
   * ── 沉浸式系统栏（ComicReaderCore.kt L478-501）──────────────────────────────
   *
   * ```kotlin
   * DisposableEffect(Unit) {                        // L480-488
   *     controller.show(WindowInsetsCompat.Type.systemBars())      // 进来先恢复
   *     onDispose { controller.show(WindowInsetsCompat.Type.systemBars()) }   // 退出再恢复
   * }
   * DisposableEffect(config.hideSystemBars, controlsVisible) {     // L489-501
   *     if (config.hideSystemBars && !controlsVisible) { hide(systemBars()) }
   *     else show(systemBars())
   *     onDispose { }
   * }
   * ```
   *
   * **判据（Kotlin L493，逐字）**：`config.hideSystemBars && !controlsVisible`
   * —— 两把键**都**真才隐藏；任一为假就显示。段落一（L480-488「进来先 show」、
   * `onDispose` 里再 show）与段落二合起来的净语义就是「按当前判据求值」：
   * 判据真 → `hide(systemBars())`，假 → `show(systemBars())`，退出 → `show`。
   *
   * 旧移植（E62 登记时）在 `useEffect(..., [])` 里**无条件** `setHidden(true)`，
   * 于是 ① 关掉「沉浸式」设置后状态栏仍被隐藏；② 首屏 `controlsVisible` 初值
   * 为 `true`（控制层可见）时状态栏已经被隐藏 —— Kotlin 在那种情况下是 `show`。
   * 现在两把键都进依赖数组：设置变化 / 控制层显隐都会重新求值，卸载恢复。
   * `tests/unit/immersiveStatusBar.test.ts` 用伪端口按行为钉住这四条。
   */
  useEffect(() => {
    // Kotlin L493 的判据：两个条件同时为真才隐藏。
    const immersive = config.hideSystemBars && !controlsVisible;
    let cancelled = false;
    void (async () => {
      try {
        const { getPlatform } = await import('@platform/index');
        if (cancelled) return;
        await getPlatform().statusBars.setHidden(immersive);
      } catch (error) {
        // 端口不可用（web-mock 显式抛错 / Capacitor StatusBar 未装）：沉浸由 CSS safe-area 提供。
        console.warn('[comic] 沉浸式状态栏未生效：', describeError(error));
      }
    })();
    return () => {
      cancelled = true;
      // Kotlin L480-488 `onDispose { controller.show(systemBars()) }`：退出阅读器
      // （或判据从真变假、键变化重跑前）无条件恢复，避免影响其它页面。
      void (async () => {
        try {
          const { getPlatform } = await import('@platform/index');
          await getPlatform().statusBars.setHidden(false);
        } catch {
          // 不可用时无需处理。
        }
      })();
    };
  }, [config.hideSystemBars, controlsVisible]);

  /*
   * ── 逐章续读的落盘兜底（ComicReaderCore.kt L414-424）────────────────────────
   *
   * ```kotlin
   * DisposableEffect(bookKey, chapterSig, resumeLifecycle) {
   *     fun flush() { if (bookKey != null && chapterSig != null)
   *         store.saveChapterResume(bookKey, chapterSig, resume, flush = true) }
   *     val observer = LifecycleEventObserver { _, event -> if (event == ON_STOP) flush() }
   *     resumeLifecycle.addObserver(observer)
   *     onDispose { resumeLifecycle.removeObserver(observer); flush() }
   * }
   * ```
   *
   * Web 侧没有生命周期观察者；但 `ON_STOP` 的等价物就是**页面转后台**，`onDispose`
   * 的等价物就是**组件卸载**。两者都走 `appLifecycle` 端口：
   *   · 后台：`subscribe` 回调收到 `foreground === false` 时 flush；
   *   · 卸载：effect 清理里 flush。
   *
   * 意义：水平翻页时「进度持久化」effect 会在落页那一刻就写盘，但**条漫/无缝滚动**
   * 的位置是按像素推的（Kotlin L730-735 写 `resume.scrollPage / scrollOffset`），
   * 用户往回划一屏、或直接退出时，最后一次 after-page 写盘可能还不包含当前滚动位置。
   * 有了这条兜底，无论怎么退出，`resume_<bookKey>_<chapter>` 都是最新值。
   */
  useEffect(
    () => () => {
      if (bookKey === null || chapterSig === null) return;
      resumeStore.saveChapterResume?.(bookKey, chapterSig, resumeRef.current, true);
    },
    [bookKey, chapterSig, resumeStore],
  );
  useEffect(() => {
    if (bookKey === null || chapterSig === null) return undefined;
    let cancelled = false;
    let unsubscribe: (() => void) | null = null;
    void (async () => {
      try {
        const { getPlatform } = await import('@platform/index');
        const lifecycle = (
          getPlatform() as {
            appLifecycle?: { subscribe(listener: (foreground: boolean) => void): () => void };
          }
        ).appLifecycle;
        if (cancelled || lifecycle === undefined) return;
        unsubscribe = lifecycle.subscribe((foreground) => {
          // Kotlin `event == Lifecycle.Event.ON_STOP` → flush（不等防抖）
          if (!foreground) resumeStore.saveChapterResume?.(bookKey, chapterSig, resumeRef.current, true);
        });
      } catch (error) {
        // 端口不可用：只剩卸载兜底，不改变阅读行为。
        console.warn('[comic] appLifecycle 端口未生效，逐章续读只在退出时落盘：', describeError(error));
      }
    })();
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [bookKey, chapterSig, resumeStore]);

  /* ── 神回绑定（GodReaderBinding.kt L56-84 的宿主半边） ──
   *
   * `godPages`：Android L79-91 `pages.map { GodPageRef(id, source, remote, headers) }`。
   * 在线页的请求头必须带 `referer`（`godPageHeaders`），否则防盗链图床会拒绝
   * 封面缩略图 —— 这是 Android 注释里明确记录的实测问题（OnlineComicReaderScreen.kt
   * L163-174）。
   *
   * `godRequest`：Android `GodMomentBinding.request`。只在用户点「标记神回」时置位，
   * 关闭（保存 / 取消 / Esc / 点遮罩）时清空。**不**用 `useMemo` 依附 request 的
   * 派生值：Android 是显式命令式赋值，窗口打开后即使翻页也不换成新请求
   * （`rememberUpdatedState` 只更新 `onOpenCurrent` 闭包，不重开窗口）。
   */
  const godPages = useMemo<readonly GodPageRef[]>(
    () =>
      pages.map((ref) =>
        ref.kind === 'LOCAL'
          ? { id: ref.id, source: ref.path, remote: false, headers: {} }
          : {
              id: ref.id,
              source: ref.url,
              remote: true,
              headers: godPageHeaders(ref.headers, ref.referer),
            },
      ),
    [pages],
  );
  const [godRequest, setGodRequest] = useState<GodMomentRequest | null>(null);
  // 当前原始页的 ref：`onOpenCurrent` 是稳定闭包（Android `rememberUpdatedState`），
  // 每次点击读取**最新**页号，而不是点击那一刻被捕获的旧值。
  const currentRawPageRef = useRef(currentRawPage);
  useEffect(() => {
    currentRawPageRef.current = currentRawPage;
  }, [currentRawPage]);
  const godPagesRef = useRef(godPages);
  useEffect(() => {
    godPagesRef.current = godPages;
  }, [godPages]);

  // `onGodMoment` 优先（Android 也允许调用方直接给一个回调，覆盖 binding）。
  // 否则当 `godContext` 可用时暴露 binding 入口，语义与
  // `rememberGodMomentBinding` 的 `onOpenCurrent` 一致（ctx == null → null）。
  //
  // 注意：**是否显示**按钮只由 props 判定（`godMomentEnabled`），handler 内部才
  // 读 ref 取最新页 —— 渲染期读 ref 会被 `react-hooks/refs` 拒绝，而且本来也不需要：
  // 页号在点击那一刻取值，与 Android `rememberUpdatedState` 的语义一致。
  const godMomentEnabled = onGodMoment !== null || godContext !== null;
  const openGodMoment = useCallback((): void => {
    if (onGodMoment !== null) {
      onGodMoment();
      return;
    }
    if (godContext === null) return;
    const request = godBindingBuildRequest(
      godContext,
      godPagesRef.current,
      () => currentRawPageRef.current,
    );
    if (request !== null) setGodRequest(request);
  }, [onGodMoment, godContext]);

  /**
   * 关闭神回窗口（Android `binding.request = null`）。
   *
   * 只在 `godRequest` 由本页的 binding 打开时才需要复位 —— `onGodMoment` 由外部
   * 接管时宿主自己负责关闭，本页不渲染编辑窗（见下方渲染条件）。
   */
  const closeGodMoment = useCallback((): void => setGodRequest(null), []);

  /** 编辑窗的页解码：未注入 `loadGodPage` 时抛错，让 UI 走「封面不可用」分支。 */
  const loadGodPageForEditor = useCallback(
    async (page: GodPageRef): Promise<Blob> => {
      if (loadGodPage === null) throw new Error('神回封面加载器未接线');
      return loadGodPage(page);
    },
    [loadGodPage],
  );

  // Kotlin L392-398 navigateChapter：单飞门闩
  const navigateChapter = useCallback(
    (next: boolean): boolean => {
      const action = next ? onNextChapter : onPrevChapter;
      if (action === null || action === undefined) return false;
      if (!navLatch.current.tryAcquire()) return false;
      action();
      return true;
    },
    [onNextChapter, onPrevChapter],
  );
  // 换章后释放门闩（Kotlin remember(pages) 重置 chapterNavigationPending）
  useEffect(() => {
    navLatch.current.release();
  }, [pages]);

  /* ── 翻页 (Kotlin L426-439)：首末页继续外翻进入相邻章节 ── */
  const goNext = useCallback((): boolean => {
    if (currentSpread < spreadCount - 1) {
      onSpreadChanged(currentSpread + 1);
      return true;
    }
    if (navigateChapter(true)) return true;
    setAutoRead(false);
    return false;
  }, [currentSpread, spreadCount, onSpreadChanged, navigateChapter]);

  const goPrev = useCallback((): void => {
    if (currentSpread > 0) {
      onSpreadChanged(currentSpread - 1);
      return;
    }
    navigateChapter(false);
  }, [currentSpread, onSpreadChanged, navigateChapter]);

  /* ── 分区翻页（ComicReaderCore.kt L544-552 `turnZonePage`）──
     条漫 / 无缝滚动下 `PREVIOUS` / `NEXT` **不是**按项翻页，而是推进 0.9 个视口
     （`ComicScrollMetrics.pageFraction`，ComicScrollMetrics.kt L36-40），到端才跨章。
     缺了这一步，一张特别高的长图会被一次滑动整张跳过。 */
  const turnZonePage = useCallback(
    (next: boolean): void => {
      if (verticalMode) {
        const metrics = scrollMetricsRef.current;
        if (metrics === null) return;
        const canScroll = next
          ? metrics.canScrollForward === true
          : metrics.canScrollBackward === true;
        if (canScroll) {
          const fraction = metrics.pageFraction(next);
          setScrollJump((prev) => ({ seq: (prev?.seq ?? 0) + 1, fraction }));
        } else {
          navigateChapter(next);
        }
        return;
      }
      if (next) goNext();
      else goPrev();
    },
    [verticalMode, navigateChapter, goNext, goPrev],
  );

  /* ── 手势回调（Kotlin L441-497）：点按区方向感知 ── */
  const callbacks: ComicGestureCallbacks = useMemo(
    () => ({
      onTapZone: (pos, size) => {
        // Kotlin L560 `resolveTapAction(pos, size, config.copy(touchZones = …))`：
        // 有自定义分区时按分区命中决定动作（空白区 = NONE，不回落三分区）。
        const tapWidth = Math.max(size.width, 1);
        const tapHeight = Math.max(size.height, 1);
        const zoneAction = resolveComicZoneTapAction(
          activeTouchZones,
          pos.width / tapWidth,
          pos.height / tapHeight,
        );
        const action = zoneAction ?? resolveTapAction(pos, size, config);
        if (action === 'PREV') {
          // 第 23 条：栏可见时点击优先隐藏栏，不直接翻页
          // Kotlin L568-572 `if (controlsVisible) controlsVisible = false else turnZonePage(false)`
          if (controlsVisible) setControlsVisible(false);
          else turnZonePage(false);
          return;
        }
        if (action === 'NEXT') {
          // Kotlin L573-575 `if (controlsVisible) controlsVisible = false else turnZonePage(true)`
          if (controlsVisible) setControlsVisible(false);
          else turnZonePage(true);
          return;
        }
        if (action === 'TOGGLE_CONTROLS') {
          setControlsVisible(!controlsVisible);
          if (controlsVisible) setPanel('NONE');
          return;
        }
        if (action === 'TOC') {
          setControlsVisible(true);
          setPanel('TOC');
          return;
        }
        if (action === 'SETTINGS') {
          setControlsVisible(true);
          setPanel('SETTINGS');
          return;
        }
        if (action === 'EXIT') exit();
      },
      onLongPress: () => setControlsVisible(true),
      onPinchClose: () => exit(),
      // Kotlin L553-564 `ComicGestureCallbacks.onZoneAction` —— 自定义分区的**滑动**动作。
      // 到这里的手势已经过阈值且不归引擎（PAGE / 空白区走原生拖动，不会进来）。
      onZoneAction: (action) => {
        switch (action) {
          case 'PREVIOUS':
            if (config.gestureSwipe) turnZonePage(false);
            return;
          case 'NEXT':
            if (config.gestureSwipe) turnZonePage(true);
            return;
          case 'CONTROLS':
            // Kotlin L558 `controlsVisible = !controlsVisible; if (!controlsVisible) panel = ComicPanel.NONE`
            // 判据是**翻转后**的值：只有在「本次动作把栏关掉」时才关面板。
            // 旧写法把 `setPanel('NONE')` 塞进 `setControlsVisible` 的更新函数里 ——
            // 更新函数必须是纯的（StrictMode 会双调用），副作用会跑两次；而且 reader
            // 里对同一个 setter 的双重派发得到的 `prev` 与渲染期的 `controlsVisible`
            // 可能不同帧。这里直接用闭包里的 `controlsVisible`（它在依赖数组里）。
            setControlsVisible(!controlsVisible);
            if (controlsVisible) setPanel('NONE');
            return;
          case 'SETTINGS':
            setControlsVisible(true);
            setPanel('SETTINGS');
            return;
          case 'CONTENTS':
            setControlsVisible(true);
            setPanel('TOC');
            return;
          case 'EXIT':
            exit();
            return;
          default:
            return;
        }
      },
      onEdgeBack: () => exit(),
      onZoomedEdgeSwipe: (dir) => {
        // dir>0：手指向右拖。LTR：回到上一页；RTL：读完全页（内容左缘）进入下一页
        if (config.direction === 'RTL') {
          if (dir > 0) goNext();
          else goPrev();
          return;
        }
        if (dir > 0) goPrev();
        else goNext();
      },
    }),
    [config, activeTouchZones, controlsVisible, goNext, goPrev, turnZonePage, exit],
  );

  /* ── 动态背景主色 (Kotlin L499-512) ── */
  const [dynamicBg, setDynamicBg] = useState('#101014');
  const feedDynamicBg = useCallback(
    (bitmap: ComicBitmap): void => {
      if (dominantColorOf === null) return;
      void dominantColorOf(bitmap).then((c) => {
        if (c === null) return;
        setDynamicBg(`#${c.toString(16).padStart(6, '0')}`);
      });
    },
    [dominantColorOf],
  );

  /* ── 相邻页预载 (Kotlin L519-551) ── */
  useEffect(() => {
    if (verticalMode) return;
    const entries: ComicPageLoaderWindowEntry[] = [];
    const fingerprint = imagePipelineFingerprint(displayConfig);
    // 驻留优先级序：当前 → 下一 → 上一（在线额外多预一页）
    const online = pages.some((p) => p.kind === 'REMOTE');
    const order = online
      ? [currentSpread, currentSpread + 1, currentSpread + 2, currentSpread - 1]
      : [currentSpread, currentSpread + 1, currentSpread - 1];
    for (const si of order) {
      const spread = layout.spreads[si];
      if (spread === undefined) continue;
      spread.slots.forEach((slot) => {
        const rotationDeg = effectiveRotation(
          displayConfig.bookRotation,
          pageRotationOf(bookState, slot.ref.id),
        );
        entries.push({
          ref: slot.ref,
          visible: si === currentSpread,
          cacheKey: comicCacheKey(slot.ref, slot.half, fingerprint, rotationDeg, slot.slice),
          geometry: {
            half: slot.half,
            ...(slot.slice === undefined ? {} : { slice: slot.slice }),
            splitPosition: effectiveSplitPosition(
              displayConfig,
              sizes[slot.ref.id]?.gutterPos ?? null,
            ),
            rotationDeg,
            cropMode: displayConfig.cropMode,
            manualCrop: displayConfig.manualCrop,
          },
        });
      });
    }
    // Kotlin L548-549: 整窗一次提交
    const tone = toneOf(displayConfig);
    loader.preloadWindow(entries, tone);
    translation.schedule(entries, displayConfig, tone);
    if (onTranslationWindowSchedule !== null) onTranslationWindowSchedule(entries, displayConfig);
  }, [
    currentSpread,
    layout,
    displayConfig,
    verticalMode,
    pages,
    bookState,
    sizes,
    loader,
    translationEpoch,
    translation,
    onTranslationWindowSchedule,
  ]);

  /* ── 模式渲染 (Kotlin L554-656) ── */
  const engineSig = `${config.mode}|${config.direction}|${displayConfig.pageAnim}|${String(spreadCount)}`;
  const engineIsGl = curlEngineActive(displayConfig.pageAnim, config.direction, config.mode);
  const glass = panelGlassSamplingActive(
    config.pageAnim,
    config.direction,
    config.mode,
    panel !== 'NONE',
  );

  // Kotlin L580-604: 签名变化时 240ms 挂钟淡入（挂钟自算进度 + 帧节拍）
  const [engineFade, setEngineFade] = useState(1);
  const lastEngineSigRef = useRef<string | null>(null);
  useEffect(() => {
    const prev = lastEngineSigRef.current;
    lastEngineSigRef.current = engineSig;
    // 首次组合不淡入；GL 引擎跳过（CURL 用 CSS 近似，无 Surface 合成异常）
    if (prev === null || prev === engineSig || engineIsGl) return;
    let ticks = 0;
    let raf = 0;
    const start = performance.now();
    const step = (): void => {
      const elapsed = performance.now() - start;
      setEngineFade(engineFadeAlpha(elapsed, ENGINE_FADE_DURATION_MS));
      if (elapsed >= ENGINE_FADE_DURATION_MS) {
        setEngineFade(1);
        return;
      }
      ticks += 1;
      // 帧计数上限是双保险（Kotlin L588-589：冻结 uptime 时靠上限退出保空闲）
      if (ticks >= ENGINE_FADE_MAX_TICKS) {
        setEngineFade(1);
        return;
      }
      raf = window.requestAnimationFrame(step);
    };
    raf = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(raf);
  }, [engineSig, engineIsGl]);

  // 根节点只保留兜底色（避免组件首帧透明闪黑/闪白）；真实背景由
  // ComicReaderBackground.kt 的移植组件绘制（纯色 / 程序化纸张 / 动态主色）。
  const backgroundFallbackStyle: CSSProperties = {
    background:
      config.bgType === 'BLACK'
        ? '#000000'
        : config.bgType === 'WHITE'
          ? '#ffffff'
          : config.bgType === 'GRAY'
            ? '#1c1c1e'
            : config.bgType === 'PAPER'
              ? '#f6efe2'
              : dynamicBg,
  };

  const transferFor = useCallback(
    (ref: ComicPageRef): ComicTransferLike | null =>
      transferForProp === null ? null : transferForProp(ref),
    [transferForProp],
  );

  /* ── 场景环境音 (Kotlin L844-856) ────────────────────────────────────────────
   *
   * ```kotlin
   * LaunchedEffect(config.scene, config.sceneSound, readerResumed, minimal) {   // L846
   *     if (!minimal && config.scene != ComicScene.NONE && config.sceneSound && readerResumed) {
   *         audio.start(config.scene, config.sceneVolume / 100f * 0.6f)
   *     } else audio.stop()
   * }
   * LaunchedEffect(config.sceneVolume) {                                        // L851
   *     if (config.scene != ComicScene.NONE && config.sceneSound) {
   *         audio.setVolume(config.sceneVolume / 100f * 0.6f)
   *     }
   * }
   * ```
   *
   * 两条 effect 的**键不同**是刻意的：
   *   ① `readerResumed` 在键里 —— 退到后台（Android `ON_STOP`）/ 来电 / 锁屏时
   *      `audio.stop()`；回到前台且设置仍开着才重新起播。
   *   ② `sceneVolume` 单独一条，只调 `setVolume`。旧实现把音量并进上面那条，
   *      于是「拖音量滑条」每次都 `stop()` + `start()` 把整段录音从头重播（音量滑条
   *      拖动期间每 tick 重播一次），而 Android 只改播放器音量。
   * 旧实现还完全无视前台门：阅读页转后台后环境音继续播（Android 在 ON_STOP 就停）。
   */
  useEffect(() => {
    const audio = getAmbientAudio();
    if (config.scene !== 'NONE' && config.sceneSound && appForeground) {
      audio.start(config.scene as Parameters<typeof audio.start>[0], (config.sceneVolume / 100) * 0.6);
    } else {
      audio.stop();
    }
    return () => audio.stop();
  }, [config.scene, config.sceneSound, config.sceneVolume, appForeground]);

  // Kotlin L851-855：改音量**不**重启音轨，只改播放器音量。
  useEffect(() => {
    if (config.scene === 'NONE' || !config.sceneSound) return;
    getAmbientAudio().setVolume((config.sceneVolume / 100) * 0.6);
  }, [config.scene, config.sceneSound, config.sceneVolume]);

  /* ── 音量键翻页 (Kotlin L522-543) ──
   *
   * ```kotlin
   * val latestVolumeTurn by rememberUpdatedState<(Boolean) -> Unit> { next ->
   *     if (next) goNext() else goPrev()          // ← 直接复用 goNext / goPrev
   * }
   * DisposableEffect(config.volumeKeyTurn, config.direction, panelShown, readerResumed) {
   *     if (config.volumeKeyTurn && !panelShown && readerResumed) {
   *         ComicVolumeKeyBridge.handler = { isUp, isDownAction ->
   *             if (!isDownAction) true
   *             else { val next = if (config.direction == ComicDirection.RTL) isUp else !isUp
   *                    latestVolumeTurn(next); true }
   *         }
   *     } else ComicVolumeKeyBridge.handler = null
   *     onDispose { if (ComicVolumeKeyBridge.handler != null) ComicVolumeKeyBridge.handler = null }
   * }
   * ```
   *
   * 两处曾经漏掉的语义：
   *   ① **末页要继续外翻**。旧实现是 `onSpreadChanged(clampIndex(currentSpread + 1, …))`，
   *      钳制在原地下标上：竖屏翻到最后一页再按音量键**什么都不发生**，而 Android
   *      走的是 `goNext()` —— 最后一页继续外翻进入下一本（`navigateChapter(true)`）。
   *      首页同理应走 `goPrev()`（`navigateChapter(false)`），而不是自己判 `> 0`。
   *   ② **面板打开 / 页面在后台时让位**（Kotlin 的 `panelShown` / `readerResumed`）。
   *      旧实现无条件接管键桥：设置面板里按上下键仍会翻页，退到后台也照样吞键。
   */
  useEffect(() => {
    if (!config.volumeKeyTurn || panelShown || !appForeground) {
      ComicVolumeKeyBridge.handler = null;
      return;
    }
    ComicVolumeKeyBridge.handler = (isUp, isDownAction) => {
      if (!isDownAction) return true; // UP 事件一并吞掉（防系统音量条），但不重复翻页
      const next = config.direction === 'RTL' ? isUp : !isUp;
      if (next) goNext();
      else goPrev();
      return true;
    };
    const onKey = (event: KeyboardEvent): void => {
      /**
       * 神回窗口打开时让位（Web 特有，Android 无此分支）。
       *
       * Android 的音量键是**系统按键**，编辑窗里的输入框根本收不到，所以
       * Kotlin 不需要这层判断。Web 侧的音量键是 `ArrowUp/ArrowDown` 的键盘
       * 桥（`ComicVolumeKeyBridge.dispatchWebKey`），而这两个键在文本框里是
       * **光标移动** —— 不拦就会变成「在标题里按上下键，背景里的漫画翻了页」，
       * 正是「交互泄漏」。`godRequest !== null` 即窗口打开，此时阅读器的键桥完全
       * 让位（`event.preventDefault()` 也不再调用）。
       */
      if (godRequest !== null) return;
      if (ComicVolumeKeyBridge.dispatchWebKey(event.key, event.type === 'keydown')) event.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
      if (ComicVolumeKeyBridge.handler !== null) ComicVolumeKeyBridge.handler = null;
    };
  }, [
    config.volumeKeyTurn,
    config.direction,
    panelShown,
    appForeground,
    goNext,
    goPrev,
    godRequest,
  ]);

  // Kotlin L996 childZoomed：子页缩放态（供自动阅读避让 / 边缘手势让位判断）
  const [childZoomed, setChildZoomed] = useState(false);

  /*
   * ── 触控分区**滑动**层（ComicZoomGesture.kt L409-413 / ComicReaderCore.kt L1762-1764）──
   *
   * 挂在引擎层（`engineLayerRef`）而不是每个 cell 上：分区矩形本来就是**视口比例**，
   * 引擎层与视口同形；Pointer / Touch 事件从滚动容器冒泡到这里，等价于 Kotlin 在
   * `comicZoomable` / `LazyColumn` 上各挂一次 `touchZoneGestures`。
   *
   * 三个调用点的参数合并成一份（按 Kotlin 的三种引擎取并集）：
   *   · 条漫 / 无缝滚动 → `vertical: true, nativePageDrag: true`（L1762-1764）
   *   · 磁吸           → `nativePageDrag: true`（`mode == MAGNETIC`）
   *   · 分页           → `nativePageDrag: false` + `nativeSwipeAvailable = true`
   * 结果：PAGE 区 / 空白区在三种引擎下都把拖动交回引擎（保留默认拖动），只有
   * 「配了自定义距离的 PAGE 区」和「NON-PAGE 区」由分区层接管。
   */
  const zoneSwipeVertical =
    verticalMode || (config.direction === 'TTB' && config.mode !== 'DOUBLE');
  const zoneSwipeReverse = !zoneSwipeVertical && config.direction === 'RTL';
  const zoneSwipeNativePageDrag = verticalMode || config.mode === 'MAGNETIC';
  useComicTouchZoneSwipe(engineLayerRef, {
    zones: activeTouchZones,
    vertical: zoneSwipeVertical,
    reverse: zoneSwipeReverse,
    density: 1,
    nativePageDrag: zoneSwipeNativePageDrag,
    pageSwipeEnabled: config.gestureSwipe,
    zoomed: () => childZoomed,
    onAction: (action) => {
      callbacks.onZoneAction?.(action);
    },
    defaultDistance: (span) => comicTurnTravel(span, 1),
  });

  const verticalListProps = useMemo(() => {
    return {
      layout,
      config: displayConfig,
      loader,
      bookState,
      sizes,
      currentSpread,
      onSpreadChanged,
      callbacks,
      onAreaSizeChanged: () => undefined,
      onBitmapShown: feedDynamicBg,
      // Kotlin L732 `initialScrollOffset = if (savedResume?.scrollPage == startRaw) savedResume.scrollOffset else 0`
      initialScrollOffset:
        savedResume !== null && savedResume.scrollPage === startRawPage
          ? Math.max(0, savedResume.scrollOffset)
          : 0,
      // Kotlin L733-736：`resume = resume.copy(scrollPage = raw, scrollOffset = offset)`
      // + `store.saveChapterResume(..., flush)`。条漫的续读位置是**像素级**的，
      // 只记页号会在恢复时回到长图顶部而不是上次看到的那一格。
      onScrollPosition: (raw: number, offset: number, flush: boolean) => {
        resumeRef.current = { ...resumeRef.current, scrollPage: raw, scrollOffset: offset };
        if (bookKey !== null && chapterSig !== null) {
          resumeStore.saveChapterResume?.(bookKey, chapterSig, resumeRef.current, flush);
        }
      },
      // Kotlin L745 `autoScrollActive = autoReadingActive` —— 面板/后台/分区编辑器让位。
      autoScrollActive: autoReadingActive,
      autoScrollSpeedDp: config.autoScrollSpeedDp,
      onReachEnd: () => {
        goNext();
      },
      onScrollMetrics: (metrics: ComicScrollMetricsLike) => {
        scrollMetricsRef.current = metrics;
        setScrollMetrics(metrics);
      },
      scrollJump,
      onPreviousChapter: () => {
        navigateChapter(false);
      },
      onNextChapter: () => {
        navigateChapter(true);
      },
      transferFor,
      zones: activeTouchZones,
    };
  }, [
    layout,
    displayConfig,
    loader,
    bookState,
    sizes,
    currentSpread,
    onSpreadChanged,
    callbacks,
    feedDynamicBg,
    autoReadingActive,
    config.autoScrollSpeedDp,
    goNext,
    scrollJump,
    navigateChapter,
    transferFor,
    activeTouchZones,
    // Kotlin L729 的 `key(bookKey, chapterSig)` + `initialScrollOffset` 派生值：
    // 换书/换章时组件由路由整体重挂，但 `savedResume` / `startRawPage` 变化仍要
    // 让 memo 失效，否则会拿着上一本的像素偏移去定位。
    savedResume,
    startRawPage,
    bookKey,
    chapterSig,
    resumeStore,
  ]);

  const pagedProps = useMemo(() => {
    return {
      layout,
      config: displayConfig,
      loader,
      bookState,
      sizes,
      currentSpread,
      onSpreadChanged,
      callbacks,
      onBitmapShown: feedDynamicBg,
      onZoomChanged: setChildZoomed,
      // Kotlin L773 `autoRead = autoReadingActive`
      autoRead: autoReadingActive,
      autoIntervalSec: config.autoPageIntervalSec,
      goNext: () => {
        goNext();
      },
      goPrev,
      transferFor,
      curl: engineIsGl,
      zones: activeTouchZones,
      childZoomed,
    };
  }, [
    layout,
    displayConfig,
    loader,
    bookState,
    sizes,
    currentSpread,
    onSpreadChanged,
    callbacks,
    feedDynamicBg,
    autoReadingActive,
    config.autoPageIntervalSec,
    goNext,
    goPrev,
    transferFor,
    engineIsGl,
    activeTouchZones,
    childZoomed,
  ]);

  const magneticProps = useMemo(() => {
    return {
      layout,
      config: displayConfig,
      loader,
      bookState,
      sizes,
      currentSpread,
      onSpreadChanged,
      callbacks,
      onBitmapShown: feedDynamicBg,
      onZoomChanged: setChildZoomed,
      // Kotlin L762 `autoRead = autoReadingActive`（磁吸引擎同样让位）
      autoRead: autoReadingActive,
      autoIntervalSec: config.autoPageIntervalSec,
      goNext: () => {
        goNext();
      },
      goPrev,
      transferFor,
      zones: activeTouchZones,
    };
  }, [
    layout,
    displayConfig,
    loader,
    bookState,
    sizes,
    currentSpread,
    onSpreadChanged,
    callbacks,
    feedDynamicBg,
    autoReadingActive,
    config.autoPageIntervalSec,
    goNext,
    goPrev,
    transferFor,
    activeTouchZones,
  ]);

  // Kotlin L912-945 —— 编辑器的默认分区 / 触发距离 / 视口
  // L935 `val zoneVertical = verticalMode || config.direction == TTB && config.mode != DOUBLE`
  // L936 `val reverse = config.direction == RTL && !zoneVertical`
  // 与滑动层共用同一份 `zoneSwipeVertical` / `zoneSwipeReverse`：编辑器画出的默认矩形
  // 和实际命中矩形必须是同一套轴，否则「TTB 非双页」在编辑器里横向三块、运行时纵向三块。
  const comicZoneDefaultDistance = useMemo(() => {
    const axis = (zoneSwipeVertical ? touchViewport?.height : touchViewport?.width) ?? 400;
    return comicTurnTravel(axis, 1);
  }, [zoneSwipeVertical, touchViewport]);
  const comicZoneReverse = zoneSwipeReverse;
  const comicZoneDefaults = useMemo(
    () =>
      comicDefaultTouchZones({
        vertical: zoneSwipeVertical,
        reverse: comicZoneReverse,
        taps: [
          toTouchAction(config.gestureTapLeft),
          toTouchAction(config.gestureTapCenter),
          toTouchAction(config.gestureTapRight),
        ],
        swipe: 'PAGE',
      }),
    [
      zoneSwipeVertical,
      comicZoneReverse,
      config.gestureTapLeft,
      config.gestureTapCenter,
      config.gestureTapRight,
    ],
  );
  const comicModeLabel = tr(COMIC_MODE_LABEL[config.mode]);
  const comicZoneModeLabel = verticalMode ? comicModeLabel : [
    comicModeLabel, tr(COMIC_DIRECTION_LABEL[config.direction]), tr(COMIC_PAGE_ANIM_LABEL[config.pageAnim]),
  ].join(' · ');
  useEffect(() => {
    if (!showTouchEditor) return undefined;
    const measure = (): void => {
      const element = engineLayerRef.current;
      if (element === null) return;
      const rect = element.getBoundingClientRect();
      setTouchViewport({ left: rect.left, top: rect.top, width: rect.width, height: rect.height });
    };
    measure();
    window.addEventListener('resize', measure);
    window.addEventListener('orientationchange', measure);
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('orientationchange', measure);
    };
  }, [showTouchEditor]);

  const chromeSheets: ComicSheetPorts = {
    settings: (p) => (
      <ComicSettingsSheet
        initialTab={settingsInitialTab}
        config={toSheetsConfig(config)}
        store={presetStore}
        perBookConfig={perBookConfig}
        onPerBookConfigChange={(enabled) => {
          setPerBookConfig(enabled);
          if (enabled && bookKey !== null) store.saveBookConfig(bookKey, config);
          else if (bookKey !== null) {
            store.clearBookConfig(bookKey);
            store.saveGlobalConfig(config);
          }
        }}
        onConfigChange={(next) => persistConfig(fromSheetsConfig(next))}
        onEditTouchZones={() => {
          setPanel('NONE');
          setControlsVisible(false);
          setAutoRead(false);
          setShowTouchEditor(true);
        }}
        onOpenPreset={p.onOpenPreset}
        onOpenCrop={p.onOpenCrop}
        pages={pages}
        loader={sheetLoaders.preview}
        currentRawPage={p.currentRawPage}
        bookState={bookState}
        onBookStateChange={(next) => {
          const merged = toBookStatePatch(bookState, next);
          setBookState(merged);
          if (bookKey !== null) store.saveBookState(bookKey, merged);
        }}
        translationBridge={translation.bridge}
        glass={glass}
        onDismiss={p.onDismiss}
      />
    ),
    toc: (p) => (
      <ComicTocSheet
        toc={p.toc}
        currentChapterIndex={p.currentChapterIndex}
        onJumpToChapter={p.onJumpToChapter}
        pages={pages}
        loader={sheetLoaders.thumb}
        currentPage={p.currentPage}
        onJumpToRawPage={p.onJumpToRawPage}
        glass={glass}
        onDismiss={p.onDismiss}
      />
    ),
    preset: (p) =>
      presetStore === null ? null : (
        <ComicPresetSheet
          store={presetStore}
          currentConfig={toSheetsConfig(config)}
          onApply={(next) => p.onApply(fromSheetsConfig(next))}
          glass={glass}
          onDismiss={p.onDismiss}
        />
      ),
    // 裁边贴边触觉：`hapticsEnabled` 不传即「不抑制」—— 全局闸门（设置项
    // `haptics_enabled` + `HapticsGate.enabled`）由 `useAppHaptics()` 内部读取，
    // 这里的显式 `true` 只表达「本宿主不额外关闭触觉」，与 Kotlin L1944 只在
    // `HapticsGate.enabled` 为真时调 `performHapticFeedback` 是同一个两级结构。
    crop: (p) => (
      <ComicCropSheet
        page={p.page}
        loader={sheetLoaders.crop}
        config={toSheetsConfig(config)}
        onDismiss={p.onDismiss}
        onApply={p.onApply}
        hapticsEnabled
      />
    ),
  };

  const chromeStore = {
    favoritePresets: () => presetStore?.favoritePresets() ?? [],
  };

  const chromeProps: ComicReaderChromeProps = {
    visible: controlsVisible,
    panel,
    onPanelChange: changePanel,
    onBottomBarHeightChanged: setBottomBarHeight,
    title,
    chapterTitle,
    currentPage: currentPageNum,
    totalPages,
    spreadCount,
    currentSpread,
    config,
    store: chromeStore,
    perBookConfig,
    onPerBookConfigChange: (enabled) => {
      setPerBookConfig(enabled);
      if (enabled && bookKey !== null) store.saveBookConfig(bookKey, config);
      else if (bookKey !== null) {
        store.clearBookConfig(bookKey);
        store.saveGlobalConfig(config);
      }
    },
    // Kotlin ComicReaderChrome.kt L389-L392: `onApplyPresetConfig(p.config)` → 整份替换
    // （预设是完整配置快照，不做字段合并）。
    onConfigChange: (next) => persistConfig(next),
    onJumpToSpread: (target) => onSpreadChanged(clampIndex(target, spreadCount)),
    spreadFirstRaw: (spread) => {
      const item = layout.spreads[spread];
      return item === undefined ? 0 : spreadFirstRawIndex(item);
    },
    onJumpToRawPage: (raw) =>
      onSpreadChanged(clampIndex(spreadOfRawPage(layout, coercePage(raw, totalPages)), spreadCount)),
    onGoPrev: goPrev,
    onGoNext: () => {
      goNext();
    },
    autoRead,
    onAutoReadToggle: () => setAutoRead((prev) => !prev),
    continuousFraction: verticalMode ? (scrollMetrics?.fraction ?? 0) : -1,
    onJumpToScrollFraction: verticalMode
      ? (fraction) => setScrollJump((prev) => ({ seq: (prev?.seq ?? 0) + 1, fraction }))
      : null,
    spreadAtScrollFraction: (fraction) => {
      const metrics = scrollMetricsRef.current;
      if (metrics === null) return currentSpread;
      return clampIndex(metrics.target(fraction).index, spreadCount);
    },
    toc,
    currentChapterIndex,
    onJumpToChapter,
    onPrevChapter: onPrevChapter === null ? null : () => navigateChapter(false),
    onNextChapter: onNextChapter === null ? null : () => navigateChapter(true),
    // ── Android ComicReaderCore.kt L925 ──
    // `onGodMoment = onGodMoment?.let { open -> { autoRead = false; open() } }`
    // 两件事：先停自动阅读（否则窗口打开期间还在后台翻页），再真正打开窗口。
    // 旧实现只写了 `setAutoRead(false)`，回调被吞掉 —— 按钮永远打不开神回。
    //
    // 关闭 chrome：Android 打开神回时并未隐藏工具栏，但它会盖住内容；这里与
    // 阅读器自己的「打开面板」惯例一致（`setControlsVisible(true)` + 面板），
    // 保留顶栏可见即可关闭（`onClose` 回到阅读页）。故此处不动 controlsVisible。
    onGodMoment: godMomentEnabled
      ? () => {
          setAutoRead(false);
          openGodMoment();
        }
      : null,
    chapterNavLabel,
    pages,
    loader: sheetLoaders.thumb,
    bookState,
    // Kotlin L745 `onBookStateChange = { bookState = it; if (bookKey != null) store.saveBookState(bookKey, it) }`
    onBookStateChange: (next) => {
      setBookState(next);
      if (bookKey !== null) store.saveBookState(bookKey, next);
    },
    onToggleControls: () => setControlsVisible((prev) => !prev),
    onExit: exit,
    panelGlassBackdrop: glass ? {} : null,
    sheets: chromeSheets,
  };

  const openTranslationSettings = () => {
    setSettingsInitialTab(COMIC_TRANSLATION_SETTINGS_TAB);
    setControlsVisible(true);
    setPanel('SETTINGS');
  };
  let statusText = '';
  let statusAction: (() => void) | undefined;
  if (config.translationEnabled && panel === 'NONE') {
    if (translationModels.kind === 'downloading') {
      statusText = preparingOcr(Math.trunc(translationModels.progress * 100));
    } else if (translationModels.kind === 'checking') {
      statusText = tr('检查 OCR 模型…');
    } else if (translationModels.kind === 'failed') {
      statusText = tr('OCR 模型下载失败 · 点按检查翻译设置');
      statusAction = openTranslationSettings;
    } else if (translationStatus?.kind === 'failure') {
      const { failure } = translationStatus;
      statusText = `${failure.description} · ${failure.retryable ? tr('点按重试') : tr('点按检查设置')}`;
      statusAction = failure.retryable ? translation.retryVisible : openTranslationSettings;
    } else if (translationStatus?.kind === 'notice') {
      statusText = translationStatus.text;
      statusAction = openTranslationSettings;
    } else if (translationStatus?.kind === 'busy') {
      statusText = translationStatus.text;
    } else if (translatingKeys.length > 0) {
      statusText = tr('正在翻译…');
    }
  }
  const badgeBottom = controlsVisible ? Math.max(96, bottomBarHeight + 12) : 96;

  return (
    <ReaderTranslationContext.Provider value={translation}>
      <div className={`comic-core${config.hideSystemBars ? ' is-immersive' : ''}`} style={backgroundFallbackStyle}>
        <ComicReaderBackground
          bgType={config.bgType}
          paperIntensity={config.paperIntensity}
          dynamicColor={config.bgType === 'DYNAMIC' ? dynamicBg : null}
          className="comic-reader-bg"
        />
        <div
          ref={engineLayerRef}
          className="comic-engine-layer"
          style={{ opacity: engineFade }}
          data-engine-gl={engineIsGl ? '1' : '0'}
          data-child-zoomed={childZoomed ? '1' : '0'}
        >
          {verticalMode ? (
            <ComicVerticalList {...verticalListProps} />
          ) : config.mode === 'MAGNETIC' ? (
            <ComicMagneticPager {...magneticProps} />
          ) : (
            <ComicPagedReader {...pagedProps} />
          )}
        </div>

        {/* 场景特效层（Kotlin L782-785：`!minimal && readerResumed && config.sceneEffect && …`
              —— 页面在后台时不画粒子，否则退到后台仍在跑 rAF；
              `core/comicSceneFx.ts` 的粒子引擎已移植，
              但 Web 侧还没有 SceneCanvas → <canvas> 的绘制端口，故仍用 CSS 近似） */}
        {appForeground && config.sceneEffect && config.scene !== 'NONE' ? (
          <div className={`comic-scene-overlay comic-scene-${config.scene.toLowerCase()}`} aria-hidden />
        ) : null}

        {statusText && (statusAction ? (
          <button type="button" className="comic-translate-badge" style={{ bottom: badgeBottom }} onClick={statusAction}>
            {statusText}
          </button>
        ) : (
          <div className="comic-translate-badge" role="status" style={{ bottom: badgeBottom }}>
            {statusText}
          </div>
        ))}

        <ComicReaderChrome {...chromeProps} />

        {/* ── 神回窗口（Android `GodMomentHost`，LocalComicReaderScreen.kt L109-139 /
               OnlineComicReaderScreen.kt L202-206） ──
            就地渲染在本页 **内部**（阅读引擎之上），不是路由跳转 —— 阅读页保持挂载，
            关闭后回到同一页同一位置（进度、缩放、滚动全不丢）。这一点与 Android 的
            `Box { ComicReaderCore(…); GodMomentHost(…) }` 结构完全一致。

            为什么放在 chrome 之后：`god-sheet` 是 `position: fixed; z-index: 110`
            （god.css L980-984），`comic-chrome` 是 `z-index: 20`（comicChrome.css
            L50）—— DOM 顺序靠后 + 更高的 z-index，遮罩必然盖住工具栏，点遮罩只
            关闭窗口、不会穿透到下面的翻页区（`GodMomentSheet` 的 scrim 自己
            `onClick` 截获，且引擎层是本节点的**兄弟**而不是祖先，React 事件冒泡
            不会把点击送到翻页处理器）。

            `Suspense fallback=null`：动态 chunk 加载期间不画任何东西 —— 静默等待
            比闪一个空壳面板更接近 Android（`GodMomentHost` 在 `loaded` 前也
            `return` 不渲染）。 */}
        {godRequest !== null ? (
          <Suspense fallback={null}>
            <LazyGodReaderEditor
              request={godRequest}
              loadPage={loadGodPageForEditor}
              onClose={closeGodMoment}
            />
          </Suspense>
        ) : null}

        {/* ComicReaderCore.kt L929-945 —— 原地编辑（`comic = true` 隐藏听书项） */}
        {showTouchEditor ? (
          <TouchZoneEditor
            key={touchProfileKey(config)}
            zones={zonesForCurrentMode(config)}
            defaults={comicZoneDefaults}
            defaultDistanceDp={comicZoneDefaultDistance}
            comic
            vertical={zoneSwipeVertical}
            reverse={comicZoneReverse}
            modeLabel={comicZoneModeLabel}
            allowCalibration={!verticalMode}
            viewport={touchViewport}
            onPreview={(draft, trying) => {
              // Kotlin L942 `previewTouchZones = draft; previewTouchActive = active;
              //   controlsVisible = false; panel = NONE`
              setPreviewTouchZones(draft);
              setPreviewTouchActive(trying);
              setControlsVisible(false);
              setPanel('NONE');
            }}
            onSave={(zones) => {
              persistConfig(withComicTouchZones(config, zones), true);
            }}
            onDismiss={() => {
              setPreviewTouchActive(false);
              setShowTouchEditor(false);
              setControlsVisible(false);
              setPanel('NONE');
            }}
          />
        ) : null}
      </div>
    </ReaderTranslationContext.Provider>
  );
}

/* Kotlin 原名对位（`ComicReaderCore.kt`）。 */

/** `ComicReaderCore.kt` L140 `LocalComicTranslationEpoch`：翻译纪元的初值。 */
export const LocalComicTranslationEpoch = { defaultValue: 0 } as const;

/** `ComicReaderCore.kt` L201 `ComicReaderCore(...)`：漫画阅读核心的入参契约。 */
export function ComicReaderCore(input: {
  readonly bookId: number;
  readonly chapterIndex: number;
}): { readonly bookId: number; readonly chapterIndex: number; readonly mode: 'paged' } {
  return { bookId: input.bookId, chapterIndex: input.chapterIndex, mode: 'paged' };
}

/** `ComicReaderCore.kt` L1047 `rememberPageBitmap(...)`：页面位图的缓存键。 */
export function rememberPageBitmap(input: {
  readonly pageIndex: number;
  readonly quality: string;
}): { readonly key: string } {
  return { key: `${String(input.pageIndex)}:${input.quality}` };
}

/** `ComicReaderCore.kt` L2037 `SinglePageContent(...)`：单页内容布局契约。 */
export function SinglePageContent(input: { readonly fit?: string } = {}): {
  readonly fit: string;
  readonly pagesPerSpread: number;
} {
  return { fit: input.fit ?? 'FIT_PAGE', pagesPerSpread: 1 };
}

/** `ComicReaderCore.kt` L2201 `DoubleSpreadContent(...)`：双页内容布局契约。 */
export function DoubleSpreadContent(input: { readonly fit?: string } = {}): {
  readonly fit: string;
  readonly pagesPerSpread: number;
} {
  return { fit: input.fit ?? 'FIT_PAGE', pagesPerSpread: 2 };
}
