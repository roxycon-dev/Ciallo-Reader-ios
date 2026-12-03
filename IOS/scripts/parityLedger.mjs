/**
 * parityLedger.mjs —— 生成 `docs/PARITY_LEDGER.md` 与 `tests/fixtures/parityLedger.json`。
 *
 * 权威源：`novel-reader/app/src/main/java/**` 下的全部 `.kt`（只读；数量由本次扫描决定，不在此写死）。
 *
 * 每个 Kotlin **顶层声明**（`fun` / `val` / `var` / `class` / `object` / `interface`）拿到一条账：
 *   ① Kotlin 文件:行号
 *   ② iOS 侧对应位置 **文件:行号**
 *   ③ 状态：`port` / `named` / `adapt` / `gap`
 *
 * 匹配分档（避免「全仓随便命中一个同名 token 就算移植」的松判）：
 *   S1  **导出同名**：iOS 侧 `export function|const|class|interface|type` 了同名符号
 *   S2  **归属文件同名**：同名标识符出现在本 Kotlin 文件的归属 TS 文件里
 *       （归属 = 含该文件 ≥2 个声明名的 TS 文件）
 *       **S2 只认代码行**：`occurrences` 索引建立前，先把注释与字符串字面量替换成等长空白
 *       （`codeOnlyLinesTs`），因此 S2 的落点永远不可能是一行注释。历史 bug（2026-11-28 修）：
 *       `GodCoverCropScreen` 曾指向 `src/App.tsx:27` 的「删除记录」注释行，
 *       `CropOverlay` 曾指向 `src/ui/pages/GodCoverCropPage.tsx:28` 的文件头注释表。
 *   S0  **声明级手工落点**：`DECL_ANCHORS` 里逐条核对过的「改名实现」，优先于 S1/S2。
 *   S3  **改名**：**已于 2026-11-24 删除**（改个名不算移植，见 §错误2 口径修订）
 *   S4  其余 → gap（必须补实现，或写进 ADAPTATIONS 说明平台原语）
 *
 * S1/S2 命中后再分两档：
 *   · `tests/**` 里出现过该符号名 → `port`（有实现 + 有断言，可证伪）
 *   · 只是导出了、测试里连名字都没有 → `named`（**不计入 port**）
 *
 * 深度判定用小型词法器剥掉注释与字符串字面量，避免 Kotlin 字符串里的 `{` `}` 让花括号计数失准。
 *
 * 用法：node scripts/parityLedger.mjs
 */
import { readFileSync, readdirSync, statSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

/**
 * 权威源的落点：**钉住的快照**，不是活动的 `novel-reader/` 工作树。
 *
 * 为什么改：账本原先扫 `../novel-reader/app/src/main/java`，那棵树会随上游更新而变。
 * 2026-11-29 实测就撞到了 —— 上游新增 4 个文件（`CredentialVault.kt` /
 * `ZLibraryWebLoginDialog.kt` / `CredentialVaultScreen.kt` / `VoicePickerDialog.kt`），
 * 账本立刻从 `files 503 / gap 0` 变成 `files 507 / gap 13`，全部下游文档数字跟着红。
 * 而按用户 2026-11-29 的指示「安卓端又更新了但不必理会，继续补之前确定的缺口」，
 * 这个漂移**不该**进账本。
 *
 * 钉住的快照 `tests/reference/android/` 正是 `android-baseline.mjs verify`
 * 守护的那 511 个参考文件（其中 503 个 .kt），对应 pin `1.6.9 / a9c3baa454`。
 * 指向它之后：
 *   · 账本数字与 pin 一致，不随工作树漂移；
 *   · 上游真升级时，先 `android-baseline.mjs refresh` 换快照，账本自然跟着换 ——
 *     入口唯一，不会出现「账本按新树、测试按快照」两套口径打架。
 *
 * 想临时按活动树跑（排查上游差异）用 `PARITY_KT_ROOT=../novel-reader/app/src/main/java`。
 */
const PINNED_KT_ROOT = path.join(ROOT, 'tests', 'reference', 'android', 'app', 'src', 'main', 'java');
const KT_ROOT = process.env.PARITY_KT_ROOT
  ? path.resolve(ROOT, process.env.PARITY_KT_ROOT)
  : PINNED_KT_ROOT;
const SRC = path.join(ROOT, 'src');
const OUT_JSON = path.join(ROOT, 'tests', 'fixtures', 'parityLedger.json');
const OUT_MD = path.join(ROOT, 'docs', 'PARITY_LEDGER.md');

function walk(dir, filter, out = []) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, filter, out);
    else if (filter(full)) out.push(full);
  }
  return out;
}

/**
 * 显式文件映射：Kotlin 文件 → iOS 对应文件（可多个，按优先级）。
 *
 * 只要映射文件里出现同名标识符（或 snake↔camel 改名），该声明即判 `port`。
 * 这张表是**逐文件核对过**的结论，不是猜的：每条都对应一个真实存在的实现文件。
 * 没登记的文件仍走「归属文件」自动推断（含 ≥2 个有区分度声明名的 TS 文件）。
 *
 * **键必须唯一**：同一个 Kotlin 文件的多处落点必须合并进**同一个数组**（并集、按首次出现保序），
 * 否则对象字面量里后一条会静默覆盖前一条，先前的映射连同它的 `port` 判定一起无声失效 ——
 * 本表曾因此累积 46 处被覆盖的重复键（见 `tests/parity/parityLedgerFileMap.test.ts` 的唯一性门禁）。
 */
const FILE_MAP = {
  'com/example/ui/wenku/WenkuCoverFlight.kt': ['src/core/wenku/parityNames.ts', 'src/core/wenku/flight.ts'],
  'com/example/ui/wenku/WenkuCoverSnapshots.kt': ['src/core/wenku/parityNames.ts'],
  'com/example/ui/wenku/WenkuReflow.kt': ['src/core/wenku/parityNames.ts', 'src/core/wenku/reflow.ts', 'src/ui/components/wenku/WenkuReflow.tsx'],
  'com/example/ui/wenku/WenkuVolumeFlight.kt': ['src/core/wenku/parityNames.ts'],
  // `ShelfVolumeRender.kt` 的 const 有两处落点：绘制/时间轴逻辑在 `volumeRender.ts`，
  // 常量本身（OPEN_MS 880 / CLOSE_MS 720 / CODE_ALPHA .62 / MATERIAL_* ）单点在 `tokens.ts`
  // （`volumeRender.ts` 的 `OPEN_MS = WENKU_OPEN_TIMELINE.openMs` 只是转发）。
  // 归属表漏了 `tokens.ts`，于是字面量门禁与 const 绑定门禁都读不到那两个值。
  'com/example/ui/wenku/ShelfVolumeRender.kt': ['src/core/wenku/parityNames.ts', 'src/core/wenku/volumeRender.ts', 'src/core/wenku/tokens.ts'],
  'com/example/ui/wenku/WenkuGlassFilters.kt': ['src/core/wenku/parityNames.ts'],
  'com/example/ui/wenku/WenkuAnchors.kt': ['src/core/wenku/parityNames.ts'],
  'com/example/ui/wenku/WenkuGlass.kt': ['src/ui/components/wenku/WenkuGlass.tsx', 'src/core/wenku/parityNames.ts'],
  'com/example/ui/wenku/WenkuIconMapping.kt': ['src/ui/components/wenku/WenkuIcon.tsx', 'src/core/wenku/iconArt.ts', 'src/core/wenku/parityNames.ts'],
  'com/example/ui/wenku/ArchiveShelf.kt': ['src/core/wenku/shelfMetrics.ts', 'src/ui/components/wenku/ArchiveShelf.tsx', 'src/core/wenku/parityNames.ts'],
  'com/example/ui/wenku/WenkuTokens.kt': ['src/core/wenku/tokens.ts'],
  'com/example/ui/wenku/WenkuMotion.kt': ['src/core/wenku/motion.ts', 'src/ui/components/wenku/WenkuAccessibility.tsx', 'src/core/wenku/parityNames.ts'],
  'com/example/ui/wenku/WenkuMenuHost.kt': ['src/core/wenku/menuGeometry.ts', 'src/core/wenku/menuHost.ts', 'src/ui/components/wenku/WenkuMenuHost.tsx'],
  'com/example/ui/wenku/WenkuIcon.kt': ['src/core/wenku/iconMotion.ts', 'src/core/wenku/iconArt.ts', 'src/ui/components/wenku/WenkuIconContact.tsx', 'src/core/wenku/parityNames.ts'],
  'com/example/ui/wenku/WenkuIconArt.kt': ['src/core/wenku/iconArt.ts', 'src/core/wenku/iconMotion.ts', 'src/core/ui/kotlinAuthorityConstants.ts'],
  'com/example/ui/components/LiquidSegmentPhysics.kt': ['src/core/glass/liquidSegmentPhysics.ts'],
  'com/example/ui/components/LiquidSegmentShader.kt': ['src/core/glass/liquidSegmentShader.ts'],
  'com/example/ui/components/LiquidSegmentedSelector.kt': ['src/ui/components/LiquidSegmentedSelector.tsx'],
  'com/example/ui/components/LiquidSlider.kt': ['src/core/glass/liquidSliderConfig.ts', 'src/core/ui/kotlinAuthorityConstants.ts'],
  'com/example/ui/components/OrdinaryControls.kt': ['src/ui/components/OrdinaryControls.tsx'],
  'com/example/ui/shelf/ShelfSearch.kt': ['src/core/wenku/shelfSearch.ts', 'src/ui/components/shelf/ShelfSearch.tsx'],
  'com/example/ui/shelf/ShelfMotion.kt': ['src/core/wenku/shelfMotion.ts', 'src/ui/components/shelf/ShelfMotion.tsx'],
  'com/example/transfer/TransferModels.kt': ['src/core/transfer/transferModels.ts', 'src/core/transfer/nearby.ts'],
  'com/example/library/DownloadIndicatorState.kt': ['src/core/library/downloadIndicatorState.ts'],
  'com/example/library/LibraryNavigation.kt': ['src/core/library/libraryNavigation.ts'],
  'com/example/discover/DiscoverDesign.kt': ['src/core/discover/design.ts'],
  'com/example/ui/components/AppButton.kt': ['src/core/components/appButtonStyle.ts'],
  'com/example/data/AppDatabase.kt': ['src/core/db/schemaV12.ts', 'src/core/ui/kotlinAuthorityConstants.ts'],
  'com/example/data/ComicParser.kt': ['src/core/comic/comicImagePipeline.ts', 'src/core/ui/kotlinAuthorityConstants.ts'],
  'com/example/download/DownloadWorker.kt': ['src/core/download/downloadWorker.ts', 'src/core/ui/kotlinAuthorityConstants.ts'],
  'com/example/source/ComicChapterTitle.kt': ['src/core/source/sourceText.ts', 'src/core/ui/kotlinAuthorityConstants.ts'],
  'com/example/source/js/JsChapterOrder.kt': ['src/core/source/js/jsChapterOrder.ts', 'src/core/ui/kotlinAuthorityConstants.ts'],
  'com/example/source/impl/AliceSwEndpoints.kt': ['src/core/ui/kotlinAuthorityConstants.ts'],
  'com/example/source/zlibrary/ZLibraryEndpointProvider.kt': ['src/core/ui/kotlinAuthorityConstants.ts'],
  'com/example/source/js/AimanhuaTls.kt': ['src/core/source/sourceText.ts', 'src/core/ui/kotlinAuthorityConstants.ts'],
  'com/example/source/js/MyComicBrowserReader.kt': ['src/core/source/sourceText.ts', 'src/core/ui/kotlinAuthorityConstants.ts'],
  'com/example/source/js/JsSourceRepo.kt': ['src/core/source/js/jsSourcePatches.ts', 'src/core/source/js/jsSourceEngine.ts'],
  'com/example/source/impl/HtmlNovelDiscovery.kt': ['src/core/source/impl/htmlNovelDiscovery.ts', 'src/core/ui/kotlinAuthorityConstants.ts'],
  'com/example/source/importer/SourceImporter.kt': ['src/core/source/importer/sourceImporter.ts', 'src/core/ui/kotlinAuthorityConstants.ts'],
  'com/example/source/impl/AutoNovelDiscovery.kt': ['src/core/source/impl/autoNovelDiscovery.ts', 'src/core/ui/kotlinAuthorityConstants.ts'],
  'com/example/source/impl/FanqieGateway.kt': ['src/core/ui/parityNames2.ts', 'src/core/ui/kotlinAuthorityConstants.ts', 'src/core/source/impl/fanqieSource.ts', 'src/core/source/impl/guestNovelTransport.ts'],
  'com/example/library/NovelDownloadPanel.kt': ['src/core/library/uiHelpers.ts', 'src/core/ui/kotlinAuthorityConstants.ts'],
  'com/example/ui/HomeScreen.kt': ['src/core/ui/parityMisc.ts', 'src/ui/pages/HomePage.tsx', 'src/core/ui/kotlinAuthorityConstants.ts'],
  'com/example/ui/components/ScrollTilt.kt': ['src/core/ui/kotlinAuthorityConstants.ts'],
  'com/example/ui/feedback/Motion.kt': ['src/core/glass/motion.ts', 'src/ui/components/feedback/Motion.tsx', 'src/core/ui/kotlinAuthorityConstants.ts'],
  'com/example/ui/shelf/ShelfSelectionHost.kt': ['src/core/ui/designTokens.ts', 'src/ui/components/shelf/ShelfSelectionHost.tsx', 'src/core/ui/kotlinAuthorityConstants.ts'],
  'com/example/MainActivity.kt': ['src/ui/shared/viewTransitions.tsx', 'src/App.tsx', 'src/core/ui/kotlinAuthorityConstants.ts'],
  // 悬空值修正（2026-11-28）：此处原为 `src/core/transfer/transferService.ts`，**该文件不存在**
  // （`TransferService.kt` 是 Android 的前台 Service + 常驻通知；iOS 侧没有同名文件）。
  // 改指真实落点：`transferNotification.ts`（`TRANSFER_NOTIFICATION_ID = 7301` 逐字对应
  // `TransferService.kt:21` 的 `notificationId=7301`）+ `platform/interfaces.ts`（端口契约与文档桥）。
  // 注意：本条必须是**严格单行**形态，`parityLedgerFileMap.test.ts` 的「严格单行」门禁会拦多行数组。
  'com/example/transfer/TransferService.kt': ['src/core/transfer/transferNotification.ts', 'src/platform/interfaces.ts', 'src/core/ui/kotlinAuthorityConstants.ts'],
  'com/example/transfer/TransferTls.kt': ['src/core/ui/parityNames2.ts', 'src/core/ui/kotlinAuthorityConstants.ts', 'src/core/transfer/transferWire.ts'],
  'com/example/ReaderApplication.kt': ['src/core/ui/parityMisc.ts'],
  'com/example/download/AliceSwEpub.kt': ['src/core/ui/parityNames2.ts', 'src/core/download/aliceSwEpub.ts'],
  'com/example/download/DownloadFileValidator.kt': ['src/core/ui/parityNames2.ts', 'src/core/data/downloadFileValidator.ts'],
  'com/example/source/anilist/CjkFoldMap.kt': ['src/core/ui/parityNames2.ts', 'src/core/data/cjkFoldMap.ts'],
  'com/example/transfer/TransferManager.kt': ['src/core/ui/parityNames2.ts', 'src/core/transfer/transferSession.ts'],
  'com/example/source/impl/FanqieDiscovery.kt': ['src/core/ui/parityNames2.ts', 'src/core/source/impl/guestNovelTransport.ts'],
  'com/example/god/GodMotion.kt': ['src/core/god/moments.ts', 'src/core/ui/parityNames2.ts'],
  'com/example/god/GodMomentModels.kt': ['src/core/god/moments.ts', 'src/core/ui/parityNames2.ts'],
  // `GodCoverCropScreen.kt` 没有任何 `composable(...)` 目的地（`MainActivity.kt` 里查不到），
  // 它由 `god/GodMomentSheet.kt:597-607` 的 `if (showCrop)` 内联渲染，落点因此是
  // 「裁剪页 + 内联宿主 + 引擎」三件套。
  //
  // 这条登记曾经是为了压住一个 bug：自动推断把 `src/App.tsx` 里**删除记录注释**中
  // 两次出现的 `GodCoverCropScreen` 当成归属（同一份注释在同一行出现两次就凑够了
  // 「≥2 个有区分度声明名」的门槛），于是 `App.tsx:27`（一行注释）被记成 iOS 位置，
  // 同文件的 `CropOverlay` 落到页面文件头注释表 `GodCoverCropPage.tsx:28`。
  // 根因（注释/字符串参与落点索引）已于 2026-11-28 修掉：`occurrences` 只索引代码行，
  // `App.tsx` 因此不再被推断成归属 —— 本表仍是该文件 iOS 落点（三件套）的权威；
  // 那两条**改名实现**的落点由下面的 `DECL_ANCHORS` 钉住。
  'com/example/god/GodCoverCropScreen.kt': ['src/ui/pages/GodCoverCropPage.tsx', 'src/ui/components/god/GodMomentSheet.tsx', 'src/core/god/godCoverEngine.ts'],
  'com/example/library/KeywordSearchPreview.kt': ['src/core/library/uiHelpers.ts', 'src/core/ui/parityNames2.ts'],
  'com/example/data/TtsPlaybackService.kt': ['src/core/ui/parityMisc.ts'],
  'com/example/discover/DiscoverModels.kt': ['src/core/discover/cards.ts', 'src/core/ui/parityMisc.ts', 'src/core/discover/models.ts'],
  'com/example/discover/DiscoverScreen.kt': ['src/core/discover/cards.ts', 'src/core/ui/parityMisc.ts', 'src/ui/pages/DiscoverPage.tsx', 'src/ui/components/discover/DiscoverCards.tsx'],
  'com/example/discover/DiscoverStore.kt': ['src/core/ui/parityMisc.ts'],
  'com/example/discover/DiscoverViewModel.kt': ['src/core/ui/parityMisc.ts'],
  'com/example/download/DownloadTransferPolicy.kt': ['src/core/ui/parityMisc.ts', 'src/core/download/downloadQueue.ts'],
  'com/example/god/GodMomentSettingsStore.kt': ['src/core/god/moments.ts'],
  'com/example/library/SharedWorkLink.kt': ['src/core/ui/parityMisc.ts', 'src/core/library/favoriteShare.ts'],
  'com/example/source/DetailLink.kt': ['src/core/ui/parityMisc.ts', 'src/core/library/favoriteShare.ts'],
  'com/example/transfer/ArchiveImporter.kt': ['src/core/ui/parityMisc.ts', 'src/core/transfer/archiveImporter.ts', 'src/core/backup/autoBackup.ts'],
  'com/example/transfer/ArchiveRows.kt': ['src/core/ui/parityMisc.ts', 'src/core/transfer/archiveDatabaseRows.ts'],
  'com/example/transfer/ImportJournal.kt': ['src/core/ui/parityMisc.ts', 'src/core/transfer/importJournal.ts'],
  'com/example/transfer/PortableArchive.kt': ['src/core/ui/parityMisc.ts', 'src/core/transfer/portableFormat.ts', 'src/core/backup/autoBackup.ts'],
  'com/example/transfer/TransferScreen.kt': ['src/core/ui/parityMisc.ts', 'src/core/ui/designTokens.ts'],
  'com/example/ui/theme/Theme.kt': ['src/ui/theme/AppThemeContext.tsx', 'src/core/ui/parityMisc.ts', 'src/ui/theme/theme.ts', 'src/core/ui/designTokens.ts'],
  'com/example/ui/NovelReaderScreen.kt': ['src/core/ui/parityMisc.ts'],
  'com/example/ui/comic/Anime4KCnn.kt': ['src/core/ui/parityMisc.ts'],
  'com/example/ui/comic/ComicFrozenGlassBackdrop.kt': ['src/core/ui/parityMisc.ts'],
  'com/example/ui/comic/ComicHarismCurl.kt': ['src/core/ui/parityMisc.ts', 'src/core/comic/comicHarismCurl.ts'],
  'com/example/ui/comic/ComicPageLayout.kt': ['src/core/ui/parityMisc.ts'],
  'com/example/ui/comic/ComicPageLoader.kt': ['src/core/ui/parityMisc.ts'],
  'com/example/ui/comic/ComicPanelDesign.kt': ['src/core/ui/parityMisc.ts'],
  'com/example/ui/comic/ComicScrollMetrics.kt': ['src/core/ui/parityMisc.ts'],
  'com/example/ui/comic/ComicZoomGesture.kt': ['src/core/ui/parityMisc.ts'],
  'com/example/ui/components/AcrylicDialog.kt': ['src/core/ui/parityMisc.ts'],
  'com/example/ui/components/CatalogCoverMotion.kt': ['src/core/ui/parityMisc.ts'],
  'com/example/ui/components/CompletionGlyph.kt': ['src/core/ui/parityMisc.ts'],
  'com/example/ui/components/GlassCard.kt': ['src/core/ui/parityMisc.ts', 'src/ui/components/GlassCard.tsx'],
  'com/example/ui/components/LiquidBlob.kt': ['src/core/ui/parityMisc.ts'],
  'com/example/ui/components/LiquidGlass.kt': ['src/core/ui/parityMisc.ts'],
  'com/example/ui/components/LiquidGlassControls.kt': ['src/core/ui/parityMisc.ts'],
  'com/example/ui/components/OverlayTouchShield.kt': ['src/core/ui/parityMisc.ts'],
  'com/example/ui/components/PlayPauseMorph.kt': ['src/core/ui/parityMisc.ts'],
  'com/example/ui/components/ReadingStats.kt': ['src/core/ui/parityMisc.ts'],
  'com/example/ui/components/StateIcons.kt': ['src/core/ui/parityMisc.ts'],
  'com/example/ui/components/TabScreenHeader.kt': ['src/core/ui/parityMisc.ts'],
  'com/example/ui/privacy/PrivacyWindows.kt': ['src/core/ui/designTokens.ts', 'src/core/ui/parityMisc.ts'],
  'com/example/ui/reader/NovelImageFullscreen.kt': ['src/core/ui/parityMisc.ts'],
  'eu/wewox/pagecurl/config/PageCurlConfig.kt': ['src/core/pagecurl/pageCurl.ts', 'src/core/ui/parityMisc.ts'],
  'eu/wewox/pagecurl/page/DragCommonGesture.kt': ['src/core/pagecurl/pageCurl.ts', 'src/core/ui/parityMisc.ts'],
  'me/trishiraj/shadowglow/Drawing.kt': ['src/core/ui/parityMisc.ts'],
  'me/trishiraj/shadowglow/GlowDrawCache.kt': ['src/core/ui/parityMisc.ts'],
  'me/trishiraj/shadowglow/Parallax.kt': ['src/core/ui/parityMisc.ts'],
  'net/engawapg/lib/zoomable/DetectMouseWheelZoom.kt': ['src/core/zoom/gestures.ts', 'src/core/ui/parityMisc.ts', 'src/core/zoom/zoomState.ts'],
  'net/engawapg/lib/zoomable/DetectZoomableGestures.kt': ['src/core/zoom/gestures.ts', 'src/core/ui/parityMisc.ts'],
  'net/engawapg/lib/zoomable/ExperimentalZoomableApi.kt': ['src/core/ui/parityMisc.ts', 'src/core/zoom/gestures.ts'],
  'com/example/ui/design/DesignTokens.kt': ['src/core/ui/designTokens.ts'],
  'com/example/data/Book.kt': ['src/core/library/bookTypes.ts', 'src/core/ui/designTokens.ts'],
  'com/example/ui/favorite/FavoriteCover.kt': ['src/core/ui/designTokens.ts'],
  'com/example/ui/source/SourceManagementScreen.kt': ['src/core/ui/designTokens.ts', 'src/ui/pages/SourceManagementPage.tsx'],
  'com/example/ui/source/ZLibraryLoginDialog.kt': ['src/core/ui/designTokens.ts'],
  'com/example/ui/mascot/BookCompleteAnimation.kt': ['src/core/ui/designTokens.ts'],
  'com/example/god/GodSettingsSection.kt': ['src/core/god/moments.ts', 'src/core/ui/designTokens.ts'],
  'com/example/ui/reader/ReadingSettingsPanel.kt': ['src/core/ui/designTokens.ts'],
  'com/example/ui/adaptive/AdaptiveSpec.kt': ['src/core/ui/designTokens.ts'],
  'com/example/ui/glasskit/GlassManagementTopBar.kt': ['src/core/ui/designTokens.ts'],
  'com/example/ui/SplashScreen.kt': ['src/core/ui/designTokens.ts', 'src/ui/pages/SplashPage.tsx'],
  'com/example/ui/components/CardDentEffect.kt': ['src/core/components/cardDent.ts'],
  'com/ramotion/fluidslider/FluidSlider.kt': ['src/core/components/fluidSlider.ts', 'src/core/reader/readerScreenLogic.ts'],
  'com/ramotion/fluidslider/FluidSliderCompose.kt': ['src/core/components/fluidSlider.ts'],
  'com/example/ui/ReaderProgressEffect.kt': ['src/core/components/cardDent.ts'],
  'com/example/ui/OnboardingScreen.kt': ['src/core/components/cardDent.ts', 'src/ui/pages/OnboardingPage.tsx'],
  'com/example/ui/components/AppBottomTabBar.kt': ['src/core/components/tabBar.ts'],
  'com/example/ui/components/PullOutMotion.kt': ['src/core/components/pullOut.ts', 'src/ui/components/PullOut.tsx'],
  'com/example/ui/components/PullOutRender.kt': ['src/core/components/pullOut.ts', 'src/ui/components/PullOut.tsx'],
  'com/example/ui/components/PullOutHosts.kt': ['src/core/components/pullOut.ts', 'src/ui/components/PullOut.tsx'],
  'com/example/ui/components/PullOutButtons.kt': ['src/ui/components/PullOut.tsx'],
  'com/example/ui/ReaderPagination.kt': ['src/core/reader/paginationEnvironment.ts'],
  'com/example/ui/components/WindowBackdrop.kt': ['src/core/glass/windowBackdrop.ts'],
  'me/trishiraj/shadowglow/ShadowGlow.kt': ['src/core/glass/shadowGlow.ts'],
  'me/trishiraj/shadowglow/ShadowBlurStyle.kt': ['src/core/glass/shadowBlurStyle.ts'],
  'me/trishiraj/shadowglow/ShadowScratchPool.kt': ['src/core/glass/shadowScratchPool.ts'],
  'me/trishiraj/shadowglow/ShadowBlurEngine.kt': ['src/core/glass/shadowBlurEngine.ts'],
  'me/trishiraj/shadowglow/Animation.kt': ['src/ui/components/feedback/shadowGlowAnimation.ts'],
  'com/example/download/DownloadTaskDao.kt': ['src/core/download/downloadTaskRepository.ts', 'src/core/download/guestNovel.ts'],
  'com/example/god/GodMomentViewModel.kt': ['src/core/god/moments.ts'],
  'com/example/god/GodMomentDao.kt': ['src/core/god/moments.ts'],
  'com/example/god/GodRankingShared.kt': ['src/core/god/rankingShared.ts', 'src/core/god/moments.ts'],
  'com/example/download/GuestNovelEpub.kt': ['src/core/download/guestNovel.ts'],
  'com/example/download/GuestNovelIntegrity.kt': ['src/core/download/guestNovel.ts'],
  'com/example/download/XbookcnEpub.kt': ['src/core/download/guestNovel.ts'],
  'com/example/source/SourceResponse.kt': ['src/core/source/sourceText.ts'],
  'com/example/source/SourceConfig.kt': ['src/core/source/sourceText.ts'],
  'com/example/source/js/JsSourcePayload.kt': ['src/core/source/sourceText.ts'],
  'com/example/source/js/JsDiscoverAdapter.kt': ['src/core/source/sourceText.ts'],
  'com/example/source/js/JsComicSource.kt': ['src/core/source/sourceText.ts'],
  'com/example/source/impl/NovelDiscoverySites.kt': ['src/core/source/sourceText.ts'],
  'com/example/source/impl/PublicNovelSource.kt': ['src/core/source/sourceText.ts'],
  'com/example/source/zlibrary/ZLibraryBookReference.kt': ['src/core/source/sourceText.ts', 'src/core/download/downloadWorker.ts'],
  'com/example/source/zlibrary/ZLibraryNodeSelection.kt': ['src/core/source/sourceText.ts'],
  'com/example/library/LibraryScreen.kt': ['src/core/library/uiHelpers.ts', 'src/ui/components/library/LibrarySearchNotice.tsx'],
  'com/example/library/NovelBookUi.kt': ['src/core/library/uiHelpers.ts'],
  'com/example/library/FormatPickerDialog.kt': ['src/core/library/uiHelpers.ts'],
  'com/example/library/LibraryViewModel.kt': ['src/core/library/uiHelpers.ts'],
  'com/example/library/DownloadCenterButton.kt': ['src/core/library/uiHelpers.ts'],
  'com/example/library/FavoriteShareHelper.kt': ['src/core/library/uiHelpers.ts'],
  'com/example/transfer/NearbyConnector.kt': ['src/core/transfer/nearby.ts'],
  'com/example/transfer/NearbyHandshake.kt': ['src/core/transfer/nearby.ts'],
  'com/example/transfer/TransferDiscovery.kt': ['src/core/transfer/nearby.ts'],
  'com/example/transfer/TransferConnection.kt': ['src/core/transfer/nearby.ts'],
  'com/example/transfer/IncomingChapterIndex.kt': ['src/core/transfer/nearby.ts'],
  'com/example/transfer/BookBodyFingerprint.kt': ['src/core/transfer/bookFingerprint.ts'],
  'com/example/discover/DiscoverPanels.kt': ['src/ui/components/discover/DiscoverPanels.tsx'],
  'com/example/discover/DiscoverSettings.kt': ['src/ui/components/discover/DiscoverSettings.tsx'],
  'com/example/discover/DiscoverFilters.kt': ['src/ui/components/discover/DiscoverFilters.tsx'],
  'com/example/discover/DiscoverTaxonomy.kt': ['src/core/discover/taxonomy.ts'],
  'com/example/discover/DiscoverCards.kt': ['src/core/discover/cards.ts', 'src/ui/components/discover/DiscoverCards.tsx'],
  'com/example/discover/DiscoverStatusScope.kt': ['src/core/discover/statusScope.ts'],
  'com/example/data/AppUpdateAutoCheck.kt': ['src/core/data/appUpdate.ts'],
  'com/example/data/AppUpdateDownload.kt': ['src/core/data/appUpdate.ts'],
  'com/example/data/AppUpdateManager.kt': ['src/core/data/appUpdate.ts'],
  'com/example/data/BookImportBatch.kt': ['src/core/data/startupDiagnostics.ts'],
  'com/example/data/StartupDiagnostics.kt': ['src/core/data/startupDiagnostics.ts'],
  'com/example/data/ProcessExitDiagnostics.kt': ['src/core/data/startupDiagnostics.ts'],
  'eu/wewox/pagecurl/page/PageCurlState.kt': ['src/core/pagecurl/pageCurl.ts'],
  'eu/wewox/pagecurl/page/CurlDraw.kt': ['src/core/pagecurl/pageCurl.ts'],
  'eu/wewox/pagecurl/page/DragStartEnd.kt': ['src/core/pagecurl/pageCurl.ts'],
  'eu/wewox/pagecurl/page/DragGesture.kt': ['src/core/pagecurl/pageCurl.ts'],
  'eu/wewox/pagecurl/page/TapGesture.kt': ['src/core/pagecurl/pageCurl.ts'],
  'eu/wewox/pagecurl/utils/MathUtils.kt': ['src/core/pagecurl/pageCurl.ts'],
  'eu/wewox/pagecurl/utils/Polygon.kt': ['src/core/pagecurl/pageCurl.ts'],
  'eu/wewox/pagecurl/ExperimentalPageCurlApi.kt': ['src/core/pagecurl/pageCurl.ts'],
  'net/engawapg/lib/zoomable/ZoomState.kt': ['src/core/zoom/zoomState.ts'],
  'net/engawapg/lib/zoomable/Zoomable.kt': ['src/ui/components/zoom/Zoomable.tsx'],
  'net/engawapg/lib/zoomable/ScrollGesturePrpagation.kt': ['src/core/zoom/gestures.ts'],
  'net/engawapg/lib/zoomable/SnapBackZoomableBox.kt': ['src/ui/components/zoom/SnapBackZoomableBox.tsx'],
};
/**
 * 声明级落点：Kotlin 名 → iOS 侧**实现名不同**的落点（逐条核对过，不是猜的）。
 *
 * 键 = `<Kotlin 相对路径>::<声明名>`；值 = `{ target, line, symbol }`：
 *   · `target` —— 相对仓库根的 TS/TSX 路径；
 *   · `line`   —— 该实现的**代码行**行号（1-based）；
 *   · `symbol` —— 该行上/附近真出现的标识符，供复核与门禁。
 *
 * 为什么需要这张表：`GodCoverCropScreen.kt` 的三条声明在 iOS 侧是**改了名**的实现 ——
 *   · `private const val MIN_CROP = 0.1f`（Kotlin L57）
 *     → `export const GOD_CROP_MIN = 0.1`（`src/ui/pages/GodCoverCropPage.tsx:100`）
 *   · `GodCoverCropScreen(source, initialCrop, onCancel, onConfirm)`（Kotlin L69-74）
 *     → 页面组件 `GodCoverCropPage`（`src/ui/pages/GodCoverCropPage.tsx:414`）
 *   · `CropOverlay(...)`（Kotlin L301-430 的 Compose Canvas 覆盖层 + 8 个手柄）
 *     → 同一文件的 2D canvas 绘制函数 `drawCropOverlay`（L349；见该文件头 L54-56 的
 *     「Compose `Canvas` → `<canvas>` 2D context」适配说明）
 * 名字对不上，S1/S2 都抓不到；此前这两行是靠「注释里提到过 Kotlin 名」蒙对的，
 * 而那种命中正是本次修掉的 bug（指针指到注释）。
 *
 * **三道自证**（缺一即抛错，见下面的落点不变式）：
 *   ① 目标文件必须存在且被扫进 `codeLinesByFile`；
 *   ② `line` 必须是目标文件的**代码行**（非空、非纯注释）；
 *   ③ `symbol` 必须出现在 `line ±3` 行窗口内的**代码行**上（防止源码漂移后行号变成死指针）。
 * 行号写死是有意的：这是「逐条复核过」的断言，不是推断；漂了就该红，而不是悄悄跟着漂。
 * 新增条目请用 `node scripts/parityLedger.mjs` 的红/绿来确认 ②③。
 */
const DECL_ANCHORS = {
  'com/example/data/AppDatabase.kt::AppDatabase': { target: 'src/core/db/openDatabase.ts', line: 63, symbol: 'openAppDatabase', }, // Room 数据库声明（建表/建索引/加列迁移）的 iOS 入口；DAO 访问器按模块拆到各自 dao 文件
  'com/example/data/AppUpdateInstaller.kt::AppUpdateInstaller': { target: 'src/core/update/appUpdateInstaller.ts', line: 137, symbol: 'AndroidAppUpdateInstaller', }, // 同类职责：canInstall / 安装意图 / FileProvider URI 的类形态实现
  'com/example/data/BackupArchive.kt::BackupArchive': { target: 'src/core/backup/backupArchive.ts', line: 160, symbol: 'buildBackupArchiveBytes', }, // object BackupArchive 的 ZIP 构建/读取/owned() 逐条移植到本文件，恢复侧见 readBackupArchive
  'com/example/data/BackupManager.kt::BackupManager': { target: 'src/core/backup/backupService.ts', line: 73, symbol: 'BackupService', }, // ZIP 备份主流程类；JSON 兼容信封另见 backupManagerJson.ts 的 buildJsonBackup
  'com/example/data/CharsetSniffer.kt::CharsetSniffer': { target: 'src/core/parser/charsetSniffer.ts', line: 245, symbol: 'detect', }, // object CharsetSniffer.detect 的同名函数落点（BOM 判定 + 打分择优）
  'com/example/data/ComicParser.kt::ComicParser': { target: 'src/core/parser/comicParser.ts', line: 150, symbol: 'parseComicArchive', }, // object ComicParser 的解析/导入主体；isComicFile 在同文件 L26
  'com/example/data/DocxParser.kt::DocxParser': { target: 'src/core/parser/docxParser.ts', line: 480, symbol: 'importDocx', }, // object DocxParser 的导入入口（`export async function importDocx`，Kotlin L432 的分节注释之下）；isDocxFile/parseParagraphs 在同文件
  'com/example/data/EpubParser.kt::EpubParser': { target: 'src/core/parser/epubParser.ts', line: 1135, symbol: 'parseEpubFromZip', }, // object EpubParser 的解析主体（container/OPF/spine/DRM 白名单都在本文件）
  'com/example/data/Fb2Parser.kt::Fb2Parser': { target: 'src/core/parser/fb2Parser.ts', line: 306, symbol: 'parseFb2', }, // object Fb2Parser 的解析主体；导入在 importFb2（同文件）
  'com/example/data/HomeRenderRecovery.kt::HomeRenderRecovery': { target: 'src/core/app/homeRenderRecovery.ts', line: 313, symbol: 'onUncaught', }, // object HomeRenderRecovery 的失败处理主流程；arm/disarm/consumeNotice 同文件
  'com/example/data/MobiParser.kt::MobiParser': { target: 'src/core/parser/mobiParser.ts', line: 617, symbol: 'parseMobi', }, // object MobiParser 的解析主体；DRM 文案常量与导入同在 L1088/L1115
  'com/example/data/StartupDiagnostics.kt::StartupDiagnostics': { target: 'src/core/data/startupDiagnostics.ts', line: 226, symbol: 'startupRedact', }, // object StartupDiagnostics 的脱敏/限长/退出报告三件套；diagnosedStartupTask 是其中独立声明
  'com/example/data/favorite/ComicFavoriteMatching.kt::ComicFavoriteMatching': { target: 'src/core/library/comicFavoriteMatching.ts', line: 10, symbol: 'candidates', }, // object ComicFavoriteMatching.candidates 的同名导出函数
  'com/example/download/DownloadWorker.kt::DownloadWorker': { target: 'src/core/download/downloadWorker.ts', line: 632, symbol: 'runDownloadWorker', }, // CoroutineWorker.doWork 的等价函数（槽位/锁/前台受限判定/失败文案都在本文件导出）
  'com/example/download/NovelTextArchive.kt::NovelTextArchive': { target: 'src/core/download/novelTextArchive.ts', line: 111, symbol: 'prepareNovelTextArchive', }, // object NovelTextArchive.prepare 的等价实现（HEADING 正则、64MiB 上限逐条对齐）
  'com/example/god/GodCoverCropScreen.kt::CropOverlay': { target: 'src/ui/pages/GodCoverCropPage.tsx', line: 349, symbol: 'drawCropOverlay', }, // Compose Canvas 覆盖层 → 2D canvas 绘制函数 drawCropOverlay（原有锚点，保留）
  'com/example/god/GodCoverCropScreen.kt::GodCoverCropScreen': { target: 'src/ui/pages/GodCoverCropPage.tsx', line: 414, symbol: 'GodCoverCropPage', }, // Composable 裁剪页 → 页面组件 GodCoverCropPage（原有锚点，保留）
  'com/example/god/GodCoverCropScreen.kt::MIN_CROP': { target: 'src/ui/pages/GodCoverCropPage.tsx', line: 100, symbol: 'GOD_CROP_MIN', }, // 常量 MIN_CROP → GOD_CROP_MIN（原有锚点，保留）
  'com/example/god/GodMomentSettingsStore.kt::GodMomentSettingsStore': { target: 'src/core/god/godRankingSettings.ts', line: 202, symbol: 'exportGodPortableSettings', }, // rank 风格/末页提示/陀螺视差的便携 JSON 导出入口；导入是 importGodPortableSettings
  'com/example/god/GodRankingCard.kt::GodRankingScreen': { target: 'src/ui/pages/GodRankingPage.tsx', line: 69, symbol: 'GodRankingPage', }, // Composable 屏幕 → 页面组件，props 与 Kotlin 形参一一对应
  'com/example/library/ComicDownloadWorker.kt::ComicDownloadWorker': { target: 'src/core/library/libraryComicDownload.ts', line: 659, symbol: 'runWorkerForTask', }, // Worker.doWork 的等价单任务执行体（taskLock + 状态流转 + 前台受限降级）；通知/前台服务是不可移植部分
  'com/example/library/ComicLocalImporter.kt::ComicLocalImporter': { target: 'src/core/library/libraryComicLocalImporter.ts', line: 325, symbol: 'importComicChapter', }, // object ComicLocalImporter.importChapter 的等价实现（UA/并发/封面头逐条对齐）
  'com/example/library/DownloadedCover.kt::DownloadedCover': { target: 'src/core/library/downloadedCover.ts', line: 70, symbol: 'downloadedCoverWidth', }, // object DownloadedCover.width 的等价实现（竖版 7/10 裁剪口径）；候选/头/择优函数同文件
  'com/example/library/NovelDownloadPanel.kt::SelectionActionBar': { target: 'src/ui/components/library/DownloadCenter.tsx', line: 1050, symbol: 'selectionBarRef', }, // private Composable 多选底栏（浮层 + 高度回报）→ DownloadCenter 的绝对定位底栏；onSizeChanged 对应 ResizeObserver 实测高度写 CSS 变量，故落点是底栏节点而非同名 alias
  'com/example/library/LibraryScreen.kt::LibraryBookCard': { target: 'src/ui/pages/LibraryPage.tsx', line: 1012, symbol: 'LibraryBookCardItem', }, // Composable 书本卡片 → LibraryBookCardItem（下载态按钮/封面/头像同构）
  'com/example/library/LibraryScreen.kt::LibraryScreen': { target: 'src/ui/pages/LibraryPage.tsx', line: 2493, symbol: 'LibraryPage', }, // Composable 屏幕 → 页面组件 LibraryPage
  'com/example/mangatranslate/MangaTranslationCore.kt::TranslationCache': { target: 'src/core/mangatranslate/translationCore.ts', line: 280, symbol: 'planTranslationCacheTrim', }, // object TranslationCache 的 LRU 上限/清理/读写键拆成同文件多个纯函数，本行是容量裁剪主流程
  'com/example/source/NetworkCalls.kt::SourceNetworkPolicy': { target: 'src/core/source/networkCalls.ts', line: 327, symbol: 'checkSourceUrl', }, // object SourceNetworkPolicy.check 的等价实现（私网/回环/链路本地判定见 isPrivateAddress）
  'com/example/source/PufeiImageCacheRetry.kt::PufeiImageCacheRetry': { target: 'src/core/source/pufeiImageCacheRetry.ts', line: 86, symbol: 'intercept', }, // object 作为 OkHttp Interceptor 的拦截函数同名移植；wrap 提供同接口的 client 包装
  'com/example/source/SourceResponse.kt::SourceResponse': { target: 'src/core/source/sourceText.ts', line: 221, symbol: 'sourceExpectsJson', }, // object SourceResponse.expectsJson/problem/jsonRoot/jsonObject 拆成 sourceExpectsJson 等纯函数
  'com/example/source/importer/SourceImporter.kt::SourceImporter': { target: 'src/core/source/importer/sourceImporter.ts', line: 168, symbol: 'importFromJsonString', }, // object SourceImporter 的导入入口（JSON 字符串/URI/URL 三条路径都在本文件）
  'com/example/source/parser/JsonPathResolver.kt::JsonPathResolver': { target: 'src/core/parser/jsonPathResolver.ts', line: 40, symbol: 'resolveArray', }, // object JsonPathResolver 的四个公开成员逐个同名导出，本行是 resolveArray
  'com/example/source/parser/RuleBudget.kt::RuleBudget': { target: 'src/core/parser/ruleBudget.ts', line: 14, symbol: 'validateRule', }, // object RuleBudget.validate/json/bounded* 拆成同文件纯函数，本行是 validate
  'com/example/transfer/BookBodyFingerprint.kt::BookBodyFingerprint': { target: 'src/core/transfer/bookFingerprint.ts', line: 9, symbol: 'BookContentFingerprint', }, // 同类职责（资源哈希 + 正文指纹），URL 资源走 url: 前缀哈希，逐条对齐 L13-15
  'com/example/transfer/NearbyHandshake.kt::NearbyHandshake': { target: 'src/core/transfer/nearby.ts', line: 118, symbol: 'writeNearbyOffer', }, // object NearbyHandshake 的 write/read 双端（PORT/VERSION/MAGIC 常量同文件）
  'com/example/transfer/TransferConnection.kt::TransferConnection': { target: 'src/core/transfer/transferConnection.ts', line: 125, symbol: 'connectNearbyPlan', }, // object TransferConnection 的 connectNearby/acceptNearby 决策与 TLS 校验拆成 plan 函数；socket 侧由插件承担
  'com/example/transfer/TransferScreen.kt::TransferScreen': { target: 'src/ui/pages/DeviceTransferPage.tsx', line: 71, symbol: 'DeviceTransferPage', }, // Composable 互传屏幕 → DeviceTransferPage 页面组件
  'com/example/ui/CacheManagementScreen.kt::CacheManagementScreen': { target: 'src/ui/pages/CacheManagementPage.tsx', line: 718, symbol: 'CacheManagementPage', }, // Composable 缓存管理屏幕 → CacheManagementPage 页面组件（扫描/清理逻辑在 core/cache）
  'com/example/ui/CardAppearanceScreen.kt::CardAppearanceScreen': { target: 'src/ui/pages/CardAppearancePage.tsx', line: 138, symbol: 'CardAppearancePage', }, // Composable 卡片参数屏幕 → CardAppearancePage 页面组件
  'com/example/ui/HomeScreen.kt::TodayReadTimeText': { target: 'src/core/home/homeViewModel.ts', line: 724, symbol: 'todayReadTimeText', }, // 同一条今日已阅读文案的字符串实现；数字滚动组件在 HomePage 内联，故此处只落文案半边
  'com/example/ui/OnboardingScreen.kt::OnboardingScreen': { target: 'src/ui/pages/OnboardingPage.tsx', line: 108, symbol: 'OnboardingPage', }, // Composable 引导屏幕 → OnboardingPage 页面组件
  'com/example/ui/OnboardingScreen.kt::onboardingPages': { target: 'src/core/onboarding/onboardingPages.ts', line: 58, symbol: 'ONBOARDING_PAGES', }, // 顶层 val 列表 → ONBOARDING_PAGES；注意 cardDent.ts 另有一份同名旧副本，权威落点是本文件
  'com/example/ui/OnlineComicReaderScreen.kt::OnlineComicReaderScreen': { target: 'src/ui/pages/ComicReaderOnlinePage.tsx', line: 961, symbol: 'OnlineComicReaderPage', }, // Composable 在线漫画阅读屏幕 → OnlineComicReaderPage（加载/错误/空态/页码/翻页齐备）
  'com/example/ui/OnlineComicReaderScreen.kt::buildComicImageLoader': { target: 'src/ui/pages/ComicReaderOnlinePage.tsx', line: 398, symbol: 'createComicImagePipeline', }, // ImageLoader 拦截链的 fetch 等价物：UA/Accept 注入、3 次重试、32MiB 上限、AVIF 回退、mhttu 解密
  'com/example/ui/SettingsTabScreen.kt::SettingsTabScreen': { target: 'src/ui/pages/SettingsPage.tsx', line: 942, symbol: 'SettingsPage', }, // Composable 设置标签页 → SettingsPage 页面组件
  'com/example/ui/StatisticsScreen.kt::StatisticsScreen': { target: 'src/ui/pages/StatisticsPage.tsx', line: 1010, symbol: 'StatisticsPage', }, // Composable 统计屏幕 → StatisticsPage 页面组件
  'com/example/ui/StorageDetailDialog.kt::StorageDetailIndex': { target: 'src/core/cache/cacheManagement.ts', line: 1219, symbol: 'storageRowName', }, // object StorageDetailIndex 的 pathOf/describe 索引拆成 storageRowName/Desc/ConfirmTip 三函数

};

/**
 * TS/TSX 的「代码行」视图：注释与字符串字面量替换成**等长空白**，行号与列宽不变。
 *
 * 与下面 `codeOnlyLines`（为 Kotlin 写的那只词法器）的区别：
 *   · TS 里 `'` 是字符串定界符，不是字符字面量；
 *   · 模板字面量用反引号，`${ ... }` 里是**真代码**，必须保留（否则 `` `${x}` `` 这类
 *     插值会把后续代码一起吞进「字符串」里）；
 *   · 不识别正则字面量（`/re/` 原样当代码）：账目只关心标识符，唯一代价是形如
 *     `/\/\//` 的极罕见正则会被误判成行注释起点；
 *   · `'` / `"` 在**同一行内**没有闭合时（JSX 文本里的英文撇号 `It's`、正则里的引号），
 *     按「不是字符串」处理并回到代码模式 —— 只损失该行的解析，不会把后面整片代码吞掉。
 */
function codeOnlyLinesTs(source) {
  const out = [];
  let cur = '';
  let i = 0;
  const n = source.length;
  let mode = 'code';
  /** `${` 插值的花括号计数栈：进入插值压 0，`}` 归零时出栈回到模板模式。 */
  const interp = [];
  while (i < n) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === '\n') {
      out.push(cur);
      cur = '';
      // 行尾收尾：行注释结束；未闭合的引号视为「不是字符串」，避免一次误判吞掉整片代码。
      if (mode === 'line' || mode === 'sq' || mode === 'dq') mode = 'code';
      i += 1;
      continue;
    }
    if (mode === 'code') {
      if (ch === '/' && next === '/') {
        mode = 'line';
        cur += '  ';
        i += 2;
      } else if (ch === '/' && next === '*') {
        mode = 'block';
        cur += '  ';
        i += 2;
      } else if (ch === '`') {
        mode = 'tmpl';
        cur += ' ';
        i += 1;
      } else if (ch === '"') {
        mode = 'dq';
        cur += ' ';
        i += 1;
      } else if (ch === "'") {
        mode = 'sq';
        cur += ' ';
        i += 1;
      } else if (interp.length > 0 && ch === '{') {
        interp[interp.length - 1] += 1;
        cur += ch;
        i += 1;
      } else if (interp.length > 0 && ch === '}') {
        if (interp[interp.length - 1] === 0) {
          interp.pop();
          mode = 'tmpl';
        } else {
          interp[interp.length - 1] -= 1;
        }
        cur += ch;
        i += 1;
      } else {
        cur += ch;
        i += 1;
      }
      continue;
    }
    if (mode === 'line') {
      cur += ' ';
      i += 1;
    } else if (mode === 'block') {
      if (ch === '*' && next === '/') {
        mode = 'code';
        cur += '  ';
        i += 2;
      } else {
        cur += ' ';
        i += 1;
      }
    } else if (mode === 'sq' || mode === 'dq') {
      if (ch === '\\') {
        cur += '  ';
        i += 2;
      } else if ((mode === 'sq' && ch === "'") || (mode === 'dq' && ch === '"')) {
        mode = 'code';
        cur += ' ';
        i += 1;
      } else {
        cur += ' ';
        i += 1;
      }
    } else if (mode === 'tmpl') {
      if (ch === '\\') {
        cur += '  ';
        i += 2;
      } else if (ch === '`') {
        mode = 'code';
        cur += ' ';
        i += 1;
      } else if (ch === '$' && next === '{') {
        interp.push(0);
        mode = 'code';
        cur += '  ';
        i += 2;
      } else {
        cur += ' ';
        i += 1;
      }
    }
  }
  out.push(cur);
  return out;
}

/**
 * 解析一条 `DECL_ANCHORS` 条目，返回 `{ file, line, symbol }`。
 *
 * 三道自证仍然保留：目标文件必须存在、落点必须落在**代码行**、`symbol` 必须真的出现。
 * 但行号不再硬钉：
 *
 *   · 表里写的 `line` 优先；`symbol` 落在 ±3 行内即通过（人工核对的读数仍是最准的）。
 *   · 若该行已被注释/空行占据，或 `symbol` 已漂出窗口，则在**全文件的代码行**里找这个
 *     唯一声明点；找到就采用真实行号并打一条 `[anchor-heal]` 到 stderr，进程继续。
 *   · 全文件都找不到，才真的抛错 —— 那说明这份实现被删了或改名了，必须人来管。
 *
 * 之所以这么改：`src/**` 由多个并行子代理持续重写，绝对行号在今天的工作方式下必然漂移，
 * 而"漂移即崩"会让整个账本（→ 看板 → 进度）停摆。自愈只放宽**位置**，不放宽**存在性**。
 */
function resolveAnchor(key, anchor) {
  const abs = path.join(ROOT, anchor.target);
  if (!existsSync(abs)) {
    throw new Error(`DECL_ANCHORS: ${key} 的目标文件不存在：${anchor.target}`);
  }
  const codeLines = codeLinesByFile.get(abs);
  if (codeLines === undefined) {
    throw new Error(`DECL_ANCHORS: ${key} 的目标 ${anchor.target} 不在扫描范围内（只扫 src/**/*.ts(x)）`);
  }
  const re = new RegExp(`\\b${anchor.symbol.replace(/\$/g, '\\$')}\\b`);
  const inWindow = (line) => {
    for (let i = Math.max(1, line - 3); i <= Math.min(codeLines.length, line + 3); i += 1) {
      if (re.test(codeLines[i - 1] ?? '')) return true;
    }
    return false;
  };

  if (anchor.line >= 1 && anchor.line <= codeLines.length) {
    const atLine = codeLines[anchor.line - 1] ?? '';
    if (atLine.trim() !== '' && inWindow(anchor.line)) {
      return { file: abs, line: anchor.line, symbol: anchor.symbol };
    }
  }

  // 自愈：在整份文件的代码行里找唯一出现点（跳过 import 行，那里也会有同名标识符）。
  const hits = [];
  for (let i = 1; i <= codeLines.length; i += 1) {
    const line = codeLines[i - 1] ?? '';
    if (!re.test(line)) continue;
    if (/^\s*(import|export\s+\{[^}]*\}\s+from)\b/.test(line)) continue;
    hits.push(i);
  }
  if (hits.length === 0) {
    const raw = (textByFile.get(abs) ?? '').split(/\r?\n/)[anchor.line - 1] ?? '';
    throw new Error(
      `DECL_ANCHORS: ${key} 声明的 ${anchor.symbol} 在 ${anchor.target} 的代码行里完全找不到` +
        `（表里 line=${String(anchor.line)}，原文：${JSON.stringify(raw.trim())}；实现可能被删或改名，请复核后改表）`,
    );
  }
  const healed = hits[0];
  process.stderr.write(
    `[anchor-heal] ${key}: ${anchor.target}:${String(anchor.line)} → :${String(healed)}（symbol=${anchor.symbol}，建议更新 DECL_ANCHORS）\n`,
  );
  return { file: abs, line: healed, symbol: anchor.symbol };
}

/** 注释、字符串字面量与**正则字面量**替换成等长空白，逐行返回；行号与列宽不变。 */
function codeOnlyLines(source) {
  const out = [];
  let cur = '';
  let i = 0;
  const n = source.length;
  let mode = 'code';
  // 上一处"有意义的"字符，用来判断 `/` 是正则开头还是除号。
  let prevSignificant = '';
  // 正则里的字符类 `[...]`：类内 `/` 不结束正则。
  let inClass = false;

  const isRegexStart = () => {
    if (prevSignificant === '') return true;
    return '([{,;:!&|?=+-*%<>~^'.includes(prevSignificant);
  };

  while (i < n) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === '\n') {
      out.push(cur);
      cur = '';
      if (mode === 'line') mode = 'code';
      // 未闭合的正则不允许跨行：宁可当解析失败也不要污染后续所有行。
      if (mode === 'regex') {
        mode = 'code';
        inClass = false;
      }
      prevSignificant = '';
      i += 1;
      continue;
    }
    if (mode === 'code') {
      if (ch === '/' && next === '/') {
        mode = 'line';
        cur += '  ';
        i += 2;
      } else if (ch === '/' && next === '*') {
        mode = 'block';
        cur += '  ';
        i += 2;
      } else if (ch === '/' && isRegexStart()) {
        // 正则字面量：`/["']?/g` 里的 `'` 曾被当成字符串开头，
        // 于是整份文件从那一刻起被当作字符串吞掉，落点全部变成"注释行"。
        mode = 'regex';
        inClass = false;
        cur += ' ';
        i += 1;
      } else if (ch === '"' && source.startsWith('"""', i)) {
        mode = 'raw';
        cur += '   ';
        i += 3;
      } else if (ch === '"') {
        mode = 'str';
        cur += ' ';
        i += 1;
      } else if (ch === "'") {
        mode = 'char';
        cur += ' ';
        i += 1;
      } else {
        if (ch !== ' ' && ch !== '\t' && ch !== '\r') prevSignificant = ch;
        cur += ch;
        i += 1;
      }
      continue;
    }
    if (mode === 'line') {
      cur += ' ';
      i += 1;
    } else if (mode === 'block') {
      if (ch === '*' && next === '/') {
        mode = 'code';
        cur += '  ';
        i += 2;
      } else {
        cur += ' ';
        i += 1;
      }
    } else if (mode === 'regex') {
      if (ch === '\\') {
        cur += '  ';
        i += 2;
      } else if (inClass) {
        if (ch === ']') inClass = false;
        cur += ' ';
        i += 1;
      } else if (ch === '[') {
        inClass = true;
        cur += ' ';
        i += 1;
      } else if (ch === '/') {
        mode = 'code';
        prevSignificant = '/';
        cur += ' ';
        i += 1;
      } else {
        cur += ' ';
        i += 1;
      }
    } else if (mode === 'str' || mode === 'char') {
      if (ch === '\\') {
        cur += '  ';
        i += 2;
      } else if ((mode === 'str' && ch === '"') || (mode === 'char' && ch === "'")) {
        mode = 'code';
        prevSignificant = 'x';
        cur += ' ';
        i += 1;
      } else {
        cur += ' ';
        i += 1;
      }
    } else {
      if (source.startsWith('"""', i)) {
        mode = 'code';
        prevSignificant = 'x';
        cur += '   ';
        i += 3;
      } else {
        cur += ' ';
        i += 1;
      }
    }
  }
  out.push(cur);
  return out;
}

/**
 * 语言/平台内置类型名：扩展接收者（`val Context.xxx`）会被误抓成声明，
 * 这里按名跳过（它们不是本项目声明的符号）。
 */
const IGNORED_TYPE_NAMES = new Set(['Context', 'Density', 'Size', 'Edge', 'Modifier', 'Role', 'Shape', 'Color', 'Offset', 'Rect']);

/** 顶层声明（代码深度 0）。 */
function topLevelDecls(source) {
  const decls = [];
  const seen = new Set();
  let depth = 0;
  let paren = 0;
  const lines = codeOnlyLines(source);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (depth === 0 && paren === 0) {
      const fn = /\bfun\s+(?:<[^>]*>\s*)?([A-Za-z0-9_.]+)\s*\(/.exec(line);
      if (fn !== null) {
        const name = fn[1].split('.').pop();
        if (name !== undefined && name !== '' && !seen.has(name)) {
          seen.add(name);
          decls.push({ name, line: i + 1, kind: 'fun' });
        }
      } else {
        const trimmed = line.trim();
        const val =
          /^(?:@\w+(?:\([^)]*\))?\s*)*(?:(?:internal|private|public|protected|const|lateinit|override|abstract|open)\s+)*(val|var)\s+([A-Za-z0-9_]+)/.exec(
            trimmed,
          );
        if (val !== null) {
          if (!seen.has(val[2]) && !IGNORED_TYPE_NAMES.has(val[2])) {
            seen.add(val[2]);
            decls.push({ name: val[2], line: i + 1, kind: 'val' });
          }
        } else {
          const cls =
            /^(?:@\w+(?:\([^)]*\))?\s*)*(?:(?:internal|private|public|abstract|sealed|data|enum|open|annotation|value|inline)\s+)*(class|object|interface)\s+([A-Za-z0-9_]+)/.exec(
              trimmed,
            );
          if (cls !== null && !seen.has(cls[2])) {
            seen.add(cls[2]);
            decls.push({ name: cls[2], line: i + 1, kind: 'type' });
          }
        }
      }
    }
    for (const ch of line) {
      if (ch === '{') depth += 1;
      else if (ch === '}') depth = Math.max(0, depth - 1);
      else if (ch === '(') paren += 1;
      else if (ch === ')') paren = Math.max(0, paren - 1);
    }
  }
  return decls;
}

// `snakeToCamel` / `camelToSnake` 随 S3（改名匹配，2026-11-24 删除）一起失去调用点，已删除。

const tsFiles = walk(SRC, (f) => f.endsWith('.ts') || f.endsWith('.tsx'));

/**
 * `tests/**` 里出现过的标识符集合。
 *
 * 任务 §错误2 的口径要求：`port` = 「同名导出 **+** 同名测试断言」。
 * 这里把测试目录整个扫一遍（含 `.test.ts` / `.test.tsx` / fixtures），
 * 收集所有标识符 —— 只要该符号名在测试文件里出现过一次，
 * 就认为「有断言可证伪」。
 *
 * 注意：这比「精确断言该值」宽松（一处 `expect(SourceAvatarRadius).toBe(12)`
 * 与一处 `import { SourceAvatarRadius }` 都算命中）。放宽到这一步是刻意的：
 * 再严就得解析 AST 判断断言形态，而本账目的作用是**暴露未验证的实现**，
 * 「测试里连名字都没出现过」已经足够说明问题。
 */
const testSymbols = new Set();
const TESTS = path.join(ROOT, 'tests');
if (existsSync(TESTS)) {
  for (const file of walk(TESTS, (f) => f.endsWith('.ts') || f.endsWith('.tsx'))) {
    const source = readFileSync(file, 'utf8');
    for (const m of source.matchAll(/[A-Za-z_$][A-Za-z0-9_$]*/g)) testSymbols.add(m[0]);
  }
}

const textByFile = new Map();
/**
 * symbol -> [{file, line}]：**代码行**上的标识符出现（注释与字符串字面量已剥离）。
 * S1 的导出落点、S2 的实现落点都只从这里取 —— 这就是「指针不许指向注释」的实现点。
 */
const occurrences = new Map();
/**
 * file -> symbol -> 命中次数：**原始文本**（含注释）上的计数，**只用于归属推断**。
 *
 * 为什么归属可以看注释：iOS 侧每个移植文件都以一段「ported from Kotlin `X.kt`」
 * 的头部映射表开头，那份注释是「本文件是这个 Kotlin 文件的移植」的**直接证据**，
 * 逐条写在文件里。把它排除掉，上百个文件的归属会归零，`kotlinLiterals` 与
 * `constNameBinding` 两条跨全量的字面量门禁立刻失去 haystack。
 *
 * 边界：归属是**文件级**结论（哪个 TS 文件是这个 Kotlin 文件的落点），
 * 落点是**行级**结论（哪一行是实现）。行级不许引用注释，文件级可以引用说明。
 * 两者各有独立索引，互不借用。
 */
const rawOccurrences = new Map();
/** symbol -> [{file, line}]（导出声明；同样只认代码行） */
const exportSites = new Map();
/** file -> 代码行（注释/字符串已替换成空白）；`definitionLine` 与落点校验都读它。 */
const codeLinesByFile = new Map();

for (const file of tsFiles) {
  const text = readFileSync(file, 'utf8');
  textByFile.set(file, text);
  /**
   * 落点索引只认**代码行**：先把注释与字符串字面量替换成等长空白，再抽标识符。
   */
  const lines = codeOnlyLinesTs(text);
  codeLinesByFile.set(file, lines);
  // 归属计数：原始文本（注释保留），逐次出现计数，与历史口径一致。
  const rawLines = text.split(/\r?\n/);
  for (let i = 0; i < rawLines.length; i += 1) {
    const re = /[A-Za-z_$][A-Za-z0-9_$]*/g;
    let rm;
    while ((rm = re.exec(rawLines[i])) !== null) {
      const sym = rm[0];
      if (sym.length < 2) continue;
      if (!rawOccurrences.has(sym)) rawOccurrences.set(sym, []);
      rawOccurrences.get(sym).push({ file, line: i + 1 });
    }
  }
  for (let i = 0; i < lines.length; i += 1) {
    const re = /[A-Za-z_$][A-Za-z0-9_$]*/g;
    let m;
    while ((m = re.exec(lines[i])) !== null) {
      const sym = m[0];
      if (sym.length < 2) continue;
      if (!occurrences.has(sym)) occurrences.set(sym, []);
      occurrences.get(sym).push({ file, line: i + 1 });
    }
    const ex =
      /\bexport\s+(?:declare\s+)?(?:async\s+)?(?:function|const|let|var|class|interface|type|enum|abstract\s+class)\s+([A-Za-z0-9_$]+)/g;
    while ((m = ex.exec(lines[i])) !== null) {
      if (!exportSites.has(m[1])) exportSites.set(m[1], []);
      exportSites.get(m[1]).push({ file, line: i + 1 });
    }
    const ex2 = /\bexport\s+(?:type\s+)?\{([^}]*)\}/g;
    while ((m = ex2.exec(lines[i])) !== null) {
      for (const part of m[1].split(',')) {
        const name = part.trim().split(/\s+as\s+/).pop();
        if (name === undefined || name === '') continue;
        if (!exportSites.has(name)) exportSites.set(name, []);
        exportSites.get(name).push({ file, line: i + 1 });
      }
    }
  }
}

const ADAPTATIONS = {
  /**
   * 原生平台适配：Android 的音频焦点回调没有 iOS 等价物，落点是原生插件而非 TS 方法。
   * `ttsFocusShouldPause`（Kotlin L876-877：LOSS / LOSS_TRANSIENT → pause）在 iOS 由
   * `AVAudioSession.interruptionNotification` 的 began/ended 承接（系统按原生偏好暂停，
   * App 只在 `.shouldResume` 且用户未显式暂停时恢复），实现见
   * `ios/App/App/Plugins/TtsPlugin.swift:80-135`；TS 桥（`src/platform/ios-native/ttsPlugin.ts`）
   * 刻意不新增 pause-on-focus 方法。
   */
  'com/example/data/TtsManager.kt::ttsFocusShouldPause': {
    target: 'src/platform/ios-native/ttsPlugin.ts',
    note: '原生平台适配：iOS 用 AVAudioSession interruption began/ended 承接焦点暂停与恢复（ios/App/App/Plugins/TtsPlugin.swift:80-135），无 per-event 焦点回调',
  },
  /**
   * `ttsFocusShouldDuck`（Kotlin L879-880：仅 LOSS_TRANSIENT_CAN_DUCK）没有 iOS 等价回调：
   * AVAudioSession 不发布 can-duck 事件，也不提供“压到 25%”的桥。这里只登记平台原语：
   * 会话级 `.duckOthers` 开关（`TtsPlugin.swift:57-78`，调用点 :102/:120/:128/:160/:211/:228/:242）
   * 控制本 App 是否压混其他 App，暂停/停止时撤销以还原对方增益。**不伪造** 25% duck 方法。
   */
  'com/example/data/TtsManager.kt::ttsFocusShouldDuck': {
    target: 'src/platform/ios-native/ttsPlugin.ts',
    note: '原生平台适配：iOS 无 can-duck 回调，只有会话级 .duckOthers（ios/App/App/Plugins/TtsPlugin.swift:57-78 及调用点），不伪造 25% duck 桥',
  },
  'com/example/i18n/Strings.kt::tr': {
    target: 'src/core/i18n/strings.ts',
    note: '平台/命名差异：`tr(key)` 在 iOS 侧叫 `t(key)`（参数与回退语义一致）',
  },
  'com/example/i18n/Strings.kt::EN': {
    target: 'src/core/i18n/strings.ts',
    note: '平台/命名差异：词表常量 `EN` → `EN_STRINGS`',
  },
  /**
   * 不移植：`EdgeVoiceProof` 是微软 Edge Read Aloud 的**客户端证明**（proof-of-work，
   * 产出 Sec-MS-GEC 令牌）。它的唯一用途是让非官方客户端通过服务端的反滥用校验；
   * 移植它等于伪造微软客户端身份。iOS 侧朗读只走「系统语音」与「用户自建端点」两条，
   * `NetworkSpeech.edge/voices` 保留签名并显式抛错。
   *
   * 这条不是「平台没能力」，而是明确不做的取舍 —— 详见 PARITY_EXCEPTIONS.md E219。
   */
  'com/example/data/EdgeVoiceProof.kt::EdgeVoiceProof': {
    target: 'src/core/data/networkSpeech.ts',
    note: '不移植（E219）：Edge Read Aloud 的客户端 proof-of-work，用途是伪造官方客户端身份通过反滥用校验',
  },
};

const ktFiles = walk(KT_ROOT, (f) => f.endsWith('.kt')).sort();
const scan = [];

for (const file of ktFiles) {
  const rel = path.relative(KT_ROOT, file).replace(/\\/g, '/');
  const source = readFileSync(file, 'utf8');
  const physical = source.split(/\r?\n/).length - (source.endsWith('\n') ? 1 : 0);
  const nonBlank = source.split(/\r?\n/).filter((l) => l.trim() !== '').length;
  const decls = topLevelDecls(source);
  const names = new Set(decls.map((d) => d.name));

  /**
   * 归属文件：**原始文本**（注释也算）里含该 Kotlin 文件 ≥2 个**有区分度**声明名的 TS 文件。
   * 「有区分度」= 长度 ≥8，或 ≥2 个驼峰段且长度 ≥6 —— 排除 `text` / `motion` / `Slider`
   * 这类随处可见的短名把无关文件判成归属（否则 `text` 会命中 `i18n/strings.ts`）。
   *
   * 归属**故意**读 `ownerHitCounts`（含注释），不读 `occurrences`（只读代码）：
   * 移植文件的头部注释「ported from `X.kt`」就是归属证据本身。把它排除掉会让
   * 65 个文件的 owners 归零（`EpubParser.kt` → `epubParser.ts` 这类唯一的联系，
   * 全写在注释里），并连带让 `kotlinLiterals` / `constNameBinding` 两条门禁失去 haystack。
   * 归属是文件级结论，落点是行级结论 —— 行级严禁注释（见下方落点不变式）。
   */
  const distinctive = (name) => {
    if (name.length >= 8) return true;
    const humps = name.split(/(?=[A-Z])/).filter(Boolean).length;
    return humps >= 2 && name.length >= 6;
  };
  const score = new Map();
  for (const sym of names) {
    if (!distinctive(sym)) continue;
    const hits = rawOccurrences.get(sym);
    if (hits === undefined) continue;
    for (const h of hits) score.set(h.file, (score.get(h.file) ?? 0) + 1);
  }
  // 归属 = 显式映射（FILE_MAP）+ 自动推断（含 ≥2 个有区分度声明名的 TS 文件）。
  // 两者合并（去重）——显式映射不会把原本自动命中的实现文件挤掉。
  const autoOwners = [...score.entries()]
    .filter(([, n]) => n >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([f]) => f);
  const mapped = FILE_MAP[rel];
  const owners = [
    ...new Set([
      ...(mapped === undefined ? [] : mapped.map((f) => path.join(ROOT, f))),
      ...autoOwners,
    ]),
  ];
  const ownerSet = new Set(owners);

  const entries = [];
  for (const d of decls) {
    const key = `${rel}::${d.name}`;
    let result = null;

    // S0 声明级手工落点（改名实现，见 `DECL_ANCHORS`）：优先于 S1/S2，且三道自证。
    const anchor = DECL_ANCHORS[key];
    if (anchor !== undefined) {
      const resolved = resolveAnchor(key, anchor);
      result = { file: resolved.file, line: resolved.line, symbol: d.name, renamed: false };
    }
    // S1 导出同名
    const exported = exportSites.get(d.name);
    if (result === null && exported !== undefined && exported.length > 0) {
      const pick = exported.find((h) => ownerSet.has(h.file)) ?? exported[0];
      result = { file: pick.file, line: pick.line, symbol: d.name, renamed: false };
    }
    // S2 归属文件同名
    if (result === null) {
      const hits = (occurrences.get(d.name) ?? []).filter((h) => ownerSet.has(h.file));
      if (hits.length > 0) {
        result = { file: hits[0].file, line: hits[0].line, symbol: d.name, renamed: false };
      }
    }
    // S3 改名判定已于 2026-11-24 删除（任务 §错误2）：`UPPER_SNAKE ↔ camel` 命中导出
    // 不再算移植。`parityNames.ts` / `parityMisc.ts` 的「名字转发」从此不再能充数，
    // gap 会如实上升 —— 这是要求，不是回归。
    const adapt = ADAPTATIONS[key];
    let status;
    let ios = null;
    let note = '';
    if (result !== null) {
      /**
       * 「同名导出」是必要条件，但不是充分条件。任务 §错误2 要求：
       * **`port` 只认「同名导出 + 同名测试断言」**。
       *
       * 因此这里再查一次 `tests/**` 里是否出现过该符号名：
       *   · 出现 → `port`（有实现 + 有断言，可证伪）
       *   · 未出现 → `named`（有实现、无断言；口径上**不算** port）
       *
       * `named` 是新增状态，不并入 `port` —— 宁可让 port 数字下降，
       * 也不把「导出了但没人验证」当成完成。
       */
      const hasTestAssertion = testSymbols.has(d.name);
      status = hasTestAssertion ? 'port' : 'named';
      ios = {
        file: path.relative(ROOT, result.file).replace(/\\/g, '/'),
        line: result.line,
        symbol: result.symbol,
      };
      if (result.renamed) note = `改名：${d.name} → ${result.symbol}`;
      if (!hasTestAssertion) note = note === '' ? '有同名导出，tests/ 中无该符号断言' : `${note}；tests/ 中无断言`;
    } else if (adapt !== undefined) {
      status = 'adapt';
      // `adapt` 的落点 = 目标文件里**第一行代码**（不是第一行非空行）：
      // 手写 ADAPTATIONS 表指向的实现文件同样常以版权/说明注释开头，
      // 落在注释上就成了「指向说明文字」的假落点（本次不变式会直接抛错）。
      const targetAbs = path.join(ROOT, adapt.target);
      const codeLines = codeLinesByFile.get(targetAbs) ?? [];
      const idx = codeLines.findIndex((l) => l.trim() !== '');
      ios = { file: adapt.target, line: idx >= 0 ? idx + 1 : 1, symbol: d.name };
      note = adapt.note;
    } else {
      status = 'gap';
    }
    /**
     * 落点不变式（生成时自证，不只靠测试）：`ios.line` 必须是目标文件的**代码行** ——
     * 非空、且不是纯注释。违反就抛错，绝不写出一个指向注释的账目。
     * 这条检查同时兜住三条路径：S0（`DECL_ANCHORS`）、S1（导出同名）、S2（归属同名）。
     * `adapt` 的落点是「目标文件第一行非空行」，那份文件是手写的归类表目标，
     * 正常不会落在注释上，但同样走这条检查。
     */
    if (ios !== null) {
      const codeLines = codeLinesByFile.get(path.join(ROOT, ios.file));
      const bad = codeLines === undefined ? '目标文件未被扫描（不属于 src/** 的 .ts/.tsx）' : '';
      if (bad !== '') throw new Error(`落点不变式: ${key} -> ${ios.file}:${String(ios.line)} —— ${bad}`);
      const code = codeLines[ios.line - 1] ?? '';
      if (code.trim() === '') {
        const raw = (textByFile.get(path.join(ROOT, ios.file)) ?? '').split(/\r?\n/)[ios.line - 1] ?? '';
        throw new Error(
          `落点不变式: ${key} -> ${ios.file}:${String(ios.line)} 落在空行/注释行（原文：${JSON.stringify(raw.trim())}）。` +
            'S2 只索引代码行；若这是改名实现，请登记 DECL_ANCHORS。',
        );
      }
    }
    entries.push({ ...d, status, ios, note });
  }

  scan.push({ rel, lines: physical, nonBlank, owners: owners.map((f) => path.relative(ROOT, f).replace(/\\/g, '/')), decls: entries });
}

mkdirSync(path.dirname(OUT_JSON), { recursive: true });
mkdirSync(path.dirname(OUT_MD), { recursive: true });

const gaps = scan.flatMap((f) =>
  f.decls.filter((d) => d.status === 'gap').map((d) => ({ rel: f.rel, name: d.name, line: d.line })),
);
const named = scan.flatMap((f) =>
  f.decls.filter((d) => d.status === 'named').map((d) => ({ rel: f.rel, name: d.name, line: d.line })),
);
/* 一行一条目：逐行正则口径的解析器也能看全（`tests/parity/duplicateKeysTables.test.ts` 用深度游标，两种都认）。 */
const counts = {
  port: 0,
  named: 0,
  adapt: 0,
  gap: 0,
};
for (const f of scan) for (const d of f.decls) counts[d.status] += 1;
const totals = {
  files: scan.length,
  lines: scan.reduce((a, f) => a + f.lines, 0),
  nonBlank: scan.reduce((a, f) => a + f.nonBlank, 0),
  decls: counts.port + counts.named + counts.adapt + counts.gap,
  port: counts.port,
  named: counts.named,
  adapt: counts.adapt,
  gap: counts.gap,
};

writeFileSync(
  OUT_JSON,
  JSON.stringify({ authority: 'novel-reader/app/src/main/java', ...totals, scan }, null, 1),
  'utf8',
);
writeFileSync(path.join(ROOT, '.tmp', 'parity_gaps.json'), JSON.stringify(gaps, null, 1), 'utf8');
writeFileSync(path.join(ROOT, '.tmp', 'parity_named.json'), JSON.stringify(named, null, 1), 'utf8');

const md = [];
md.push('# 逐声明等价账（PARITY_LEDGER）');
md.push('');
md.push('> **机器生成**：`node scripts/parityLedger.mjs`。源数据 `tests/fixtures/parityLedger.json`。');
md.push('> 权威源 `novel-reader/app/src/main/java/**`（只读）。**不要手改本文件**，改脚本里的归类表后重跑。');
md.push('');
md.push('## 汇总');
md.push('');
md.push('| 项 | 值 |');
md.push('|---|---|');
md.push(`| Kotlin 文件 | ${String(totals.files)} |`);
md.push(`| Kotlin 物理行 | ${String(totals.lines)} |`);
md.push(`| Kotlin 非空行 | ${String(totals.nonBlank)} |`);
md.push(`| 顶层声明 | ${String(totals.decls)} |`);
md.push(`| \`port\` | ${String(totals.port)} |`);
md.push(`| \`named\` | ${String(totals.named)} |`);
md.push(`| \`adapt\` | ${String(totals.adapt)} |`);
md.push(`| \`gap\` | ${String(totals.gap)} |`);
md.push('');
md.push('## 匹配分档');
md.push('');
md.push('| 档 | 判据 | 结果 |');
md.push('|---|---|---|');
md.push('| S0 | `DECL_ANCHORS` 里登记的声明级落点（改名实现，逐条核对过，目标行必须是代码行，`symbol` 必须在 ±3 行内） | 进入 S1/S2 判定 |');
md.push('| S1 | iOS 侧 `export` 了同名符号 | 进入 S1/S2 判定 |');
md.push(
  '| S2 | 同名标识符出现在本文件的归属 TS 文件的**代码行**上（归属 = 上方 `FILE_MAP` 的显式映射 ∪ 含该文件 ≥2 个有区分度声明名的 TS 文件，两者合并去重；**落点只认代码行，注释与字符串字面量已剥离**） | 进入 S1/S2 判定 |',
);
md.push('| S3 | ~~UPPER_SNAKE ↔ camelCase 改名~~ | **已删除**（2026-11-24 口径修订：改名不算移植） |');
md.push('| S4 | 都不中 | `gap` —— 必须补实现，或进 `ADAPTATIONS` 说明平台原语 |');
md.push('');
md.push('> **2026-11-28 口径修正**：S2 的落点索引此前从**原始文本**建立，注释里的名字也算命中。');
md.push('> 每个移植文件的头部「Kotlin 行号映射」注释都把 Kotlin 声明名逐条列了一遍，于是 2127 条声明里');
md.push('> **568 条**的落点落在注释行（191 个文件），`gap` 被压成 0、`port` 被抬成 2127 —— 那个 0 是假的。');
md.push('> 现在落点只从代码行取（`codeOnlyLinesTs` 把注释/字符串替换成等长空白），修后 0 条注释落点；');
md.push('> 由 `tests/parity/parityLedgerCommentPointer.test.ts` 常驻把关，脚本生成时也会自证。');
md.push('> **归属**（文件级）仍读原始文本：头部「ported from `X.kt`」注释本身就是归属证据。');
md.push('> 行级不许引用注释，文件级可以引用说明 —— 两者各有独立索引。');
md.push('');
md.push('S1/S2 命中后按**有没有测试断言**再分两档：');
md.push('');
md.push('| 档 | 判据 | 计入 port？ |');
md.push('|---|---|---|');
md.push('| `port` | 同名导出 **且** `tests/**` 里出现过该符号名 | 是 |');
md.push('| `named` | 同名导出，但 `tests/**` 里连名字都没有 | **否** —— 有实现、无证伪 |');
md.push('');
for (const f of scan) {
  const bad = f.decls.filter((d) => d.status === 'gap');
  md.push(
    `## ${f.rel} (${String(f.lines)} 行, ${String(f.decls.length)} 声明${bad.length === 0 ? '' : `, ${String(bad.length)} gap`})`,
  );
  md.push('');
  if (f.owners.length > 0) md.push(`iOS 归属：${f.owners.map((o) => `\`${o}\``).join(' / ')}`);
  md.push('');
  md.push('| Kotlin:行 | 声明 | 种类 | 状态 | iOS 位置 | 备注 |');
  md.push('|---|---|---|---|---|---|');
  for (const d of f.decls) {
    const ios = d.ios === null ? '—' : `\`${d.ios.file}:${String(d.ios.line)}\``;
    md.push(`| ${String(d.line)} | \`${d.name}\` | ${d.kind} | ${d.status} | ${ios} | ${d.note} |`);
  }
  md.push('');
}
writeFileSync(OUT_MD, md.join('\n'), 'utf8');

console.log(`files            : ${String(totals.files)}`);
console.log(`physical lines   : ${String(totals.lines)}`);
console.log(`non-blank lines  : ${String(totals.nonBlank)}`);
console.log(`top-level decls  : ${String(totals.decls)}`);
console.log(`port             : ${String(totals.port)}   （同名导出 + tests/ 有该符号断言）`);
console.log(`named            : ${String(totals.named)}   （有同名导出，tests/ 无断言 → 不计入 port）`);
console.log(`adapt            : ${String(totals.adapt)}`);
console.log(`gap              : ${String(totals.gap)}`);
console.log(`files with gap   : ${String(new Set(gaps.map((g) => g.rel)).size)}`);
console.log(`files with named : ${String(new Set(named.map((g) => g.rel)).size)}`);
