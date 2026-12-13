import { PrivacyManageOverlay as ActualManageOverlay } from '@ui/components/privacy/PrivacyWindows';
import { PrivacyPinOverlay as ActualPinOverlay } from '@ui/components/privacy/PrivacyWindows';
import { getPrivacyService } from '@platform/privacyRuntime';
import { CategoryProtectionRemovalOverlay, protectCategory } from '@ui/components/privacy/CategoryProtection';
/**
 * Settings page — EXTEND pass over Android `ui/SettingsTabScreen.kt`
 * (1691 lines total / 1615 non-blank / 1528 code).
 *
 * The 1845-line `SettingsPage.tsx` that predates this pass already covered the bulk of
 * the card list. This pass closes the remaining gaps against the Kotlin, verbatim:
 * the restore-backup confirm dialog, the whole 检查更新 block inside the About card,
 * the 新建分类 dialog, the back `leading` button, `onAdultSourcesChange`,
 * `onOpenSourceManager`, `extraBottomPadding`, `focusGodSettings`, the shared
 * `cardTweaksState`, and the `CardTweakSlider` drag/bubble two-state animation.
 *
 * Every composable parameter of `SettingsTabScreen` (L89–133) and where it lands here:
 *   prefs                     → `SettingsRepository` (created by `createServices()`)
 *   backupManager             → `BackupService`
 *   categories                → `useAppStore(s => s.categories)`
 *   onAddCategory             → props.onAddCategory (optional; store insert by default)
 *   onBack                    → props.onBack → the `leading` button (L332–343)
 *   onOpenSourceManager       → props.onOpenSourceManager (the help sheet's 书源管理 row)
 *   extraBottomPadding        → props.extraBottomPadding (px on `.settings-list`)
 *   autoNightModeVal / onAutoNightModeChange   → local state + `auto_night_mode`
 *   blueLightFilterVal / onBlueLightFilterChange → local state + `blue_light_filter`
 *   blueLightAlphaVal / onBlueLightAlphaChange   → local state + `blue_light_alpha`
 *   colorPrimaryIndexVal / colorSecondaryIndexVal → `useAppStore` primary/secondary
 *   onColorThemeChange        → `setPrimaryIndex` / `setSecondaryIndex` + persist
 *   onAdultSourcesChange      → props.onAdultSourcesChange (L735)
 *   orientationLockVal / onOrientationLockChange → local state + `screen_orientation_lock`
 *   hapticsEnabledVal / onHapticsChange           → `useAppStore` 的 `hapticsEnabled` /
 *                                                   `setHapticsEnabled`（**不是**本页 state：
 *                                                   Kotlin 那 14 个 `remember` 里没有它，
 *                                                   L113-114 是 MainActivity 注入的
 *                                                   `viewModel.hapticsEnabled` +
 *                                                   `viewModel.updateHapticsEnabled`，
 *                                                   同一个值还驱动 `HapticsGate.enabled` 与
 *                                                   `LocalHapticsEnabled`）
 *   renderQualityVal / onRenderQualityChange      → local state + `render_quality`
 *   cardTweaksState            → props.sharedCardTweaks / props.onSharedCardTweaksChange
 *   godSettings / onOpenGodRanking → `<GodSettingsSection />` (already owned elsewhere)
 *   focusGodSettings           → props.focusGodSettings → the GodStyleSettingsJump beacon
 *   privacyModeEnabled + the five `suspend` privacy callbacks → local stand-ins
 *   incognitoBrowsingEnabled / favoritesProtected + setters → local state + persist
 *
 * FULL-LINE MAP (Kotlin line → this file):
 *   1–85    package + imports → the file header + the injected interfaces below.
 *   86      `@OptIn(ExperimentalMaterial3Api::class)` → SKIPPED (Compose opt-in marker).
 *   87–133  the composable signature → `SettingsPageProps` + `SettingsPage`.
 *   134–142 `LocalContext` / `rememberCoroutineScope` / `updateChecker` /
 *            `appUpdate.state.collectAsStateWithLifecycle()` / `backupBusy` / `restoreUri`
 *          → the injected `SettingsUpdateIo` + `backupBusy` + `restoreFile` state.
 *   143–159 the `CreateDocument("application/zip")` export launcher → the `导出备份`
 *            button calling `BackupService.exportBackup()`.
 *   160–162 the `OpenDocument()` import launcher → a hidden `<input type="file">` that
 *            sets `restoreFile` (which opens the confirm dialog).
 *   163–198 the restore `AlertDialog` → `<RestoreBackupDialog/>`.
 *   200–222 the 14 `remember { mutableStateOf }` fields → the same `useState` calls.
 *   224–234 the privacy-mode window state (7 flags + `changePinOld` + the optimistic
 *            `privacySwitchPending`) → same.
 *   236–244 `showCardPanel` + `updateCardTweaks()` (write prefs → read back the coerced
 *            truth into the shared state) → `updateCardTweaks()`.
 *   246–274 `posterLauncher` → the hidden poster `<input type="file">`.
 *   276–308 `bgLauncher` → the hidden background `<input type="file">`.
 *   310–317 the root `Box` + `LocalAppBackgroundActive` branch → `.settings-page`.
 *   319     `rememberLazyListState()` → the document scroll container.
 *   324–328 `LaunchedEffect(focusGodSettings)` + `godIndex = 14 + showAdultSourceCard`
 *          → props.focusGodSettings → `setGodStyleSettingsJumpPending(true)`.
 *   329–330 `scrollTiltSource()` + `rememberHeaderCollapsedSource(...)` → SKIPPED
 *            (see "SKIPPED LINES" below).
 *   331–343 `settingsLeading` → the `leading` prop of `TabScreenHeader`.
 *   344–356 `Scaffold` (containerColor = Transparent, the `AnimatedVisibility` glass host)
 *          → the `.settings-page` wrapper.
 *   357–366 `Box(TopCenter)` + `LazyColumn(widthIn(max = 720.dp), contentPadding
 *            start/top/end 16.dp, bottom 16.dp + extraBottomPadding, spacedBy(16.dp))`
 *          → `.settings-list` (max-width 720px is on `.settings-page`).
 *   369–450 开屏海报设置 card → unchanged.
 *   452–591 软件背景设置 card → unchanged.
 *   593–707 外观与主题 card → unchanged.
 *   709–743 高级内容 (the 6-tap easter egg) → unchanged + `onAdultSourcesChange(it)`.
 *   745–777 屏幕方向 card → unchanged.
 *   779–810 画面与性能 card → unchanged.
 *   812–848 触控反馈 card → unchanged.
 *   850–964 自定义卡片参数 card → unchanged; `CardTweakSlider` now animates (L1628–1691).
 *   966–994 翻页效果 card → unchanged.
 *   996–1005 `GodSettingsSection` item → `<GodSettingsSection />`.
 *   1007–1182 护眼与提醒 card → unchanged.
 *   1184–1254 隐私与安全 card → unchanged + the `AnimatedContent` two-state tail.
 *   1256–1283 存储管理 entry row → unchanged.
 *   1285–1299 数据备份 header + card → unchanged + the restore confirm dialog.
 *   1301–1339 帮助手册 entry row → unchanged; `onOpenSourceManager` is now a prop.
 *   1341–1435 the About card → RESTORED: 检查更新 / `updateMessage` / GitHub 发布页 /
 *            the `appUpdateState` button row / the 10.sp hint.
 *   1440–1443 `CacheManagementScreen(onBack)` → SKIPPED (separate module, already ported).
 *   1445–1451 `LibraryHelpBottomSheet` → SKIPPED (separate module); the stub keeps
 *            `onOpenSourceManager` wired.
 *   1453–1463 `CustomMinutesDialog` → unchanged.
 *   1465–1502 the 新建分类 `AlertDialog` → `<AddCategoryDialog/>`.
 *   1504–1601 the five privacy overlays → the existing local stand-ins, unchanged.
 *   1604–1620 `SettingsSectionHeader` → unchanged + the colour corrected to
 *            `adaptiveTitleColor().copy(alpha = 0.62f)` (see settings.css).
 *   1622–1691 `CardTweakSlider` → the drag/bubble two-state animation now implemented.
 *
 * SKIPPED LINES (every one, with the reason):
 *   L86    `@OptIn(ExperimentalMaterial3Api::class)` — Compose opt-in marker, no TS analogue.
 *   L138   `GithubUpdateChecker(context.applicationContext)` — OkHttp + JSONObject +
 *          `SystemProxyResolver`. Not implemented here: declared on `SettingsUpdateIo`.
 *          (The checker's verdict strings live in `data/GithubUpdateChecker.kt`, a file
 *          outside Module A, so they are not part of this line map.)
 *   L139–140 `AppUpdateManager.get(context)` + `appUpdate.state.collectAsStateWithLifecycle()`
 *          — APK download/verify/install via `PackageManager`. Declared on
 *          `SettingsUpdateIo` (`appUpdateState` / `onAppUpdateState` / `offer` /
 *          `showAppUpdateSheet`); the default impl reports "no update available".
 *   L143–159 the export launcher body — `java.io.File(cacheDir, "backup_${UUID}.zip")`,
 *          `contentResolver.openOutputStream(uri)`, `Dispatchers.IO`, the `64*1024`
 *          `copyTo` buffer, `finally { temp.delete(); backupBusy = false }`.
 *          2026-11 修订（Android 1.6.13）：`BackupManager.exportArchive` /
 *          `importArchive` 与 `TransferScreen` 的本地备份都改走 `PortableArchive`，
 *          因此 iOS 原生调用的是同一条流式管线 —— `exportNativeArchive`（行/资源
 *          不整包进 JS）→ `ReaderDocuments.shareTransfer` 保存为 `.ciallo`，导入走
 *          `ReaderDocuments.pickTransfer` → `NativePortableArchivePort.inspect`
 *          （原生解包 + 清单/行/父关联校验）→ `importNativeArchive(..., 'REPLACE')`。
 *          旧 JSON 信封仍由 `BackupService.importBackup` 处理（`恢复旧版 JSON`），
 *          浏览器预览也保持既有 JSON / ZIP 兜底；`.ciallo` 在没有原生桥时明确报
 *          不支持，不再静默送错入口。
 *   L160–162 `ActivityResultContracts.OpenDocument()` with
 *          `arrayOf("application/zip","application/octet-stream")` → 原生
 *          `ReaderDocuments.pickTransfer`（只复制到私有 `transfer/` 并回传路径/摘要）
 *          或浏览器隐藏 `<input type="file">`。
 *   L167–195 the restore body — the manual `ByteArray(64*1024)` read loop,
 *          `require(total <= 4L*1024*1024*1024) { "备份文件过大" }`,
 *          `check(backupManager.restoreBackupArchive(temp)) { "备份恢复失败" }`.
 *          便携归档路径：4 GiB / 单条目 512 MiB / 4.7 万条目上限由原生解包执行
 *          （`TransferZip`），TS 侧只持有预览元数据；旧 JSON 路径仍按 `File.size`
 *          重实现 4 GiB 闸门。
 *   L172    `context.contentResolver.openInputStream(uri) ?: error("无法打开备份")`
 *          — no `contentResolver` on the web. The `<input type="file">` either yields a
 *          `File` or yields nothing at all, so this branch cannot fail; the string is
 *          kept in the catch arms for parity.
 *   L184–190 `restoreUri = null` + `AppToast("恢复完成")` + the relaunch intent
 *          (`FLAG_ACTIVITY_NEW_TASK or FLAG_ACTIVITY_CLEAR_TASK`) → `restoreFile = null`,
 *          `showToast('恢复完成')`, `relaunchAfterRestore()`（端口 + iOS WebView 重载）。
 *   L187–190 `context.packageManager.getLaunchIntentForPackage(...)` — Android-only.
 *   L246–274 `posterLauncher` body — copying the picked stream into
 *          `filesDir/custom_poster_${System.currentTimeMillis()}.jpg` and deleting the
 *          previous `custom_poster*` file (the fresh-name fix for Coil's stale-URI cache).
 *          Web adaptation: `URL.createObjectURL(file)`; object URLs are unique per File,
 *          so there is no cache to bust and no private directory to sweep.
 *   L276–308 `bgLauncher` body — identical reasoning for
 *          `filesDir/custom_app_bg_${System.currentTimeMillis()}.jpg`.
 *   L302    `AppBackgroundController.update(1, localUriStr, appBgDim)` — the Android
 *          global-wallpaper singleton (`ui/AppBackground.kt`, not owned). The web build
 *          drives the wallpaper from CSS variables in the shell; `prefs` still receives
 *          `app_background_mode` / `app_background_dim` / `custom_app_background_uri`.
 *   L304    the `catch (e: Exception) → "背景设置失败"` toast — unreachable on the web
 *          (`URL.createObjectURL` does not throw); the string is retained in the
 *          catch arm for parity with L271's "图片设置失败".
 *   L310–317 `Box(Modifier.fillMaxSize().background(if (LocalAppBackgroundActive.current)
 *            Color.Transparent else MaterialTheme.colorScheme.background))` — the app's
 *          wallpaper is a CSS layer in this port, so the settings page is transparent
 *          over its scroll container unconditionally and the luminance probe is dropped.
 *   L319    `rememberLazyListState()` — no lazy item recycling on the web; the list is
 *          one scroll container. The `godIndex` arithmetic that depended on item
 *          indices (L326) is therefore replaced by a DOM-id scroll
 *          (`GodSettingsSection` owns `id="god_settings"`).
 *   L329    `settingsListState.scrollTiltSource()` — the 3D page-tilt driver is an
 *          Android pointer/rotation effect; no analogue (CSS `perspective` lives in the
 *          shell, which this page does not own).
 *   L330    `rememberHeaderCollapsedSource(settingsListState)` — the 20.dp collapse
 *          threshold. Every ported page in this codebase passes `collapsed={false}` to
 *          `TabScreenHeader` and lets the shell own the scroll-to-collapse linkage;
 *          doing it here alone would desync the settings header from the other tabs.
 *   L344–355 `Scaffold(containerColor = Color.Transparent, topBar = …)` + the
 *          `AnimatedVisibility` glass host → the plain `.settings-page` wrapper.
 *   L367–368 two blank `LazyColumn` items (Compose quirk) → nothing.
 *   L401    `AppActionButton(text = "选择相册图片")` → `<AppButton size="sm">`.
 *   L421–426 `AsyncImage(model = splashPosterUri, contentScale = ContentScale.Crop)` →
 *          `<img src>` + CSS `object-fit: cover`; Coil's failure state → `onError`.
 *   L466–473 / L493–498 the same `AsyncImage` for the background preview → same.
 *   L471–475 `AppBackgroundController.update(mode, uri, dim)` → CSS variables (see L302).
 *   L502–503 `Color.Black.copy(alpha = appBgDim / 100f)` → the `.bg-preview__dim` overlay
 *          with `opacity: appBgDim / 100`.
 *   L518–519 `previewCardColor.onColor()` (WCAG contrast helper) → fixed light-theme
 *          values: `.bg-preview__card` is `rgba(255,255,255,0.92)`, so the title is
 *          `#1A1A1E` and the sub-label is that at 65% alpha.
 *   L605 / 618 / 639 / 657 / 673 / 691 / 717 / 762 / 791 / 830 / 863 / 1024 / 1075 /
 *   1098 / 1126 / 1197 / 1273 / 1321 / 1333 / 1424 — `Icon(Icons.Filled.*)` /
 *   `Icons.Default.ChevronRight` / `Icons.AutoMirrored.Filled.ArrowBack` → the inline
 *   Material SVG paths already present in this file (`IconScreenRotation`,
 *   `IconAutoAwesome`, `IconVibration`, `IconTimer`, `IconNightlight`,
 *   `IconRemoveRedEye`, `IconWifi`, `IconShield`, `IconStar`, `IconArrowBack`).
 *   导航行用的符号（`WenkuSymbol.Brightness` / `Layers` / `Discover` / `Folder` /
 *   `Sync` / `Help`）不在这里另画：它们走共享的 `WenkuSymbol` art
 *   （`ui/components/wenku/WenkuIcon.tsx`），与 Kotlin 的 `WenkuIcon(symbol)` 同一出口。
 *   L617    the comment recording that a `colorNames` list used to exist at the primary
 *          swatch row → kept as a comment, nothing to port.
 *   L639    `val colorNames = listOf("蓝", "紫", "绿", "粉", "橙")` — declared inside the
 *          secondary swatch loop and never read (the swatches carry no label). Kept as
 *          the `SECONDARY_COLOR_NAMES` constant so the palette order is documented;
 *          it is intentionally not rendered.
 *   L678–683 the `Surface(RoundedCornerShape(8.dp), colorScheme.secondary)` chip →
 *          `.preview-secondary-chip`.
 *   L686–702 `AppLiquidButton` → `.liquid-button` (the 6-tap / 3000 ms easter egg window
 *          and the `>= 6 → showAdultSourceCard` reset are kept verbatim).
 *   L875–879 `AnimatedVisibility(visible = showCardPanel, expandVertically + fadeIn /
 *            shrinkVertically + fadeOut)` → `.card-tweak-panel--open` (max-height +
 *            opacity transitions).
 *   L884    `val tw = tweaksState?.value ?: prefs.readCardTweaks()` → the loaded
 *          `cardTweaks` state, seeded from `prefs` in the load effect.
 *   L893    `updateCardTweaks { CardTweaks() }` → `updateCardTweaks(() => DEFAULT_CARD_TWEAKS)`.
 *   L900–957 the eight `CardTweakSlider(...)` calls with their label / `valueText` /
 *           `position` / `startText` / `endText` / inverse-mapping lambdas → unchanged,
 *           including `sqrt(tiltMaxDeg / 15f)`, `v * v * 15f`, `(12f - cameraDistMult) / 9f`,
 *           `"%.1f°"`, `"×%.1f"`.
 *   L928–929 the comment about the removed ripple slider → kept as a comment.
 *   L980–991 `PageTurnType.entries.forEach { PageTurnSelectorRow(…) }` → the
 *          `PAGE_TURN_TYPES.map(...)` projection derived from the single source
 *          `PageTurnType` in `PageTurnContainer.tsx` (local copy removed).
 *   L998–1005 `if (godSettings != null) item(key = "god_settings") { GodSettingsSection(…) }`
 *          → `<GodSettingsSection />`, already imported and rendered unconditionally
 *          (the store is always present in this build).
 *   L1116   `var preloadWifiOnly by remember { mutableStateOf(prefs.preloadWifiOnly) }`
 *           declared INSIDE the `item {}` lambda → hoisted to the page body. Same
 *           behaviour (an `item` lambda's `remember` is keyed to that slot), but a
 *           `useState` inside `.map()`/JSX children is a React hook-order hazard.
 *   L1117–1144 the 仅 Wi-Fi 预加载漫画 row → unchanged.
 *   L1146–1179 the 护眼强度 block (`if (blueLightFilter)`) → unchanged.
 *   L1155   `"${(blueLightAlpha * 100).toInt()}%"` → `Math.round(blueLightAlpha * 100)}%`.
 *   L1213–1222 `AnimatedContent(targetState = privacyModeEnabled, fadeIn(tween(220)) +
 *            scaleIn(0.96f, tween(220)) togetherWith fadeOut(tween(160)))` →
 *            `.settings-privacy-tail` with the same 220 / 160 ms durations and the
 *            `scale(0.96)` entrance.
 *   L1245–1248 `Modifier.clip(RoundedCornerShape(14.dp)).clickableWithFeedback { … }
 *            .padding(horizontal = 12.dp, vertical = 6.dp)` → `.settings-link-btn`.
 *   L1285   `item(key = "user_backup")` wrapping BOTH a `SettingsSectionHeader` and a
 *           `GlassCard` (one LazyColumn item, two composables) → the two siblings are
 *           rendered separately, since the web list is not a keyed item list.
 *   L1291   `text = if (backupBusy) "正在处理…" else "导出备份"` → unchanged.
 *   L1358–1362 `context.packageManager.getPackageInfo(context.packageName, 0)
 *            ?.versionName ?: BuildConfig.VERSION_NAME` with a `catch` fallback →
 *            `platform.appInfo.versionName()` (AppInfoPort) + `str.version(name)`.
 *            Native reads CFBundleShortVersionString; the browser preview has no
 *            PackageManager, so its port reports the pinned baseline versionName
 *            (the `BuildConfig.VERSION_NAME` equivalent). A failed read degrades to
 *            `版本 未知`, never to a raw exception message.
 *   L1369–1384 the 检查更新 `AppActionButton` (`"检查中…"`, `enabled = !updateChecking`)
 *            + `updateChecker.check(versionName)` + `result.release?.let { appUpdate.offer(it) }`
 *            + `finally { updateChecking = false }` → RESTORED, calling
 *            `updateIo.check(appVersion)` then `updateIo.offer(...)`.
 *   L1389   `val updateUriHandler = LocalUriHandler.current` → `updateIo.openUri`.
 *   L1392–1393 `runCatching { updateUriHandler.openUri(UPDATE_REPOSITORY +
 *            "/releases/latest") }.onFailure { toast("无法打开发布页，请检查浏览器。") }`
 *           → try/catch around `updateIo.openUri(`${UPDATE_REPOSITORY}/releases/latest`)`.
 *   L1398   `appUpdate::show` → `updateIo.showAppUpdateSheet()`.
 *   L1440–1443 `if (showCacheManager) { CacheManagementScreen(onBack = …); return }`
 *           → `setRoute('cacheManagement')`。`CacheManagementPage.tsx` 是同一个存储管理
 *           入口的独立路由页（Kotlin 的早退 `return` 在 Web 上就是换路由）。
 *
 * ⚠️ 已删除的三段「凭空造出来」的文案（本轮核对 Kotlin 1.6.9 原文后确认不存在）：
 *   · `Text("检查正式版本，确认后下载并打开系统安装页面。")` —— 旧注释声称来自
 *     L1402-1403，但当前原文那两行是 `WenkuTextButton(str.t("更新目录"), …)`；
 *     全仓 grep「检查正式版本」= 0 命中。
 *   · `"狗修金，给颗 Star 好不好喵～"` / `"点这里，去 GitHub 摸摸小项目"` —— 旧注释
 *     声称是 L1411-1419 的 star pill，但当前原文 L1412-1429 是「更新目录 / GitHub」
 *     两个按钮；grep「狗修金」= 0 命中。
 *   · `"轻量级本地 / 在线小说阅读器"` —— grep「轻量级本地」= 0 命中。
 *   它们还都不在 `Strings.kt` 的 `EN` 表里，于是英文界面也永远显示中文。
 *   L1445–1451 `LibraryHelpBottomSheet(onDismissRequest, onOpenSourceManager)` →
 *           SKIPPED for the same reason (`ui/help/LibraryHelpBottomSheet.kt` is not an
 *           owned file). The stub dialog below keeps the 书源管理 action and now routes
 *           it through `props.onOpenSourceManager` when provided.
 *   L1465–1502 the 新建分类 `AlertDialog` → `<AddCategoryDialog/>`. ⚠️ Android has NO
 *           trigger for `showAddCategoryDialog` either (the flag is only ever set to
 *           `false`), so the ported dialog is likewise unreachable; it is kept verbatim
 *           rather than silently dropped. `newCategoryText` follows.
 *   L1470–1476 `OutlinedTextField(label = { Text("名称") }, singleLine = true)` →
 *           `<input class="settings-dialog__field">` with `aria-label="名称"`.
 *   L1479–1493 the `DialogLiquidGlass(fillMaxSize = false) { AppActionButton(…) }`
 *           inside M3's `confirmButton` slot → the `.settings-dialog` glass shell's
 *           action row (the same shell `CustomMinutesDialog` already uses).
 *   L1506–1526 / 1528–1545 / 1547–1563 / 1585–1601
 *           `com.example.ui.privacy.PrivacyPinOverlay(SETUP | VERIFY | CHANGE_OLD)` →
 *           the existing local `<PrivacyPinOverlay/>` stand-in (`mode="setup" | "verify"`).
 *   L1566–1583 `com.example.ui.privacy.PrivacyManageOverlay(...)` → the existing local
 *           `<PrivacyManageOverlay/>` stand-in. (`ui/privacy/*` is not an owned file.)
 *   L1548–1562 `CHANGE_OLD` + `changePinOld` → the stand-in's two-step
 *           verify → setup sequence; `changePinOld` itself is dropped (documented in the
 *           overlay) because the stand-in does not expose the captured old PIN.
 *   L1609–1620 `SettingsSectionHeader` → unchanged; the colour is corrected in
 *           settings.css from the green the previous pass used to
 *           `rgba(26, 26, 30, 0.62)` (`adaptiveTitleColor()` on a light background).
 *   L1636–1641 `var dragging by remember { mutableStateOf(false) }` +
 *           `animateFloatAsState(if (dragging) 0f else 1f, tween(140))` →
 *           `useState` + a CSS `opacity` transition on `.card-tweak-slider__label-row`
 *           (`transition: opacity 140ms`), driven by the range input's pointer events.
 *   L1656    `.offset(y = (-30).dp)` — the label row is overlaid 30px above the track so
 *           it shares the slider's 1.5×barH bubble airspace. Reproduced with a negative
 *           margin in CSS so the two states never overlap, exactly as in Kotlin.
 *   L1687–1688 `barHeightDp = 28, onDraggingChange = { dragging = it }` → the
 *           `dragging` prop threaded into `SettingsSlider`.
 *   L1618    `adaptiveTitleColor()` needs `LocalBackgroundTone`, which is derived from
 *           the decoded wallpaper bitmap (`ui/AppBackground.kt`) — Android-only. The
 *           LIGHT-theme value `Color(0xFF1A1A1E)` is hard-coded, per the light-theme
 *           constraint for this port.
 *
 * DEFAULT THEME IS LIGHT: white background, body text #18191C, primary green #059669,
 * MediumGray #61666D, DividerGray #E3E5E7.
 */

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { GlassCard } from '@ui/components/GlassCard';
import { clearVisualAsset, reloadVisualAssets, replaceVisualAsset, setWallpaperDim, setWallpaperMode, useVisualAssets } from '@ui/lib/appVisualAssets';
import { TabScreenHeader } from '@ui/components/TabScreenHeader';
import { SettingsNavigationCard } from '@ui/components/settings/SettingsNavigationCard';
import { AppButton } from '@ui/components/AppButton';
import { showToast } from '@ui/toast';
import { useAppStore } from '@ui/state/appStore';
import { openExternalUrl } from '@ui/lib/openExternalUrl';
import { getPlatform } from '@platform/index';
import { getPlatformKind } from '@platform/index';
import type { PlatformBundle } from '@platform/index';
import type { AutoBackupSnapshot } from '@core/backup/autoBackupStore';
import {
  AUTO_BACKUP_FOLDER_LABEL,
  getAutoBackupRuntime,
  type AutoBackupCardState,
} from '@platform/autoBackupRuntime';
import { BackupService } from '@core/backup/backupService';
import { PLATFORM_DATA_FILES_ROOT } from '@core/backup/backupArchiveFormat';
import { randomUuid } from '@core/update/appUpdateStore';
import {
  createSettingsBackupAdapter,
  settingsBackupFormat,
  SETTINGS_BACKUP_SELECTION,
  type SettingsBackupAdapter,
} from '@platform/ios-native/settingsBackupAdapter';
import type { PickedTransferArchive } from '@platform/ios-native/archiveFilePort';
import type { InspectedPortableArchive } from '@platform/ios-native/portableArchivePort';
import {
  acquireSettingsStageReceipt,
  releaseSettingsStageReceipt,
} from '@platform/ios-native/settingsStageReceipt';
import { SettingsRepository } from '@core/settings/settingsRepository';
import { GodMomentRepository } from '@core/god/godMomentRepository';
import { setGodStyleSettingsJumpPending } from '@core/god/godRankingSettings';
import { AppLanguage, tr } from '@core/i18n';
import { PageTurnType, pageTurnTypeOf } from '@ui/components/pageturn/PageTurnContainer';
import {
  CustomMinutesDialog,
  SettingsPageTurnSelectorRow,
  SettingsSegmentedPillSelector,
} from '@ui/components/SettingsControls';
import { GodSettingsSection } from '@ui/components/god/GodSettingsSection';
import { LibraryHelpBottomSheet } from '@ui/components/help/LibraryHelpBottomSheet';
import { WenkuSectionHeader } from '@ui/components/wenku/WenkuSectionHeader';
import {
  DiscoverSettings,
  type DiscoverSettingsStorePort,
} from '@ui/components/discover/DiscoverSettings';
import { getDiscoverRuntime } from '@platform/discoverRuntime';
import { getLibraryRuntime } from '@core/library/libraryRuntime';
import { ReleaseHistoryDialog } from '@ui/components/ReleaseHistoryDialog';
import { UPDATE_REPOSITORY } from '@ui/components/source/sourceCapabilities';
// Kotlin SettingsTabScreen.kt L1038 `StartupDiagnosticsExportButton(Modifier.fillMaxWidth())`
import {
  StartupDiagnosticsExportButton,
  type StartupDiagnosticsExportPorts,
} from '@ui/components/StartupDiagnosticsExportButton';
import { readDiagnosticsReport, recordDiagnostic } from '@platform/ios-native/startupDiagnostics';
import {
  setRuntimeCardTweaks,
  setRuntimeRenderQuality,
} from '@ui/components/glassAppearanceRuntime';
import { useAppHaptics } from '@ui/components/feedback/Motion';
import '../../styles/settings.css';

/* ── Theme.kt L16–30 `BasePrimaryColors` / `BaseSecondaryColors` ──
 * `@core/ui-theme/theme.ts` 的 `BASE_PRIMARY_COLORS` / `BASE_SECONDARY_COLORS`
 * （即 Kotlin `Theme.kt` L16–30 的逐行移植），本轮改为 import，
 * 避免「两处色值各自漂移」。`resolveAccent` 同时给出 Kotlin
 * `BaseColors.getOrElse(index) { BaseColors[2] }`（L43/L44）的越界回落。 */

/**
 * Kotlin L639: `val colorNames = listOf("蓝", "紫", "绿", "粉", "橙")` — declared inside
 * the secondary swatch loop and never read (the swatches carry no label in Kotlin
 * either). Kept so the palette order is documented; intentionally not rendered.
 */
export const SECONDARY_COLOR_NAMES = ['蓝', '紫', '绿', '粉', '橙'] as const;

/** Kotlin L1392: `UPDATE_REPOSITORY + "/releases/latest"`. */
const GITHUB_LATEST_URL = `${UPDATE_REPOSITORY}/releases/latest`;
/** Kotlin L179: `require(total <= 4L * 1024 * 1024 * 1024) { "备份文件过大" }`. */
const MAX_BACKUP_BYTES = 4 * 1024 * 1024 * 1024;

/**
 * `SquishyToggleSwitch.flip()` 的那一声确认（`SquishyToggle.kt:129`
 * `haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)`）。
 *
 * `TextHandleMove` 在端口里的唯一映射是 `HAPTIC_TABLE.SELECTION`（8ms / amp 48，最轻一档）
 * —— 与 `WenkuGlass.tsx:213` 的 `WENKU_TAP_HAPTIC` 同一档。**不要再换成
 * `navigator.vibrate`**：iOS Safari / WKWebView 从不实现 Vibration API（E28/E47），
 * 那是「永远不震」，原生侧 `@capacitor/haptics` 才会真的打到 Taptic Engine。
 */
const HAPTICS_TOGGLE_TICK = 'SELECTION' as const;

/* ═══════════════════════════════════════════════════════════════════════════
 * Injected update-check surface (Android `GithubUpdateChecker` + `AppUpdateManager`).
 * Declared, not implemented — see SKIPPED LINES L138–140 in the file header.
 * ═══════════════════════════════════════════════════════════════════════════ */

/** Kotlin `UpdateRelease`. */
export interface UpdateRelease {
  /** Kotlin `UpdateRelease.version` — the tag with its `v` / `V` prefix removed. */
  readonly version: string;
  readonly tag: string;
  readonly releaseUrl: string;
  readonly notes: string;
}

/** Kotlin `UpdateCheckResult`. */
export interface UpdateCheckResult {
  /** Kotlin `UpdateCheckResult.message` — shown verbatim under the 检查更新 button. */
  readonly message: string;
  readonly releaseUrl?: string | null;
  readonly release?: UpdateRelease | null;
}

/**
 * Kotlin `AppUpdateState`, reduced to the three fields the About card actually reads:
 * `appUpdateState.release != null` (L1397), `.transferring` (L1399) and `.hasPackage`
 * (L1399). The remaining fields (`stage`, `visible`, `downloaded`, `total`, `message`,
 * `autoInstall`) belong to the download sheet, which is not part of Module A.
 */
export interface AppUpdateState {
  readonly release: UpdateRelease | null;
  /** Kotlin `AppUpdateState.transferring` — DOWNLOADING or VERIFYING. */
  readonly transferring: boolean;
  /** Kotlin `AppUpdateState.hasPackage` — READY / NEED_PERMISSION / INSTALLING. */
  readonly hasPackage: boolean;
}

/** Android `GithubUpdateChecker` + `AppUpdateManager` — the About card's whole I/O surface. */
export interface SettingsUpdateIo {
  /** Optional platform-specific explanation for the About card. */
  updateHint?: string;
  /** Optional platform-specific project/release-notes destinations. */
  projectUrl?: string;
  releaseNotesUrl?: string;
  releaseNotesLabel?: string;
  /** Kotlin `updateChecker.check(versionName)` (L1378). */
  check(currentVersion: string): Promise<UpdateCheckResult>;
  /** Kotlin `appUpdate.offer(release)` (L1380). */
  offer(release: UpdateRelease): Promise<void>;
  /** Kotlin `appUpdate.state.collectAsStateWithLifecycle()` (L140). */
  appUpdateState(): Promise<AppUpdateState>;
  /** Kotlin `collectAsStateWithLifecycle` → a subscribe/unsubscribe pair. */
  onAppUpdateState(listener: (state: AppUpdateState) => void): () => void;
  /** Kotlin `appUpdate::show` (L1398). */
  showAppUpdateSheet(): void;
  /**
   * Kotlin `LocalUriHandler.openUri(uri)` (L1392, L1418)。
   *
   * ⚠️ 返回 Promise 而非 void：Android 的 `runCatching { openUri }` 是**同步**
   * try/catch，但本项目的失败只能以 rejection 表达（iOS 侧
   * `SFSafariViewController` 要等 present 结束）。返回 Promise 才能让调用点的
   * `.catch()` 真的抓到失败 —— 留 `try/catch` 会永远走不到。
   */
  openUri(uri: string): Promise<void>;
  /** Kotlin L187–190: relaunch the app through a cleared task. */
  relaunchApp(): void;
}

/**
 * The default no-op used when `App.tsx` mounts `<SettingsPage />` without a wired
 * provider. `check` reports the same verdict the Kotlin checker emits when GitHub is
 * unreachable, so the button, the `updateMessage` slot and the GitHub 发布页 link all
 * still exercise their real code paths. ⚠️ Android always has a live checker here.
 */
export const NULL_SETTINGS_UPDATE_IO: SettingsUpdateIo = {
  check: async () => ({
    message: '检查更新失败：无法读取 GitHub 更新信息。可稍后重试或打开 GitHub 发布页。',
    releaseUrl: null,
    release: null,
  }),
  offer: async () => {},
  appUpdateState: async () => ({ release: null, transferring: false, hasPackage: false }),
  onAppUpdateState: () => () => {},
  showAppUpdateSheet: () => {},
  /**
   * Kotlin L1392 `runCatching { updateUriHandler.openUri(url) }.onFailure { toast(...) }`
   * —— Compose 的 `LocalUriHandler` 最终落到 `Intent(ACTION_VIEW, uri)` + `startActivity`。
   *
   * ⚠️ 原来这里是裸 `window.open(uri,'_blank')` 且**不检查返回值**：WKWebView
   * 拦截 `_blank` 后既不报错也不打开（用户点了完全没反应），而同步 `try/catch`
   * 又永远抓不到 —— 双重静默失败。现走 `externalBrowser` 端口
   * （iOS = `SFSafariViewController`），失败以 rejection 表达，由调用点 `.catch`。
   */
  openUri: (uri) => openExternalUrl(uri),
  relaunchApp: () => {
    if (typeof window !== 'undefined') window.location.reload();
  },
};

/** Kotlin L90 `onAddCategory` — the store insert used when the prop is absent. */
function nextCategoryId(categories: ReadonlyArray<{ id: number }>): number {
  let max = 0;
  for (const category of categories) {
    if (category.id > max) max = category.id;
  }
  return max + 1;
}

/** Kotlin L89–133: `SettingsTabScreen`'s parameter list, as an optional React props object. */
export interface SettingsPageProps {
  /** Kotlin L94 `onBack` — renders the back `leading` button (L332–343). */
  onBack?: () => void;
  /** Kotlin L95 `onOpenSourceManager` — the help sheet's 书源管理 action (L1448). */
  onOpenSourceManager?: () => void;
  /** Kotlin L96 `extraBottomPadding` — extra px under the last item (L364). */
  extraBottomPadding?: number;
  /** Kotlin L90 `onAddCategory` — the 新建分类 dialog's confirm action (L1484). */
  onAddCategory?: (name: string) => void;
  /** Kotlin L106 `onAdultSourcesChange` — invoked with the 成人源 switch value (L735). */
  onAdultSourcesChange?: (enabled: boolean) => void;
  /** Kotlin L119 `focusGodSettings` — scroll to the 神回 section on open (L324–328). */
  focusGodSettings?: boolean;
  /** Kotlin L114 `cardTweaksState` — the MainActivity-owned shared tweak state (L238–244). */
  sharedCardTweaks?: CardTweaks;
  /** Kotlin L243 `tweaksState?.value = prefs.readCardTweaks()` — the write-back. */
  onSharedCardTweaksChange?: (tweaks: CardTweaks) => void;
  /** The `GithubUpdateChecker` / `AppUpdateManager` surface (L138–140). */
  updateIo?: SettingsUpdateIo;
  /**
   * Kotlin `StartupDiagnosticsExportButton.kt` 的平台缝：
   * `StartupDiagnostics.read` / `.record` + `CreateDocument("text/plain")`。
   * 缺省走 `@platform/ios-native/startupDiagnostics` + `DocumentPort.saveFile`。
   */
  diagnosticsExportIo?: SettingsDiagnosticsExportIo;
  /**
   * 手动备份的原生端口缝（测试 / 未来换落地实现）。
   *
   * 缺省走 `@platform/ios-native/settingsBackupAdapter`，即设备互传页同一条
   * `ReaderDocuments` + `ReaderTransferArchive` 流式管线；显式注入时也视为原生可用。
   */
  backupAdapter?: SettingsBackupAdapter;
}

/**
 * 便携归档暂存/副本的唯一所有者。
 *
 * `picked` 是系统文件选择器复制到 `transfer/<id>.incoming` 的副本，`stageId`
 * 是原生解包后的 `transfer/staging/<id>`。两者都只在第一次成功释放后置空，
 * 保证任何路径（PIN 失败、取消、卸载、晚到结果、导入完成/回滚）最多各删一次，
 * 且只删自己持有的这两个 UUID。
 */
interface PortableRestoreOwner {
  picked: PickedTransferArchive | null;
  stageId: string | null;
  /** 导入进行中时暂存必须留到事务完成/回滚，不能被卸载清理提前删除。 */
  importing: boolean;
  /**
   * 原生 `inspect` 进行中：原生可能还在打开/读取 `picked` 副本，卸载清理不得
   * 提前 unlink 它。本轮 `pickPortableArchive` 的晚到成功/失败路径是唯一释放点。
   */
  inspecting: boolean;
  /** 同一 owner 的并发清理合并成一次，避免 dismiss 与新 pick 双删。 */
  releasing: Promise<void> | null;
}

/**
 * Kotlin `StartupDiagnosticsExportButton.kt` L24–52 的两个平台缝，去掉 `version`
 * （由本页从 `appInfo.versionName()` 读到的 `appVersion` 填，等价 `BuildConfig.VERSION_NAME`）。
 */
export type SettingsDiagnosticsExportIo = Omit<StartupDiagnosticsExportPorts, 'version'>;

/**
 * iOS 没有 `ActivityResultContracts.CreateDocument`：
 * `ReaderDocuments.saveFile`（`DocumentPort.saveFile`）本身就是「弹系统保存面板 + 写盘」
 * 一步完成，所以 `openPicker` 只把文件名当目标 id 透传，真正的面板在 `writeTarget` 里弹。
 * 用户取消时 `saveFile` reject → 落到 Kotlin L38 的「无法保存诊断日志，请重新选择保存位置」。
 */
const DEFAULT_DIAGNOSTICS_EXPORT_IO: SettingsDiagnosticsExportIo = {
  readReport: readDiagnosticsReport,
  recordFailure: recordDiagnostic,
  openPicker: async (fileName) => fileName,
  writeTarget: async (fileName, text) => {
    await getPlatform().documents.saveFile({
      fileName,
      mime: 'text/plain',
      bytes: new TextEncoder().encode(text),
    });
  },
};

/* ── PageTurnContainer.kt PageTurnType ──
 * Single source: `src/ui/components/pageturn/PageTurnContainer.tsx` 的
 * `PageTurnType`（逐字段等价于本节原先的本地副本：id 0–4、标题、描述、顺序一致）。
 * 此处只做投影，不再各自抄一份。 */
const PAGE_TURN_TYPES: ReadonlyArray<{ id: number; title: string; description: string }> = (
  Object.keys(PageTurnType) as Array<keyof typeof PageTurnType>
).map((name) => PageTurnType[name]);

/* ── CardTweaks.kt defaults ── */
interface CardTweaks {
  blurRadiusDp: number;
  cornerRadiusDp: number;
  tiltMaxDeg: number;
  cameraDistMult: number;
  tintMix: number;
  pressStrength: number;
  pressRadius: number;
  cardAlpha: number;
}

const DEFAULT_CARD_TWEAKS: CardTweaks = {
  blurRadiusDp: 22,
  cornerRadiusDp: 16,
  tiltMaxDeg: 6,
  cameraDistMult: 5,
  tintMix: 0.08,
  pressStrength: 1.25,
  pressRadius: 1.1,
  cardAlpha: 1,
};

// 2026-10-11（E79 接线）：导出产物改为 Kotlin `BackupManager.exportBackupJson` 的 JSON
// 兼容信封，落盘文件名对齐 Kotlin L77 `File(context.filesDir, "novel_reader_backup.json")`。
const BACKUP_PATH = 'backups/novel_reader_backup.json';
const PRESET_REST_MINUTES = [0, 15, 30, 45, 60];

interface AppServices {
  settings: SettingsRepository;
  backup: BackupService;
}

/**
 * The exact Settings-tab runtime assembly (manual backup included). Exported so the
 * regression can drive the production factory rather than re-creating `BackupService`
 * with test-only arguments; `platform` is injectable for a real-SQLite / real-disk host.
 */
export function createServices(
  platform: Pick<PlatformBundle, 'db' | 'fs'> = getPlatform(),
): AppServices {
  const settings = new SettingsRepository(platform.db);
  // 2026-10-11（E79 接线）：对齐 Kotlin MainViewModel 的装配
  // `BackupManager(application, prefs, godRepository)`（BackupManager.kt L16-20 +
  // MainViewModel.kt L25）—— 神回仓库注入 BackupService，信封导出才带 14 字段 godMoments、
  // 轻量恢复才导入神回。
  //
  // `filesRoot` 是本轮补上的 owned-asset 通路：iOS 的 `platform.fs` 已经以 Capacitor
  // `Directory.Data` 为根，库里的 `imports/…` / `epub_covers/…` 都是**相对该根**的路径，
  // 没有可替换的绝对前缀。`PLATFORM_DATA_FILES_ROOT`（`.`）显式声明「已配置且就是平台
  // Data 根」—— 它与 `''`（未配置、不扫描也不改写）不同，因此 `BackupArchive.export`
  // 会把 owned 目录打进 `files/**`，restore 会把 `@FILES@/…` 还原成根相对路径写回磁盘。
  const backup = new BackupService(
    platform.db,
    platform.fs,
    settings,
    PLATFORM_DATA_FILES_ROOT,
    new GodMomentRepository(platform.db),
  );
  return { settings, backup };
}

/* ── Material icon SVGs ── */
function IconScreenRotation() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M7.47 21.49C4.2 19.93 1.86 16.76 1.5 13H0c.51 6.16 5.66 11 11.95 11 .23 0 .44-.02.66-.03L8.8 20.15l-1.33 1.34zM12.05 0c-.23 0-.44.02-.66.04l3.81 3.81 1.33-1.33C19.8 4.07 22.14 7.24 22.5 11H24c-.51-6.16-5.66-11-11.95-11zM16 14h2V8c0-1.11-.9-2-2-2h-6v2h6v6zm-8-2V6H6v2H4v2h2v2h2v-2h2v-2z" />
    </svg>
  );
}

function IconAutoAwesome() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M19 9l1.25-2.75L23 5l-2.75-1.25L19 1l-1.25 2.75L15 5l2.75 1.25L19 9zm-7.5.5L9 4 6.5 9.5 1 12l5.5 2.5L9 20l2.5-5.5L17 12l-5.5-2.5zM19 15l-1.25 2.75L15 19l2.75 1.25L19 23l1.25-2.75L23 19l-2.75-1.25L19 15z" />
    </svg>
  );
}

function IconVibration() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M0 15h2V9H0v6zm3 2h2V7H3v10zm19-8v6h2V9h-2zm-3 8h2V7h-2v10zM16.5 3h-9C6.67 3 6 3.67 6 4.5v15c0 .83.67 1.5 1.5 1.5h9c.83 0 1.5-.67 1.5-1.5v-15c0-.83-.67-1.5-1.5-1.5zM16 19H8V5h8v14z" />
    </svg>
  );
}

function IconTimer() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M15 1H9v2h6V1zm-4 13h2V8h-2v6zm8.03-6.61l1.42-1.42c-.43-.51-.9-.99-1.41-1.41l-1.42 1.42C16.07 4.74 14.12 4 12 4c-4.97 0-9 4.03-9 9s4.03 9 9 9 9-4.03 9-9c0-2.12-.74-4.07-1.97-5.61zM12 20c-3.87 0-7-3.13-7-7s3.13-7 7-7 7 3.13 7 7-3.13 7-7 7z" />
    </svg>
  );
}

function IconNightlight() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12.34 2.02C6.59 1.82 2 6.42 2 12c0 5.52 4.48 10 10 10 3.71 0 6.93-2.02 8.66-5.02-7.51-.25-12.09-8.43-8.32-14.96z" />
    </svg>
  );
}

function IconRemoveRedEye() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 4.5C7 4.5 2.73 7.61 1 12c1.73 4.39 6 7.5 11 7.5s9.27-3.11 11-7.5c-1.73-4.39-6-7.5-11-7.5zM12 17c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z" />
    </svg>
  );
}

function IconWifi() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M1 9l2 2c4.97-4.97 13.03-4.97 18 0l2-2C16.93 2.93 7.08 2.93 1 9zm8 8l3 3 3-3c-1.65-1.66-4.34-1.66-6 0zm-4-4l2 2c2.76-2.76 7.24-2.76 10 0l2-2C15.14 9.14 8.87 9.14 5 13z" />
    </svg>
  );
}

function IconShield() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4zm0 10.99h7c-.53 4.12-3.28 7.79-7 8.94V12H5V6.3l7-3.11v8.8z" />
    </svg>
  );
}


/* ── Icons.AutoMirrored.Filled.ArrowBack — Kotlin L337 (contentDescription "返回") ── */
function IconArrowBack() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z" />
    </svg>
  );
}

/* ── SettingsSectionHeader (SettingsTabScreen.kt:1563–1575) ── */
function SettingsSectionHeader({ text }: { text: string }) {
  return <h2 className="settings-section-header">{text}</h2>;
}

/* ── AppSwitch — AppSwitch.kt: 60×32 / circle 24 / pad 4 / MintPrimary ── */
function AppSwitch(props: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  ariaLabel?: string;
}) {
  return (
    <button
      type="button"
      className={props.checked ? 'app-switch app-switch--on' : 'app-switch'}
      onClick={() => props.onCheckedChange(!props.checked)}
      role="switch"
      aria-checked={props.checked}
      aria-label={props.ariaLabel ?? 'switch'}
    >
      <span className="app-switch__thumb" />
    </button>
  );
}

/* ── ColorMorphSwatch — ColorMorph.kt:122–191 ── */
/* ── SegmentedPillSelector — SettingsControls.kt:80–212 —— 生产用移植版
 * `SettingsSegmentedPillSelector`（见本文件 import），此处不再维护副本。 */

/* ── SettingsSlider — FluidSlider stand-in ──
 * Kotlin `FluidSlider.onDraw` (L375–395) always paints the bar, both end texts and the
 * bubble oval; `showLabel` / `hideLabel` (L570–597) only animate the bubble's vertical
 * offset with a 400 ms `OvershootInterpolator`. `dragging` drives that offset here so
 * `CardTweakSlider` can hand the airspace to its label row (see L1636–1656). */
function SettingsSlider(props: {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  startText: string;
  endText: string;
  bubbleText: string;
  /** Kotlin `FluidSlider.onDraggingChange` (L1688). */
  dragging?: boolean;
  /** Kotlin `hideLabel()` at rest — keeps the bubble behind the bar's top edge. */
  bubbleSunk?: boolean;
  /** Kotlin `beginTrackingListener` → `showLabel()` (L411–412). */
  onDragStart?: () => void;
  /** Kotlin `endTrackingListener` → `hideLabel()` (L430–431). */
  onDragEnd?: () => void;
}) {
  const range = props.max - props.min || 1;
  const pct = Math.max(0, Math.min(1, (props.value - props.min) / range));
  return (
    <div
      className={
        props.bubbleSunk === true
          ? 'settings-slider settings-slider--sunk'
          : 'settings-slider'
      }
      data-dragging={props.dragging === true ? 'true' : 'false'}
    >
      <div className="settings-slider__bubble" style={{ left: `${8 + pct * 84}%` }}>
        {props.bubbleText}
      </div>
      <input
        type="range"
        min={props.min}
        max={props.max}
        step={props.step ?? 1}
        value={props.value}
        onChange={(event) => props.onChange(Number(event.target.value))}
        onPointerDown={props.onDragStart}
        onPointerUp={props.onDragEnd}
        onPointerCancel={props.onDragEnd}
        onBlur={props.onDragEnd}
      />
      <div className="settings-slider__ends">
        <span>{props.startText}</span>
        <span>{props.endText}</span>
      </div>
    </div>
  );
}

/* ── PageTurnSelectorRow / PageTurnPreview — SettingsControls.kt:214–320 / 605–742 ——
 * 生产用 @ui/components/SettingsControls 的移植版（见本文件 import），此处不再维护副本。 */

/* ── Privacy manage overlay stand-in (PrivacyManageOverlay visuals) ── */
function PrivacyManageOverlay(props: {
  categories: ReadonlyArray<{ id: number; name: string; isProtected: boolean }>;
  incognitoEnabled: boolean;
  favoritesProtected: boolean;
  onToggleIncognito: (enabled: boolean) => void;
  onToggleFavoritesProtected: (enabled: boolean) => void;
  onToggleCategoryProtected: (id: number, protectedFlag: boolean) => void;
  onChangePin: () => void;
  onDisablePrivacy: () => void;
  onDismiss: () => void;
}) {
  return <ActualManageOverlay categories={props.categories} privacyModeEnabled pinVerified
    onToggleProtected={(category, flag) => props.onToggleCategoryProtected(category.id, flag)}
    incognitoBrowsingEnabled={props.incognitoEnabled} onToggleIncognito={props.onToggleIncognito}
    favoritesProtected={props.favoritesProtected} onToggleFavoritesProtected={props.onToggleFavoritesProtected}
    onChangePin={props.onChangePin} onDisablePrivacy={props.onDisablePrivacy} onDismiss={props.onDismiss} />;
}

/** Kotlin `TransferScreen.kt:698` `summary(preview)` 的等价预览行。 */
export function portableRestoreSummary(preview: {
  readonly counts: Readonly<Record<string, number>>;
  readonly expandedBytes: number;
}): string {
  const total = Object.values(preview.counts).reduce((sum, count) => sum + count, 0);
  const bytes =
    preview.expandedBytes >= 1024 ** 3
      ? `${(preview.expandedBytes / 1024 ** 3).toFixed(2)} GiB`
      : preview.expandedBytes >= 1024 ** 2
        ? `${(preview.expandedBytes / 1024 ** 2).toFixed(1)} MiB`
        : preview.expandedBytes >= 1024
          ? `${(preview.expandedBytes / 1024).toFixed(0)} KiB`
          : `${preview.expandedBytes} B`;
  return `${preview.counts.books ?? 0} 本书 · ${preview.counts.favorites ?? 0} 项收藏 · ${total} 条数据 · 解包约 ${bytes}`;
}

/* ── Restore-backup confirm — Kotlin SettingsTabScreen.kt:163–198 ──
 * Kotlin chains `importBackupLauncher` → `restoreUri` → this `AlertDialog`; here the
 * restored source is either a browser `File` (legacy JSON/ZIP fallback) or a native
 * staged `.ciallo` whose manifest was already inspected natively. Every string is
 * verbatim; the preview/protected lines are additive and only appear for portable
 * archives. */
function RestoreBackupDialog(props: {
  busy: boolean;
  /** Native portable preview (undefined for the legacy JSON/ZIP path). */
  summary?: string | null;
  warnings?: readonly string[];
  /** `PortableArchive` preview contains protected rows but this device has no PIN. */
  needsPin?: boolean;
  onEnablePrivacy?: () => void;
  onConfirm: () => void;
  onDismiss: () => void;
}) {
  const needsPin = props.needsPin === true;
  return (
    <div className="settings-dialog-scrim" role="presentation" onClick={props.onDismiss}>
      <div
        className="settings-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="恢复备份"
        onClick={(event) => event.stopPropagation()}
      >
        <h3 className="settings-dialog__title">恢复备份</h3>
        <div className="settings-dialog__body">
          <p className="settings-dialog__text">
            恢复将替换当前书架、标注、收藏和阅读记录，暂停正在下载的任务，并重新打开应用。
          </p>
          {props.summary !== null && props.summary !== undefined ? (
            <p className="settings-dialog__text" data-testid="restore_summary">
              {props.summary}
            </p>
          ) : null}
          {(props.warnings ?? []).slice(0, 5).map((warning) => (
            <p className="settings-dialog__text" key={warning}>
              {warning}
            </p>
          ))}
          {needsPin ? (
            <p className="settings-dialog__text" role="alert">
              备份包含受保护内容，请先在本机设置隐私 PIN 再恢复。
            </p>
          ) : null}
        </div>
        <div className="settings-dialog__actions">
          <button
            type="button"
            className="settings-link-btn"
            disabled={props.busy}
            onClick={props.onDismiss}
          >
            {tr('取消')}</button>
          {needsPin ? (
            <AppButton
              size="sm"
              variant="primary"
              disabled={props.busy}
              {...(props.onEnablePrivacy !== undefined ? { onClick: props.onEnablePrivacy } : {})}
            >
              先设置本机隐私保护
            </AppButton>
          ) : (
            <AppButton size="sm" variant="primary" disabled={props.busy} onClick={props.onConfirm}>
              {props.busy ? '正在恢复…' : '恢复并重新打开'}
            </AppButton>
          )}
        </div>
      </div>
    </div>
  );
}

/* ── 自动备份 — Android `TransferScreen.kt` L186-193 / L405-430 ──
 * Kotlin 把「开关 + 目录 + 立即备份 + 最近结果」放在设备互传页的那张 `GlassCard` 里；
 * iOS 侧落在设置页「数据备份」区块（紧挨「导出备份 / 恢复备份」），也就是下面第二张卡。
 * Kotlin 的「选择备份目录」走 SAF 目录树；iOS 没有 SAF，目录固定为应用私有
 * `backups/auto`（见 `@platform/autoBackupRuntime` 文件头），所以这里退化成
 * 「使用应用内目录 / 重置目录」两个按钮，都不弹系统选择器。 */

/** Kotlin L412 `SimpleDateFormat("MM-dd HH:mm", Locale.US)`。 */
export function autoBackupTimeText(at: number): string {
  const date = new Date(at);
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** The in-app directory is not an external backup, even when enabled. */
export function autoBackupStatusText(state: AutoBackupCardState): string {
  if (!state.enabled) return '自动备份已关闭';
  if (state.label === null) return '已开启，尚未启用应用内目录';
  if (state.lastSuccessAt > 0) {
    return `已开启 · ${autoBackupTimeText(state.lastSuccessAt)} · ${state.label}`;
  }
  return `已开启，尚未备份 · ${state.label}`;
}

/** 「最近一次结果」：本轮动作的结果 > 落库的 `lastResult` > 上次成功时间 > 尚未备份。 */
export function autoBackupResultText(state: AutoBackupCardState, message: string | null): string {
  if (message !== null && message !== '') return message;
  if (state.lastResult !== null) return state.lastResult;
  if (state.lastSuccessAt > 0) return `上次备份 ${autoBackupTimeText(state.lastSuccessAt)}`;
  return '尚未备份';
}

/* 自动备份恢复确认 —— 与 `RestoreBackupDialog` 同一个玻璃壳，只是覆盖源换成自动备份。
 * Kotlin 侧是 `MainViewModel._restoreOffer` 的 `AlertDialog`（L798-812）。 */
export function AutoBackupRestoreDialog(props: {
  snapshot: AutoBackupSnapshot;
  startup?: boolean;
  onClose: () => void;
}) {
  const english = useAppStore((s) => s.appLanguage) === AppLanguage.EN;
  const titleId = useId();
  const descriptionId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const dismissButton = useRef<HTMLButtonElement>(null);
  const restoring = useRef(false);
  const [busy, setBusy] = useState(false);

  // iOS 16+ 的原生模态层限制焦点和后台点击，默认焦点永远不是覆盖按钮。
  useLayoutEffect(() => {
    const node = dialog.current!;
    const previous = document.activeElement;
    if (node.showModal) node.showModal();
    else node.open = true;
    dismissButton.current?.focus();
    return () => {
      node.close?.();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);

  const dismiss = () => {
    if (!restoring.current) props.onClose();
  };
  const confirm = async () => {
    if (restoring.current) return;
    restoring.current = true;
    setBusy(true);
    try {
      // 只恢复用户看到的那份快照；不重新选择最新文件。
      await getAutoBackupRuntime().restoreSnapshot(props.snapshot);
      await useAppStore.getState().loadLibrary();
      showToast(english ? 'Backup restored' : '已从备份恢复');
    } catch (error) {
      const failure = english ? 'Restore failed' : '恢复失败';
      showToast(error instanceof Error ? `${failure}: ${error.message}` : failure, { kind: 'error' });
    } finally {
      props.onClose();
    }
  };

  return (
    <dialog
      ref={dialog}
      role="dialog"
      className="settings-dialog"
      style={{ position: 'fixed', inset: 0, margin: 'auto', overflowY: 'auto', color: 'inherit' }}
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      aria-busy={busy}
      onCancel={(event) => { event.preventDefault(); dismiss(); }}
    >
      <h3 id={titleId} className="settings-dialog__title">
        {props.startup ? (english ? 'Backup found' : '发现可恢复的备份') : tr('从自动备份恢复')}
      </h3>
      <div className="settings-dialog__body">
        <p id={descriptionId} className="settings-dialog__text" style={{ overflowWrap: 'anywhere' }}>
          {english
            ? `Restoring “${props.snapshot.name}” will replace your shelf, annotations, favorites and reading history.`
            : `将用「${props.snapshot.name}」覆盖当前书架、标注、收藏和阅读记录。`}
        </p>
      </div>
      <div className="settings-dialog__actions">
        <button ref={dismissButton} type="button" className="settings-link-btn" disabled={busy} onClick={dismiss}>
          {props.startup ? (english ? 'Later' : '稍后') : tr('取消')}
        </button>
        <AppButton size="sm" variant="primary" disabled={busy} onClick={() => { void confirm(); }}>
          {busy ? tr('恢复中…') : tr('恢复')}
        </AppButton>
      </div>
    </dialog>
  );
}

/* ── 新建分类 — Kotlin SettingsTabScreen.kt:1465–1502 ──
 * ⚠️ Android never sets `showAddCategoryCard = true`, so this dialog is unreachable in
 * the Kotlin app too; it is ported verbatim rather than dropped. See the file header. */
function AddCategoryDialog(props: {
  value: string;
  onValueChange: (value: string) => void;
  onConfirm: () => void;
  onDismiss: () => void;
}) {
  return (
    <div className="settings-dialog-scrim" role="presentation" onClick={props.onDismiss}>
      <div
        className="settings-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={tr('新建分类')}
        onClick={(event) => event.stopPropagation()}
      >
        <h3 className="settings-dialog__title">{tr('新建分类')}</h3>
        <div className="settings-dialog__body">
          <input
            className="settings-dialog__field"
            value={props.value}
            onChange={(event) => props.onValueChange(event.target.value)}
            aria-label={tr('名称')}
          />
        </div>
        <div className="settings-dialog__actions">
          <button type="button" className="settings-link-btn" onClick={props.onDismiss}>
            {tr('取消')}</button>
          <AppButton size="sm" variant="primary" onClick={props.onConfirm}>
            {tr('新建')}</AppButton>
        </div>
      </div>
    </div>
  );
}

/* ── PIN setup overlay stand-in ── */
function PrivacyPinOverlay(props: { mode: 'setup' | 'verify' | 'change-new' | 'change-old'; onPinSet?(pin: string): Promise<void> | void; onPinVerified?(pin: string): Promise<boolean> | boolean; onDismiss(): void }) {
  const accepted = useRef(false);
  return <ActualPinOverlay mode={props.mode === 'setup' ? 'SETUP' : props.mode === 'change-new' ? 'CHANGE_NEW' : props.mode === 'change-old' ? 'CHANGE_OLD' : 'VERIFY'} onPinSet={props.onPinSet ?? (() => {})} onPinVerified={async (pin) => { const ok = await props.onPinVerified?.(pin) ?? false; accepted.current = ok; return ok; }} onDismiss={() => { if (!accepted.current) props.onDismiss(); }} />;
}

export function SettingsPage(props: SettingsPageProps = {}) {
  const setAutoNightModePreference = useAppStore((s) => s.setAutoNightModePreference);
  const pageTurnMode = useAppStore((s) => s.pageTurnMode);
  const setPageTurnMode = useAppStore((s) => s.setPageTurnMode);
  const categories = useAppStore((s) => s.categories);
  const setRoute = useAppStore((s) => s.setRoute);
  /* ── Kotlin `AppLocale.language` / `prefs.appLanguage`（SettingsTabScreen.kt L1049–1090）：
     订阅 `appLanguage`，本页才能在切语言后重渲染 —— `tr()` 读的是 core 的模块级语言，
     只有重新渲染才会重新求值。 */
  const appLanguage = useAppStore((s) => s.appLanguage);
  const setAppLanguagePreference = useAppStore((s) => s.setAppLanguagePreference);
  /* ── 触控反馈总开关 ──
     Kotlin `SettingsTabScreen.kt:113-114` 的 `hapticsEnabledVal` / `onHapticsChange`
     由 `MainActivity.kt:1192-1193` 注入 **`viewModel.hapticsEnabled`**
     （`collectAsStateWithLifecycle()`）+ `viewModel.updateHapticsEnabled(it)` ——
     不是页面自己的 `remember { mutableStateOf }`（对比同一段里其余 14 个字段确实是
     `remember`）。这里必须照抄：读 store（= App 根 `MotionProvider` 的同一个值）、
     写 store，否则设置页会持有一份**只在本页有效**的副本，消费方的闸门永远不跟着变。 */
  const hapticsEnabled = useAppStore((s) => s.hapticsEnabled);
  const setHapticsEnabledPreference = useAppStore((s) => s.setHapticsEnabled);
  /* Kotlin `MainViewModel.kt:411-413 updateScreenOrientationLock` 的等价入口 ——
     store 是 `App.tsx` 里 `DisposableEffect(orientationLock)` 的唯一数据源。 */
  const setScreenOrientationLockPreference = useAppStore((s) => s.setScreenOrientationLock);
  /* 同理：`SplashPage.tsx:87` 读 store 的 `splashPureMode`；只写库的话本次会话不生效。 */
  const setSplashPureModePreference = useAppStore((s) => s.setSplashPureMode);
  /* Kotlin `SquishyToggle.kt` L… `val haptics = LocalHapticFeedback.current` ——
     组合期取一次，本页其余按钮（Kotlin 侧也都不发震）不参与。 */
  const haptics = useAppHaptics();

  const [backupBusy, setBackupBusy] = useState(false);
  const servicesRef = useRef<AppServices | null>(null);
  const loadedRef = useRef(false);

  /* ── SettingsTabScreen.kt local state ── */
  const { poster, wallpaper, mode: appBgMode, dim: appBgDim } = useVisualAssets();
  const splashPosterUri = poster?.url ?? '';
  const appBgUri = wallpaper?.url ?? '';
  const [splashPureMode, setSplashPureMode] = useState(false);
  const [orientationLock, setOrientationLock] = useState(0);
  const [renderQuality, setRenderQuality] = useState(2);
  /* `hapticsEnabled` 不在这里 —— Kotlin 那 14 个 `remember` 字段里**不含**它，
     见上方 `useAppStore` 订阅（`SettingsTabScreen.kt:113` 是注入参数）。 */
  const [restReminderMinutes, setRestReminderMinutes] = useState(30);
  const [autoNightMode, setAutoNightMode] = useState(false);
  const [blueLightFilter, setBlueLightFilter] = useState(false);
  const [blueLightAlpha, setBlueLightAlpha] = useState(0.15);
  const [preloadWifiOnly, setPreloadWifiOnly] = useState(false);
  const [showCustomMinutes, setShowCustomMinutes] = useState(false);
  /**
   * Kotlin `SettingsTabScreen.kt:336` `onClick = { showDiscoverSettings = true }`
   * —— 打开 `discover/DiscoverSettings.kt` 的面板。这里存 `DiscoverStore` 本身
   * （由 `@platform/discoverRuntime` 单点装配，与 DiscoverPage 共用同一份偏好与缓存），
   * 而不是另建一个 store，否则设置页的选择不会反映到发现页。
   */
  const [discoverSettingsStore, setDiscoverSettingsStore] = useState<DiscoverSettingsStorePort | null>(null);
  const openDiscoverSettings = useCallback((): void => {
    const runtime = getLibraryRuntime();
    if (!runtime?.sourceManager) {
      showToast('书源尚未就绪，请稍后再试');
      return;
    }
    void getDiscoverRuntime(runtime.sourceManager, 'COMIC')
      .then((controller) => setDiscoverSettingsStore(controller.store as DiscoverSettingsStorePort))
      .catch((error: unknown) => {
        showToast(error instanceof Error ? error.message : '无法打开发现设置');
      });
  }, []);
  const [showPinSetup, setShowPinSetup] = useState(false);
  const [showManageVerify, setShowManageVerify] = useState(false);
  const [showManageWindow, setShowManageWindow] = useState(false);
  const [showChangePin, setShowChangePin] = useState(false);
  // Kotlin L1551-1555：`onPinSet` 里弹「密码已更新」的前提是这次设置新 PIN 走的是
  // **改密** 流程（CHANGE_OLD），而非首次开启隐私模式。用 ref 而非 state —— 它只在
  // 事件回调里读写，不参与渲染（React 19 的 `react-hooks/refs` 不允许渲染期读 ref）。
  const changingPinRef = useRef(false);
  const changingPinOld = useRef<string | null>(null);
  const [newPinMode, setNewPinMode] = useState<'setup' | 'change-new'>('setup');
  const [protectionRemovalId, setProtectionRemovalId] = useState<number | null>(null);
  const [showDisableVerify, setShowDisableVerify] = useState(false);
  const [privacyModeEnabled, setPrivacyModeEnabled] = useState(() => getPrivacyService().getSnapshot().enabled);
  useEffect(() => {
    const service = getPrivacyService();
    const update = (): void => { const state = service.getSnapshot(); if (state.loaded) { setPrivacyModeEnabled(state.enabled); useAppStore.getState().setPrivacyEnabled(state.enabled); } };
    const unsubscribe = service.subscribe(update);
    void service.ready().then(update).catch((error: unknown) => showToast(error instanceof Error ? error.message : '无法读取隐私保护状态'));
    return unsubscribe;
  }, []);
  const [privacySwitchPending, setPrivacySwitchPending] = useState(false);
  useEffect(() => getPlatform().appLifecycle.subscribe((foreground) => {
    if (foreground) return;
    setProtectionRemovalId(null);
    setShowManageWindow(false); setShowManageVerify(false); setShowChangePin(false); setShowPinSetup(false); setShowDisableVerify(false); setPrivacySwitchPending(false);
    changingPinOld.current = null; changingPinRef.current = false;
  }), []);
  const [incognitoBrowsingEnabled, setIncognitoBrowsingEnabled] = useState(false);
  const [favoritesProtected, setFavoritesProtected] = useState(false);
  // Kotlin L222 `showCacheManager` — the flag is GONE: 缓存管理 now pushes the
  // `cacheManagement` route (`CacheManagementPage.tsx` already exists), which is the web
  // equivalent of Kotlin's `if (showCacheManager) { CacheManagementScreen(…); return }`.
  const [showHelpBottomSheet, setShowHelpBottomSheet] = useState(false);
  const [showReleaseHistory, setShowReleaseHistory] = useState(false);

  /* ── Kotlin L136–137: updateChecking / updateMessage ── */
  const [updateChecking, setUpdateChecking] = useState(false);
  const [updateMessage, setUpdateMessage] = useState<string | null>(null);
  const [updateReleaseUrl, setUpdateReleaseUrl] = useState<string | null>(null);
  const [appUpdateState, setAppUpdateState] = useState<AppUpdateState>({
    release: null,
    transferring: false,
    hasPackage: false,
  });

  /* ── Kotlin L1358–1362: versionName 经 `AppInfoPort` 读取。
        原生读 CFBundleShortVersionString；Web 预览由该端口给出 pin 的基线 versionName
        （等价 Kotlin 的 `BuildConfig.VERSION_NAME` 兜底），因此正常预览不会落到错误分支。 ── */
  const [appVersion, setAppVersion] = useState<string | null>(null);
  const [appVersionError, setAppVersionError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    void getPlatform()
      .appInfo.versionName()
      .then((name) => {
        if (!cancelled) setAppVersion(name);
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setAppVersionError(error instanceof Error ? error.message : String(error));
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  /* ── Kotlin L142 `restoreUri`: the picked file awaiting the confirm dialog ── */
  const [restoreFile, setRestoreFile] = useState<File | null>(null);
  /**
   * 原生便携归档（`.ciallo` / `.zip`）的待确认恢复。
   *
   * `archive` 是 `ReaderTransferArchive.extract` 在原生侧解包并校验后的预览；
   * 解包完成后 stage 已自包含（`rows` / `promote` 只读 `transfer/staging/<id>`），
   * 因此进入预览前就会释放 `transfer/<id>.incoming` 副本。清理归属统一交给
   * `portableOwnerRef`，UI 状态不再持有删除职责。
   */
  const [restorePortable, setRestorePortable] = useState<
    { archive: InspectedPortableArchive } | null
  >(null);
  /** 原生解包/校验进行中（与 legacy 的 `backupBusy` 分开，便于对话框显示真实状态）。 */
  const [restoreInspecting, setRestoreInspecting] = useState(false);
  /** 便携归档含受保护内容而本机未开隐私 PIN 时，引导到现有 PIN 设置流程。 */
  const [restoreNeedsPrivacy, setRestoreNeedsPrivacy] = useState(false);
  /** 当前唯一的 stage/副本所有者；`null` 表示没有需要清理的原生资源。 */
  const portableOwnerRef = useRef<PortableRestoreOwner | null>(null);
  /** 卸载后晚到的 pick/inspect 结果必须自行释放，不能写回已卸载的页面。 */
  const portableEpochRef = useRef(0);
  const portableUnmountedRef = useRef(false);

  /* ── Kotlin L219–220: showAddCategoryDialog / newCategoryText ── */
  const [showAddCategoryDialog, setShowAddCategoryDialog] = useState(false);
  const [newCategoryText, setNewCategoryText] = useState('');

  const posterFileRef = useRef<HTMLInputElement | null>(null);
  const bgFileRef = useRef<HTMLInputElement | null>(null);
  const restoreFileRef = useRef<HTMLInputElement | null>(null);
  /** 惰性创建：浏览器预览不会碰 `ReaderTransferArchive` 插件。 */
  const backupAdapterRef = useRef<SettingsBackupAdapter | null>(null);
  const getBackupAdapter = useCallback((): SettingsBackupAdapter => {
    if (props.backupAdapter !== undefined) return props.backupAdapter;
    if (backupAdapterRef.current === null) backupAdapterRef.current = createSettingsBackupAdapter();
    return backupAdapterRef.current;
  }, [props.backupAdapter]);
  const nativeBackupAvailable = props.backupAdapter !== undefined || getPlatformKind() === 'ios-native';

  /**
   * 释放当前 owner 持有的 stage/副本，且每个字段只在释放成功后置空——
   * 失败时保留引用，后续显式清理还能重试；绝不会按目录扫描或删除别人的 UUID。
   */
  const releasePortableOwner = useCallback(async (owner: PortableRestoreOwner | null): Promise<void> => {
    if (owner === null) return;
    // inspect 仍在原生侧打开/读取 picked：清理会把副本从脚下抽走。本轮 inspect
    // 的 finally 会在落定后以同一 owner 重试，因而不丢资源。
    if (owner.inspecting) return;
    if (owner.releasing !== null) {
      await owner.releasing;
      return;
    }
    const adapter = getBackupAdapter();
    const run = (async (): Promise<void> => {
      if (owner.stageId !== null) {
        const stageId = owner.stageId;
        try {
          await adapter.discard(stageId);
          // 只有原生按精确 ID 丢弃成功后才清回执；回执写/删失败时保留
          // owner.stageId，下一次显式清理重试（启动恢复同样会兜底）。
          await releaseSettingsStageReceipt(getPlatform().fs, stageId);
          owner.stageId = null;
        } catch {
          /* 保留引用，让下一次显式清理重试 */
        }
      }
      if (owner.picked !== null) {
        const picked = owner.picked;
        try {
          await adapter.removePicked(picked);
          owner.picked = null;
        } catch {
          /* 保留引用，让下一次显式清理重试 */
        }
      }
      if (owner.stageId === null && owner.picked === null && portableOwnerRef.current === owner) {
        portableOwnerRef.current = null;
      }
    })();
    owner.releasing = run;
    try {
      await run;
    } finally {
      owner.releasing = null;
    }
  }, [getBackupAdapter]);

  useEffect(() => {
    portableUnmountedRef.current = false;
    return () => {
      portableUnmountedRef.current = true;
      // 让卸载后晚到的 inspect 结果走「epoch 已变」分支自行释放。
      portableEpochRef.current += 1;
      const owner = portableOwnerRef.current;
      // 导入已开始、或 inspect 仍在原生侧读取副本时，暂存/副本必须留到
      // 事务提交/回滚或 inspect 落定；对应操作的 finally 是唯一释放点。
      if (owner !== null && !owner.importing && !owner.inspecting) void releasePortableOwner(owner);
    };
  }, [releasePortableOwner]);

  const updateIo = props.updateIo ?? NULL_SETTINGS_UPDATE_IO;

  /**
   * 恢复完成后的「重新打开应用」。
   *
   * `updateIo.relaunchApp()` 是 Android `FLAG_ACTIVITY_CLEAR_TASK` 的端口；iOS 的
   * `createIosSettingsUpdateIo` 目前是 no-op（APK 更新专用），所以原生侧再补一次
   * WebView 重载 —— 与 `DeviceTransferPage` / 自动备份恢复的 `reload()` 同一语义，
   * 让刚 REPLACE 的书库与设置从磁盘重新水合。
   */
  const relaunchAfterRestore = useCallback((): void => {
    updateIo.relaunchApp();
    if (getPlatformKind() === 'ios-native') window.location.reload();
  }, [updateIo]);

  /* Kotlin L1038 `StartupDiagnosticsExportButton(Modifier.fillMaxWidth())` ——
   * 端口对象保持引用稳定，避免 AppButton 每帧重建。 */
  const diagnosticsExportIo = props.diagnosticsExportIo ?? DEFAULT_DIAGNOSTICS_EXPORT_IO;
  const diagnosticsPorts = useMemo<StartupDiagnosticsExportPorts>(
    () => ({ ...diagnosticsExportIo, version: appVersion ?? 'unknown' }),
    [diagnosticsExportIo, appVersion],
  );

  const getServices = useCallback((): AppServices => {
    if (servicesRef.current === null) {
      servicesRef.current = createServices();
    }
    return servicesRef.current;
  }, []);

  const persist = useCallback(
    async (write: (settings: SettingsRepository) => Promise<void>): Promise<void> => {
      try {
        await write(getServices().settings);
      } catch {
        /* UI already applied the optimistic update */
      }
    },
    [getServices],
  );

  /* Load prefs — PreferencesManager defaults mirrored in SettingsRepository.SETTING_SPECS */
  useEffect(() => {
    if (loadedRef.current) return;
    loadedRef.current = true;
    let cancelled = false;
    void (async () => {
      try {
        const { settings } = getServices();
        const state = useAppStore.getState();
        const [
          primary,
          secondary,
          turn,
          splashPure,
          orientation,
          quality,
          restMinutes,
          night,
          blueFilter,
          blueAlpha,
          wifiOnly,
          incognito,
          favorites,
          blurDp,
          cornerDp,
          tiltDeg,
          camMult,
          tintMix,
          pressS,
          pressR,
          cardAlpha,
        ] = await Promise.all([
          settings.getInt('color_primary_index', state.primaryIndex),
          settings.getInt('color_secondary_index', state.secondaryIndex),
          settings.getInt('page_turn_mode', state.pageTurnMode),
          settings.getBoolean('splash_pure_mode', false),
          settings.getInt('screen_orientation_lock', 0),
          settings.getInt('render_quality', 2),
          settings.getInt('rest_reminder_minutes', 30),
          settings.getBoolean('auto_night_mode', false),
          settings.getBoolean('blue_light_filter', false),
          settings.getFloat('blue_light_alpha', 0.15),
          settings.getBoolean('preload_wifi_only', false),
          settings.getBoolean('incognito_browsing_enabled', false),
          settings.getBoolean('favorites_protected', false),
          settings.getFloat('card_blur_dp', DEFAULT_CARD_TWEAKS.blurRadiusDp),
          settings.getFloat('card_corner_dp', DEFAULT_CARD_TWEAKS.cornerRadiusDp),
          settings.getFloat('card_tilt_deg', DEFAULT_CARD_TWEAKS.tiltMaxDeg),
          settings.getFloat('card_cam_mult', DEFAULT_CARD_TWEAKS.cameraDistMult),
          settings.getFloat('card_tint_mix', DEFAULT_CARD_TWEAKS.tintMix),
          settings.getFloat('card_press_s', DEFAULT_CARD_TWEAKS.pressStrength),
          settings.getFloat('card_press_r', DEFAULT_CARD_TWEAKS.pressRadius),
          settings.getFloat('card_alpha', DEFAULT_CARD_TWEAKS.cardAlpha),
        ]);
        if (cancelled) return;
        useAppStore.setState({ primaryIndex: primary, secondaryIndex: secondary, pageTurnMode: turn });
        setSplashPureMode(splashPure);
        // store 是 `SplashPage.tsx:87` 的读取源；首帧前必须与落库值一致，
        // 否则「冷启动先进设置页看一眼」会把内存里的 false 留在 store 里。
        setSplashPureModePreference(splashPure);
        setOrientationLock(orientation);
        const loadedQuality = Math.max(-1, Math.min(3, quality));
        setRenderQuality(loadedQuality);
        setRuntimeRenderQuality(loadedQuality);
        // `haptics_enabled` 的装载不在这里：它是 App 级 state（`appStore.hapticsEnabled`），
        // 由 `bootstrapLibrary()` 在首帧前水合（Kotlin `MainViewModel.kt:876`）。
        // 本页再读一次只会产生第二份副本（旧实现正是这么退化成「只在本页有效」的）。
        setRestReminderMinutes(restMinutes);
        setAutoNightMode(night);
        setBlueLightFilter(blueFilter);
        setBlueLightAlpha(blueAlpha);
        setPreloadWifiOnly(wifiOnly);
        setIncognitoBrowsingEnabled(incognito);
        setFavoritesProtected(favorites);
        const loadedCardTweaks = {
          blurRadiusDp: blurDp,
          cornerRadiusDp: cornerDp,
          tiltMaxDeg: tiltDeg,
          cameraDistMult: camMult,
          tintMix,
          pressStrength: pressS,
          pressRadius: pressR,
          cardAlpha,
        };
        setRuntimeCardTweaks(loadedCardTweaks);
      } catch {
        /* keep in-memory defaults when storage is unavailable */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [getServices, setSplashPureModePreference]);

  /**
   * Kotlin `SettingsTabScreen.kt:143–159` 的导出入口。
   *
   * Android 1.6.13 的 `BackupManager.exportArchive` 走 `PortableArchive`（含
   * `manifest.json`、`files/**` 与分类清单），只有旧的 `exportBackupJson`
   * 才写 JSON 信封。这里因此按平台分流：
   *   · iOS 原生 → `exportNativeArchive`（与设备互传页同一条流式管线）→
   *     `ReaderDocuments.shareTransfer` 以 `Ciallo-backup.ciallo` 保存/分享；
   *   · 浏览器预览 → 保持既有 JSON 信封 + `saveFile` 兜底。
   * 导出成功后立刻清理 `transfer/<stage>.outgoing` 暂存，不留孤儿大文件。
   */
  const handleExport = useCallback(async () => {
    if (backupBusy) return;
    setBackupBusy(true);
    try {
      const platform = getPlatform();
      if (nativeBackupAvailable) {
        const adapter = getBackupAdapter();
        const prepared = await adapter.exportArchive(SETTINGS_BACKUP_SELECTION);
        try {
          await adapter.share(prepared.path, `Ciallo-backup-${new Date().toISOString().slice(0, 10)}.ciallo`);
        } finally {
          // 系统分享面板只复制一份到临时目录；暂存副本无论成败都清掉。
          await adapter.removeExported(prepared).catch(() => {});
        }
      } else {
        await getServices().backup.exportBackup(BACKUP_PATH);
        await platform.documents.saveFile({
          fileName: BACKUP_PATH.split('/').pop() ?? 'ciallo_backup.json',
          mime: 'application/json', bytes: await platform.fs.readFile(BACKUP_PATH),
        });
      }
      // Dismissing the iOS share sheet does not prove a file was saved.
      showToast(!nativeBackupAvailable ? tr('备份已保存') : appLanguage === AppLanguage.EN
        ? 'Before reinstalling, check that you saved a backup outside the app.'
        : '重装前，请确认已将备份文件保存到应用外。');
    } catch (error) {
      showToast(error instanceof Error ? `备份失败：${error.message}` : '备份失败');
    } finally {
      setBackupBusy(false);
    }
  }, [appLanguage, backupBusy, getBackupAdapter, getServices, nativeBackupAvailable]);

  /**
   * 原生便携归档：预留回执 → `pick` → `inspect`（原生解包 + 清单/行校验）
   * → 预览对话框。
   *
   * 所有权规则：
   *   · 先用两个本地生成的 UUID 预留回执（v2：stage + 待复制副本 session），
   *     **在调用任何原生创建动作之前**落盘；随后 `pick`/`inspect` 必须使用
   *     这两个已预留的 ID，冷启动只能按回执里的精确 ID 清理；
   *   · `owner.inspecting` 在等待回执前就置位，直到 picker+inspect 都落定，
   *     期间卸载/取消清理不得提前删除原生正在读写的副本；
   *   · `pick` 成功即登记副本；`inspect` 成功后 stage 已自包含，立刻释放副本；
   *   · 取消 picker / inspect 失败 / PIN 失败 / 晚到结果 / 卸载都会释放本次
   *     登记的资源；失败时保留非空字段，下一次显式清理重试；
   *   · 只有进入确认对话框后仍保留 stage，直到导入提交/回滚或用户放弃。
   */
  const pickPortableArchive = useCallback(async (): Promise<void> => {
    if (backupBusy || restoreInspecting) return;
    const epoch = ++portableEpochRef.current;
    // 上一次未确认的预览先丢弃，避免重复点「恢复备份」时泄漏旧 stage/副本。
    const stale = portableOwnerRef.current;
    if (stale !== null) {
      setRestorePortable(null);
      setRestoreNeedsPrivacy(false);
      await releasePortableOwner(stale);
      if (stale.stageId !== null || stale.picked !== null) {
        showToast('上一次备份的临时文件未能清理，请重试');
        return;
      }
    }
    setRestoreInspecting(true);
    const owner: PortableRestoreOwner = {
      picked: null,
      stageId: null,
      importing: false,
      // Busy from before the receipt lease: neither the picker nor the native
      // inspect may run while an unmount cleanup could release their inputs.
      inspecting: true,
      releasing: null,
    };
    // Two secure canonical lowercase UUIDs: one native staging id and one
    // picker session id. Both are reserved durably before any native artifact
    // is created, so a kill before pick/inspect returns remains recoverable.
    const stageId = randomUuid().toLowerCase();
    const pickedSessionId = randomUuid().toLowerCase();
    let settled = false;
    try {
      const adapter = getBackupAdapter();
      // Reserve the receipt BEFORE `pick` copies `transfer/<session>.incoming`
      // and before `inspect` creates `transfer/staging/<stage>`.
      await acquireSettingsStageReceipt(getPlatform().fs, stageId, pickedSessionId);
      owner.stageId = stageId;
      // Only now is this owner the current one; an unrelated old owner is never
      // marked with the freshly reserved ids.
      portableOwnerRef.current = owner;
      if (portableEpochRef.current !== epoch || portableUnmountedRef.current) {
        // 页面已卸载/已开始新一轮：不再创建任何原生产物，直接释放回执。
        return;
      }
      const picked = await adapter.pick(pickedSessionId);
      if (picked === null) return; // 用户取消：finally 清除回执与预留副本
      owner.picked = picked;
      if (portableEpochRef.current !== epoch || portableUnmountedRef.current) {
        // 选择器返回前页面已卸载/已开始新一轮：不再解包，直接释放副本。
        return;
      }
      // Keep `owner.inspecting` true through the picker AND inspect so an
      // unmount cleanup never unlinks the file inspect is still reading.
      const inspected: InspectedPortableArchive = await adapter.inspect(
        picked.path,
        picked.sha256,
        stageId,
      );
      // 运行时证明副本不再被依赖：`extract` 已把全部条目写入
      // `transfer/staging/<stageId>`，`rows`/`promote` 只读 stage。确认框打开期间
      // 只保留 stage；副本先释放，磁盘占用减半。
      if (owner.picked !== null) {
        try {
          await adapter.removePicked(owner.picked);
          owner.picked = null;
        } catch {
          /* 保留引用，由后续清理重试 */
        }
      }
      const privacy = await getPrivacyService().ready();
      if (portableEpochRef.current !== epoch || portableUnmountedRef.current) {
        // 页面已卸载（或已有更新的一轮）：晚到结果由本轮自行释放。
        return;
      }
      setRestoreNeedsPrivacy(inspected.preview.containsProtected && !privacy.enabled);
      setRestorePortable({ archive: inspected });
      // The dialog owns the durable reservation from here; keep the receipt
      // until import/cancel settles and releases it.
      settled = true;
    } catch (error) {
      // Acquisition failed before any native artifact existed, or inspect/PIN
      // failed after it: release whatever this round actually reserved. Failed
      // releases keep their fields for a retry (and startup recovery).
      if (portableEpochRef.current === epoch && !portableUnmountedRef.current) {
        showToast(error instanceof Error ? `无法读取备份：${error.message}` : '无法读取备份');
      }
    } finally {
      // Picker+inspect (and the privacy probe) have settled: only now may a
      // cleanup touch this owner's native artifacts.
      owner.inspecting = false;
      // Keep the confirmed preview's stage, but release when this round did not
      // reach the dialog or the page is already gone / superseded (the early
      // unmount cleanup could not touch an inspecting owner).
      const stillCurrent = portableEpochRef.current === epoch && !portableUnmountedRef.current;
      if (!settled || !stillCurrent) await releasePortableOwner(owner);
      if (stillCurrent) setRestoreInspecting(false);
    }
  }, [backupBusy, getBackupAdapter, releasePortableOwner, restoreInspecting]);

  /* ── Kotlin L160–162: `OpenDocument()` → `restoreUri = uri` (opens the confirm dialog) ── */
  const onRestorePicked = useCallback(
    (file: File | undefined) => {
      if (file === undefined || backupBusy || restoreInspecting) return;
      const format = settingsBackupFormat(file.name, nativeBackupAvailable);
      if (format === 'unsupported') {
        // 不能静默失败：把真实原因告诉用户，且不改动当前书库。
        showToast(
          file.name.toLowerCase().endsWith('.ciallo')
            ? '当前环境不支持恢复 .ciallo 备份，请在 iOS 应用内操作'
            : '不支持的备份格式，请选择 .ciallo 或 .json 备份',
        );
        return;
      }
      if (format === 'portable') {
        // 原生侧重新打开系统文件选择器（`ReaderDocuments.pickTransfer` 只复制
        // 到私有 transfer/ 目录并回传路径/摘要，绝不把归档读进 JS）。
        void pickPortableArchive();
        return;
      }
      setRestoreFile(file);
    },
    [backupBusy, nativeBackupAvailable, pickPortableArchive, restoreInspecting],
  );

  /** 收起便携归档对话框并丢弃本轮拥有的原生暂存/副本。 */
  const dismissPortableRestore = useCallback(() => {
    if (backupBusy) return;
    const owner = portableOwnerRef.current;
    setRestorePortable(null);
    setRestoreNeedsPrivacy(false);
    // 引用由 `releasePortableOwner` 在两项都释放成功后清空；失败时保留，
    // 下一次 pick/卸载还能重试。
    void releasePortableOwner(owner);
  }, [backupBusy, releasePortableOwner]);

  /* ── Kotlin L167–195: the restore `AlertDialog`'s confirmButton body ── */
  const handleImport = useCallback(async () => {
    const file = restoreFile;
    if (backupBusy || file === null) return;
    setBackupBusy(true);
    try {
      // Kotlin L179: `require(total <= 4L * 1024 * 1024 * 1024) { "备份文件过大" }`
      if (file.size > MAX_BACKUP_BYTES) throw new Error('备份文件过大');
      const { settings, backup } = getServices();
      // Kotlin L172–183 streams the picked Uri into a cache temp file first; the web port
      // stages the same bytes through `platform.fs` so `BackupService` keeps reading a
      // path. (Kotlin L184's `check(...) { "备份恢复失败" }` is not reachable here:
      // `BackupService.importBackup` signals failure by throwing, not by returning
      // false — the message survives only in the catch arm below.)
      await getPlatform().fs.writeFile(BACKUP_PATH, new Uint8Array(await file.arrayBuffer()));
      await backup.importBackup(BACKUP_PATH);
      await reloadVisualAssets();
      const state = useAppStore.getState();
      const [primary, secondary, turn] = await Promise.all([
        settings.getInt('color_primary_index', state.primaryIndex),
        settings.getInt('color_secondary_index', state.secondaryIndex),
        settings.getInt('page_turn_mode', state.pageTurnMode),
      ]);
      useAppStore.setState({ primaryIndex: primary, secondaryIndex: secondary, pageTurnMode: turn });
      // Kotlin L185–190: `restoreUri = null` → toast → relaunch through a cleared task
      setRestoreFile(null);
      showToast('恢复完成');
      relaunchAfterRestore();
    } catch (error) {
      // Kotlin L193: `AppToast.makeText(context, "恢复失败：${e.message}", LENGTH_LONG)`
      showToast(error instanceof Error ? `恢复失败：${error.message}` : '恢复失败：无法打开备份');
    } finally {
      setBackupBusy(false);
    }
  }, [backupBusy, getServices, relaunchAfterRestore, restoreFile]);

  const dismissRestore = useCallback(() => {
    if (backupBusy) return;
    setRestoreFile(null);
  }, [backupBusy]);

  /**
   * 便携归档的恢复确认：`importNativeArchive(..., 'REPLACE')`。
   *
   * `REPLACE` 与 Android `BackupManager.restoreBackupArchive` 的
   * `importArchive(archive, ImportMode.REPLACE)` 一致；事务、回退快照、下载暂停、
   * 受保护内容检查都在 `importNativeArchive` 内部完成。成功后刷新视觉资源、清掉
   * 原生暂存与复制副本、提示并重开应用；失败时事务已整体回滚，同样清掉已消费的
   * 暂存并明确报错，用户重新选择文件即可。
   *
   * stage 在导入 Promise 落定（提交或回滚）前保持 `importing`，卸载清理不会提前
   * 删除它；导入完成后的 finally 是唯一释放点。
   */
  const handleImportPortable = useCallback(async () => {
    const pending = restorePortable;
    const owner = portableOwnerRef.current;
    if (backupBusy || restoreInspecting || pending === null || owner === null || owner.stageId === null) return;
    setBackupBusy(true);
    const adapter = getBackupAdapter();
    owner.importing = true;
    let requiresReload = false;
    let succeeded = false;
    try {
      const imported = await adapter.importArchive(pending.archive, 'REPLACE');
      requiresReload = imported.requiresReload;
      succeeded = true;
      // 导入已提交；视觉资源/主题的刷新即使失败，也绝不能报「恢复失败」——
      // 那会让用户以为数据没恢复而重复导入。
      try {
        await reloadVisualAssets();
        const { settings } = getServices();
        const state = useAppStore.getState();
        const [primary, secondary, turn] = await Promise.all([
          settings.getInt('color_primary_index', state.primaryIndex),
          settings.getInt('color_secondary_index', state.secondaryIndex),
          settings.getInt('page_turn_mode', state.pageTurnMode),
        ]);
        useAppStore.setState({ primaryIndex: primary, secondaryIndex: secondary, pageTurnMode: turn });
      } catch (error) {
        console.warn('[backup] 恢复后刷新界面状态失败', error);
      }
    } catch (error) {
      showToast(error instanceof Error ? `恢复失败：${error.message}` : '恢复失败：无法打开备份');
    } finally {
      // 导入事务已提交/回滚，暂存可以安全删除；失败时
      // `importNativeArchive` 的日志已整体回滚，但暂存 stage 已被消费，
      // 留着只会让「重试」看起来可用、实际必败；用户可重新选择文件。
      setRestorePortable(null);
      setRestoreNeedsPrivacy(false);
      owner.importing = false;
      await releasePortableOwner(owner);
      setBackupBusy(false);
    }
    if (succeeded) showToast('恢复完成');
    if (succeeded && requiresReload) {
      // 清理完成后再重开，避免页面卸载打断暂存删除。
      relaunchAfterRestore();
    }
  }, [backupBusy, getBackupAdapter, getServices, relaunchAfterRestore, releasePortableOwner, restoreInspecting, restorePortable]);

  /* ═══════════════════════════════════════════════════════════════════════
   * 自动备份卡片（Android `TransferScreen.kt` L186-193 / L405-430 +
   * `MainViewModel.kt` L552 / L798-831）
   * ═══════════════════════════════════════════════════════════════════════ */
  const [autoBackup, setAutoBackup] = useState<AutoBackupCardState>({
    enabled: false,
    label: null,
    lastResult: null,
    lastSuccessAt: 0,
    latest: null,
    restorable: false,
  });
  const [autoBackupMessage, setAutoBackupMessage] = useState<string | null>(null);
  const [autoBackupBusy, setAutoBackupBusy] = useState(false);
  const [autoRestoreSnapshot, setAutoRestoreSnapshot] = useState<AutoBackupSnapshot | null>(null);

  const refreshAutoBackup = useCallback(async () => {
    try {
      setAutoBackup(await getAutoBackupRuntime().cardState());
    } catch (error) {
      // 状态读失败不该让整张卡炸掉：保留上一次的渲染值，只留痕。
      console.warn('[auto-backup] 读取自动备份状态失败', error);
    }
  }, []);

  // 挂载时读一次卡片状态。刻意**不**在 effect 体里同步 setState（react-hooks
  // `set-state-in-effect`）：状态来自异步设置表，走 async IIFE 落到微任务里。
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const state = await getAutoBackupRuntime().cardState();
        if (!cancelled) setAutoBackup(state);
      } catch (error) {
        if (!cancelled) console.warn('[auto-backup] 读取自动备份状态失败', error);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  /** Kotlin L418 `AppSwitch(onCheckedChange = { autoEnabled = it; autoStore.enabled = it })`。 */
  const onAutoBackupToggle = useCallback(
    (next: boolean) => {
      setAutoBackup((current) => ({ ...current, enabled: next }));
      void (async () => {
        try {
          const runtime = getAutoBackupRuntime();
          await runtime.setEnabled(next);
          // Kotlin `pickAutoFolder` L192：挂上目录就等于开启。目录是固定的应用私有目录，
          // 所以开启时顺手挂上，避免落进「开着但没有目录」的死状态。
          if (next && !(await runtime.hasFolder())) await runtime.attachDefaultFolder();
        } catch (error) {
          showToast(error instanceof Error ? error.message : '自动备份开关写入失败', {
            kind: 'error',
          });
        } finally {
          await refreshAutoBackup();
        }
      })();
    },
    [refreshAutoBackup],
  );

  /** Kotlin L422-428：`autoBackup.backupNow()`，成功弹 outcome.message，失败进错误位。 */
  const runAutoBackupNow = useCallback(() => {
    if (autoBackupBusy) return;
    setAutoBackupBusy(true);
    void (async () => {
      try {
        const runtime = getAutoBackupRuntime();
        if (!(await runtime.hasFolder())) await runtime.attachDefaultFolder();
        const outcome = await runtime.backupNow();
        setAutoBackupMessage(outcome.message);
        showToast(outcome.message, outcome.ok ? {} : { kind: 'error' });
      } catch (error) {
        const message = error instanceof Error ? error.message : '备份失败';
        setAutoBackupMessage(message);
        showToast(message, { kind: 'error' });
      } finally {
        setAutoBackupBusy(false);
        await refreshAutoBackup();
      }
    })();
  }, [autoBackupBusy, refreshAutoBackup]);

  const onChooseAutoBackupFolder = useCallback(() => {
    void (async () => {
      try {
        if (!(await getAutoBackupRuntime().attachDefaultFolder())) {
          throw new Error('无法使用应用备份目录');
        }
        showToast(`已使用「${AUTO_BACKUP_FOLDER_LABEL}」`);
      } catch (error) {
        showToast(error instanceof Error ? error.message : '无法使用应用备份目录', {
          kind: 'error',
        });
      } finally {
        await refreshAutoBackup();
      }
    })();
  }, [refreshAutoBackup]);

  const onResetAutoBackupFolder = useCallback(() => {
    void (async () => {
      try {
        if (!(await getAutoBackupRuntime().resetFolder())) {
          throw new Error('无法重置备份目录');
        }
        showToast(`已重置为「${AUTO_BACKUP_FOLDER_LABEL}」`);
      } catch (error) {
        showToast(error instanceof Error ? error.message : '无法重置备份目录', {
          kind: 'error',
        });
      } finally {
        await refreshAutoBackup();
      }
    })();
  }, [refreshAutoBackup]);

  /** 「清理旧备份」—— `AutoBackupStore.prune()` 只保留最近 3 份（Kotlin L103-106 + L162）。 */
  const onPruneAutoBackups = useCallback(() => {
    void (async () => {
      try {
        const removed = await getAutoBackupRuntime().prune();
        showToast(removed > 0 ? `已清理 ${removed} 份旧备份` : '没有需要清理的旧备份');
      } catch (error) {
        showToast(error instanceof Error ? error.message : '清理旧备份失败', { kind: 'error' });
      } finally {
        await refreshAutoBackup();
      }
    })();
  }, [refreshAutoBackup]);

  /* ── Kotlin L1369–1384: 检查更新 ── */
  const onCheckUpdate = useCallback(() => {
    if (updateChecking) return;
    setUpdateChecking(true);
    setUpdateMessage(null);
    setUpdateReleaseUrl(null);
    void (async () => {
      try {
        if (appVersion === null) {
          // 不把端口内部异常原文抛给用户；与 Kotlin 的静默兜底一致，只提示稍后重试。
          setUpdateMessage('版本号尚未读取完成，请稍后重试。');
          return;
        }
        const result = await updateIo.check(appVersion);
        setUpdateMessage(result.message);
        setUpdateReleaseUrl(result.releaseUrl ?? result.release?.releaseUrl ?? null);
        if (result.release !== null && result.release !== undefined) {
          await updateIo.offer(result.release);
        }
      } catch (error) {
        setUpdateMessage(error instanceof Error ? error.message : tr('无法读取 GitHub 更新信息'));
      } finally {
        setUpdateChecking(false);
      }
    })();
  }, [updateChecking, updateIo, appVersion]);

  /* ── Kotlin L140: `appUpdate.state.collectAsStateWithLifecycle()` ── */
  useEffect(() => {
    let cancelled = false;
    void updateIo.appUpdateState().then((state) => {
      if (!cancelled) setAppUpdateState(state);
    });
    const unsubscribe = updateIo.onAppUpdateState((state) => {
      if (!cancelled) setAppUpdateState(state);
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [updateIo]);

  /* ── Kotlin L324–328: `LaunchedEffect(focusGodSettings)` scroll to the 神回 section ── */
  const focusGodPendingRef = useRef(false);
  useEffect(() => {
    if (props.focusGodSettings !== true || focusGodPendingRef.current) return;
    focusGodPendingRef.current = true;
    setGodStyleSettingsJumpPending(true);
  }, [props.focusGodSettings]);

  /* Poster picker — GetContent("image/*") + copy to private dir */
  const onPosterFile = useCallback((file: File | undefined) => {
    if (!file) return;
    void replaceVisualAsset('poster', file).then(() => showToast(tr('海报已设置')),
      (error: unknown) => showToast(error instanceof Error ? error.message : tr('图片设置失败')));
  }, []);

  const clearPoster = useCallback(() => {
    void clearVisualAsset('poster').then(() => showToast(tr('已还原默认海报')),
      () => showToast('清除海报失败，请重试'));
  }, []);

  const onBgFile = useCallback((file: File | undefined) => {
    if (!file) return;
    void replaceVisualAsset('wallpaper', file).then(() => showToast('背景已设置（横竖屏自动裁剪填充）'),
      (error: unknown) => showToast(error instanceof Error ? error.message : tr('背景设置失败')));
  }, []);

  const restoreDefaultBg = useCallback(() => {
    void clearVisualAsset('wallpaper').then(() => showToast(tr('已恢复默认背景')),
      () => showToast('恢复默认背景失败，请重试'));
  }, []);



  return (
    <div className={props.onBack ? 'page settings-page settings-page--standalone' : 'page settings-page'}>
      {/* ── Kotlin L331–343: `settingsLeading`, shown only when `onBack != null` ── */}
      <TabScreenHeader
        title={tr('设置')}
        subtitle="SETTINGS & PREFERENCES"
        collapsed={false}
        leading={
          props.onBack !== undefined ? (
            <button
              type="button"
              className="settings-header-back"
              onClick={props.onBack}
              aria-label={tr('返回')}
            >
              <IconArrowBack />
            </button>
          ) : undefined
        }
      />

      {/* ── Kotlin L364: `contentPadding bottom = 16.dp + extraBottomPadding` ── */}
      <div
        className="settings-list"
        style={
          props.extraBottomPadding !== undefined && props.extraBottomPadding !== 0
            ? { paddingBottom: props.extraBottomPadding }
            : undefined
        }
      >
        {/* ── Section: 外观与主题 ── */}
        {/* Kotlin `SettingsTabScreen.kt:310` `WenkuSectionHeader("01","APPEARANCE",…)` */}
        <WenkuSectionHeader
          index="01"
          latin="APPEARANCE"
          title={tr('外观与主题')}
        />
        {/* Android 1.6.4 SettingsTabScreen L310-328: two entry rows open standalone pages.
            Kotlin 用的是共享的 `SettingsNavigationCard`（L1237，`WenkuSymbol.Brightness` /
            `WenkuSymbol.Layers`），不是另画一套 entry row —— 圆角 16 / 内边距 16 / 图标 24 /
            间距 12 / 标题 15sp SemiBold / 副标题 bodySmall / 箭头 18dp@.6 全部由该组件给出。 */}
        <SettingsNavigationCard
          title={tr('主题配色方案')}
          symbol="Brightness"
          subtitle={tr('预览和调整主色调与强调色')}
          onClick={() => setRoute('themePalette')}
        />
        <SettingsNavigationCard
          title={tr('自定义卡片参数')}
          symbol="Layers"
          subtitle={tr('调整玻璃、圆角与按压反馈')}
          onClick={() => setRoute('cardAppearance')}
        />
        {/* ── Section: 书库与发现 ── */}
        {/* Kotlin `SettingsTabScreen.kt:330-339`：
            `item(key = "discover_settings") { SettingsSection(str.t("书库与发现")) { SettingsNavigationCard(
                title = str.t("发现设置"), symbol = WenkuSymbol.Discover,
                subtitle = str.t("浏览布局、推荐偏好与屏蔽管理"),
                onClick = { showDiscoverSettings = true }) } }`
            —— 这一节此前在 iOS 侧**整节缺失**（设置页直接跳到开屏海报），
            与 Android 的分节清单对不上。 */}
        <SettingsSectionHeader text={tr('书库与发现')} />
        <SettingsNavigationCard
          title={tr('发现设置')}
          symbol="Discover"
          subtitle={tr('浏览布局、推荐偏好与屏蔽管理')}
          onClick={openDiscoverSettings}
        />
        {/* Kotlin `SettingsTabScreen.kt:330-339` `showDiscoverSettings = true` 打开的面板 ——
            用已移植的 `discover/DiscoverSettings.kt`（`@ui/components/discover/DiscoverSettings`），
            不是 DiscoverPage 里的简化内联版。store 与发现页共用（同一份偏好 / 屏蔽 / 缓存）。 */}
        {discoverSettingsStore !== null ? (
          <DiscoverSettings
            store={discoverSettingsStore}
            onDismissRequest={() => setDiscoverSettingsStore(null)}
            partition="COMIC"
          />
        ) : null}
        {/* ── Section 1: Splash Poster (开屏海报设置) ── */}
        <SettingsSectionHeader text={tr('开屏海报设置')} />
        <GlassCard>
          <div className="settings-card-title-row">
            <div className="settings-card-title-row__left">
              <span className="settings-card-title-row__label">{tr('自定义开屏海报')}</span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              {splashPosterUri ? (
                <button type="button" className="settings-link-btn" onClick={clearPoster}>
                  {tr('清除')}</button>
              ) : null}
              <AppButton size="sm" variant="primary" onClick={() => posterFileRef.current?.click()}>
                {tr('选择相册图片')}</AppButton>
            </div>
          </div>
          <input
            ref={posterFileRef} aria-label="开屏海报图片"
            className="settings-file-input"
            type="file"
            accept="image/*"
            onChange={(event) => { onPosterFile(event.currentTarget.files?.[0]); event.currentTarget.value = ''; }}
          />
          {splashPosterUri ? (
            <>
              <div className="settings-spacer-12" />
              <div className="poster-preview">
                <img src={splashPosterUri} alt={tr('海报预览')} />
              </div>
            </>
          ) : null}
          <div className="settings-spacer-12" />
          <hr className="settings-divider" />
          <div className="settings-spacer-12" />
          <div className="settings-card-title-row">
            <span className="settings-card-title-row__label settings-card-title-row__label--semibold">
              {tr('纯净模式')}</span>
            <AppSwitch
              checked={splashPureMode}
              onCheckedChange={(next) => {
                setSplashPureMode(next);
                /*
                 * Kotlin `SettingsTabScreen.kt:159/410-414` 只写 `prefs.splashPureMode`，
                 * 消费方 `SplashScreen.kt:64 val isPureMode = prefs.splashPureMode` 直接读
                 * **同一份** SharedPreferences（同步）。Web 侧 `SplashPage.tsx:87` 读的是
                 * `useAppStore(s => s.splashPureMode)`，所以只写库 = 本次会话不生效。
                 * 这里同步写 store（与触控反馈/方向锁两个开关同一路数）。
                 */
                setSplashPureModePreference(next);
                void persist((settings) => settings.setBoolean('splash_pure_mode', next));
              }}
              ariaLabel={tr('纯净模式')}
            />
          </div>
        </GlassCard>

        {/* ── Section: 软件背景设置 ── */}
        <SettingsSectionHeader text={tr('软件背景设置')} />
        <GlassCard>
          <span className="settings-card-title-row__label">{tr('软件背景')}</span>
          <div className="settings-spacer-10" />
          <SettingsSegmentedPillSelector
            options={[
              [0, tr('默认')],
              [1, tr('自定义')],
            ]}
            selected={appBgMode}
            onSelect={(mode) => {
              void setWallpaperMode(mode).catch(() => showToast(tr('背景设置失败')));
            }}
          />
          {appBgMode === 1 ? (
            <>
              <div className="settings-spacer-12" />
              {appBgUri ? (
                <>
                  <div className="bg-preview">
                    <img className="bg-preview__image" src={appBgUri} alt={tr('背景预览')} />
                    <div
                      className="bg-preview__dim"
                      style={{ opacity: appBgDim / 100 }}
                    />
                    <div className="bg-preview__card">
                      <p className="bg-preview__card-title">预览</p>
                      <p className="bg-preview__card-sub">背景遮罩 {appBgDim}%</p>
                    </div>
                  </div>
                  <div className="settings-spacer-10" />
                  <div className="settings-value-row">
                    <span className="settings-value-row__label">{tr('背景遮罩强度')}</span>
                    <span className="settings-value-row__value">{appBgDim}%</span>
                  </div>
                  <SettingsSlider
                    value={appBgDim}
                    min={0}
                    max={50}
                    onChange={setWallpaperDim}
                    startText="0%"
                    endText="50%"
                    bubbleText={`${appBgDim}%`}
                  />
                  <div className="settings-spacer-8" />
                </>
              ) : null}
              <div className="settings-button-row">
                <AppButton
                  size="sm"
                  variant="primary"
                  fullWidth
                  onClick={() => bgFileRef.current?.click()}
                >
                  {appBgUri ? tr('更换图片') : tr('选择背景图片')}
                </AppButton>
                {appBgUri ? (
                  <AppButton size="sm" variant="secondary" fullWidth onClick={restoreDefaultBg}>
                    {tr('恢复默认')}</AppButton>
                ) : null}
              </div>
              <input
                ref={bgFileRef} aria-label="软件背景图片"
                className="settings-file-input"
                type="file"
                accept="image/*"
                onChange={(event) => { onBgFile(event.currentTarget.files?.[0]); event.currentTarget.value = ''; }}
              />
            </>
          ) : null}
        </GlassCard>

        {/* ── Section: 屏幕方向 ── */}
        <SettingsSectionHeader text={tr('屏幕方向')} />
        <GlassCard>
          <div className="settings-card-title-row__left">
            <span className="settings-card-icon">
              <IconScreenRotation />
            </span>
            <span className="settings-card-title-row__label settings-card-title-row__label--semibold">
              {tr('方向锁定')}</span>
          </div>
          <div className="settings-spacer-12" />
          <SettingsSegmentedPillSelector
            options={[
              [0, tr('跟随系统')],
              [1, tr('锁定竖屏')],
              [2, tr('锁定横屏')],
            ]}
            selected={orientationLock}
            onSelect={(next) => {
              setOrientationLock(next);
              /*
               * Kotlin（`SettingsTabScreen.kt:111-112` + `MainActivity.kt:1191`）：
               *   `orientationLockVal = prefs.screenOrientationLock`
               *   `onOrientationLockChange = { viewModel.updateScreenOrientationLock(it) }`
               * 而 `MainViewModel.kt:411-413` 的 update 是 `prefs.set…` + **回写 state**，
               * `MainActivity.kt:398` 的 `DisposableEffect(orientationLock)` 观察的正是那个 state
               * —— 所以屏幕方向**当场就转**。
               *
               * 旧实现只写本地 state + 落库，store 从不动；而 `App.tsx:493` 的唯一消费方读的是
               * `useAppStore(s => s.screenOrientationLock)`。于是设置页里点「锁定横屏」毫无反应，
               * 要等下一次冷启动 `bootstrapLibrary()` 读库才生效 —— 「看起来能点、实际不生效」。
               */
              void setScreenOrientationLockPreference(next);
            }}
          />
        </GlassCard>

        {/* ── Section: 画面与性能 ── */}
        <SettingsSectionHeader text={tr('画面与性能')} />
        <GlassCard>
          <div className="settings-card-title-row__left">
            <span className="settings-card-icon">
              <IconAutoAwesome />
            </span>
            <div style={{ minWidth: 0 }}>
              <div className="settings-card-title-row__label settings-card-title-row__label--semibold">
                {tr('渲染画质')}</div>
              {/* Kotlin L604-608 `Column { Text(str.t("渲染画质"), SemiBold); Text(tr("极致在实时玻璃上增加边缘折射"),
                  style = bodySmall, color = onSurfaceVariant) }` —— 这行说明此前整段缺失。 */}
              <div style={{ fontSize: 11, color: 'var(--color-medium-gray)' }}>
                {tr('极致在实时玻璃上增加边缘折射')}
              </div>
            </div>
          </div>
          <div className="settings-spacer-10" />
          <SettingsSegmentedPillSelector
            options={[
              [-1, tr('极简')],
              [0, tr('流畅')],
              [1, tr('均衡')],
              [2, tr('高')],
              [3, tr('极致')],
            ]}
            selected={renderQuality}
            onSelect={(next) => {
              const normalized = Math.max(-1, Math.min(3, next));
              setRenderQuality(normalized);
              setRuntimeRenderQuality(normalized);
              void persist((settings) => settings.setInt('render_quality', normalized));
            }}
          />
        </GlassCard>

        {/* ── Haptics (触控反馈) — no section header in Android ── */}
        <GlassCard>
          <div className="settings-card-title-row">
            <div className="settings-card-title-row__left">
              <span className="settings-card-icon">
                <IconVibration />
              </span>
              <div style={{ minWidth: 0 }}>
                <div className="settings-card-title-row__label settings-card-title-row__label--semibold">
                  {tr('触控反馈')}</div>
                <div style={{ fontSize: 11, color: 'var(--color-medium-gray)' }}>
                  点按与滑动时的震动确认
                </div>
              </div>
            </div>
            <AppSwitch
              checked={hapticsEnabled}
              onCheckedChange={(next) => {
                /*
                 * Kotlin 权威链（两处，缺一不可）：
                 *  ① `SettingsTabScreen.kt:113-114` `hapticsEnabledVal` / `onHapticsChange`
                 *     ← `MainActivity.kt:1193 onHapticsChange = { viewModel.updateHapticsEnabled(it) }`
                 *     ← `MainViewModel.kt:420-423 prefs.hapticsEnabled = enabled; _hapticsEnabled.value = enabled`
                 *     → 写 store（= `App` 根 `MotionProvider.hapticsEnabled` + `HapticsGate.enabled`），
                 *       整棵树的下一次渲染就换闸门。
                 *  ② `SquishyToggleSwitch.flip()`（`SquishyToggle.kt:125-131`）在
                 *     `onCheckedChange?.invoke(nv)` **之后**紧接一句
                 *     `haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)`
                 *     —— 开关自己的那一声确认，**一次翻转一次**，不是每帧。
                 *
                 * 为什么是一次而不是两次、为什么走 `useAppHaptics()`：`haptics` 在
                 * Kotlin 里是 `val haptics = LocalHapticFeedback.current`（`SquishyToggle.kt`
                 * 组合期取值），而 `MainActivity.kt:456-458` 在 `hapticsEnabled == false` 时
                 * 提供的是 `MutingHapticFeedback` —— 于是这句话用的是**翻转前**的组合值：
                 * 关掉时仍会响一声（此刻还是真实现），打开时静音（此刻还是空实现）。
                 * 本端口用同一个旧值语义：`haptics` 由当前渲染的 `MotionContext.hapticsEnabled`
                 * 记忆化（`AppHaptics` 内部先看 `HapticsGate.enabled`、再看 `enabled()`），
                 * 而 store 更新要等本次提交后的 `useEffect` 才落到 `HapticsGate`，
                 * 所以这里**照抄一次无条件调用**即可，不必也不该自己判 `next`。
                 *
                 * `TextHandleMove` → `HAPTIC_TABLE.SELECTION`（8ms / amplitude 48，最轻一档；
                 * 与 `WenkuGlass.tsx:213` 同一映射）。旧实现在这里直调 `navigator.vibrate(12)`：
                 * iOS Safari/WKWebView 从不实现 Vibration API（E28/E47），等于**永远不震**；
                 * 且它挂在 `if (next)` 上，方向也与 Kotlin 相反。
                 */
                void setHapticsEnabledPreference(next);
                haptics.perform(HAPTICS_TOGGLE_TICK);
              }}
              ariaLabel={tr('触控反馈')}
            />
          </div>
        </GlassCard>

        {/* ── Section: 翻页效果 ── */}
        <SettingsSectionHeader text={tr('翻页效果')} />
        <GlassCard>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {PAGE_TURN_TYPES.map((turnType) => (
              <SettingsPageTurnSelectorRow
                key={turnType.id}
                // PageTurnType carries the Kotlin raw strings; translate at the render point
                // so switching the interface language updates the rows.
                title={tr(turnType.title)}
                description={tr(turnType.description)}
                type={pageTurnTypeOf(turnType.id)}
                selected={pageTurnMode === turnType.id}
                onClick={() => {
                  setPageTurnMode(turnType.id);
                  void persist((settings) => settings.setInt('page_turn_mode', turnType.id));
                }}
              />
            ))}
          </div>
        </GlassCard>

        {/* ── Section: 神回（GodMoment）设置分组 ── */}
        <GodSettingsSection />

        {/* ── Section: 护眼与提醒 ── */}
        <SettingsSectionHeader text={tr('护眼与提醒')} />
        <GlassCard>
          <div className="settings-card-title-row__left">
            <span className="settings-card-icon">
              <IconTimer />
            </span>
            <span className="settings-card-title-row__label settings-card-title-row__label--semibold">
              {tr('定时休息')}</span>
          </div>
          <div className="settings-spacer-8" />
          <SettingsSegmentedPillSelector
            options={[
              [0, tr('关')],
              [15, tr('15分')],
              [30, tr('30分')],
              [45, tr('45分')],
              [60, tr('60分')],
            ]}
            selected={
              PRESET_REST_MINUTES.includes(restReminderMinutes) ? restReminderMinutes : -1
            }
            onSelect={(next) => {
              setRestReminderMinutes(next);
              void persist((settings) => settings.setInt('rest_reminder_minutes', next));
            }}
          />
          <div className="settings-spacer-12" />
          <div className="settings-value-row">
            <span style={{ fontSize: 13, color: 'var(--color-medium-gray)' }}>
              {PRESET_REST_MINUTES.includes(restReminderMinutes)
                ? tr('自定义提醒时间')
                : `当前自定义：${restReminderMinutes} 分钟`}
            </span>
            <AppButton size="sm" variant="secondary" onClick={() => setShowCustomMinutes(true)}>
              {tr('自定义')}</AppButton>
          </div>

          <div className="settings-spacer-12" />
          <hr className="settings-divider" />
          <div className="settings-spacer-12" />
          <div className="settings-card-title-row">
            <div className="settings-card-title-row__left">
              <span className="settings-card-icon">
                <IconNightlight />
              </span>
              <span className="settings-card-title-row__label settings-card-title-row__label--semibold">
                {tr('夜间模式')}</span>
            </div>
            <AppSwitch
              checked={autoNightMode}
              onCheckedChange={(next) => {
                setAutoNightMode(next);
                // 走 store 的单一入口：写 `data-theme` + 落库（App.tsx 监听 store 换肤）
                void setAutoNightModePreference(next);
                void persist((settings) => settings.setBoolean('auto_night_mode', next));
              }}
              ariaLabel={tr('夜间模式')}
            />
          </div>

          <div className="settings-spacer-12" />
          <hr className="settings-divider" />
          <div className="settings-spacer-12" />
          <div className="settings-card-title-row">
            <div className="settings-card-title-row__left">
              <span className="settings-card-icon">
                <IconRemoveRedEye />
              </span>
              <span className="settings-card-title-row__label settings-card-title-row__label--semibold">
                {tr('护眼滤镜')}</span>
            </div>
            <AppSwitch
              checked={blueLightFilter}
              onCheckedChange={(next) => {
                setBlueLightFilter(next);
                void persist((settings) => settings.setBoolean('blue_light_filter', next));
              }}
              ariaLabel={tr('护眼滤镜')}
            />
          </div>

          <div className="settings-spacer-12" />
          <hr className="settings-divider" />
          <div className="settings-spacer-12" />
          <div className="settings-card-title-row">
            <div className="settings-card-title-row__left">
              <span className="settings-card-icon">
                <IconWifi />
              </span>
              <div style={{ minWidth: 0 }}>
                <div className="settings-card-title-row__label settings-card-title-row__label--semibold">
                  {tr('仅 Wi-Fi 预加载漫画')}</div>
                <div style={{ fontSize: 11, color: 'var(--color-medium-gray)' }}>
                  开启后移动网络不会提前下载后面的页，更省流量
                </div>
              </div>
            </div>
            <AppSwitch
              checked={preloadWifiOnly}
              onCheckedChange={(next) => {
                setPreloadWifiOnly(next);
                void persist((settings) => settings.setBoolean('preload_wifi_only', next));
              }}
              ariaLabel={tr('仅 Wi-Fi 预加载漫画')}
            />
          </div>

          {blueLightFilter ? (
            <>
              <div className="settings-spacer-10" />
              <div className="settings-value-row">
                <span className="settings-value-row__label">{tr('当前强度')}</span>
                <span className="settings-value-row__value">
                  {Math.round(blueLightAlpha * 100)}%
                </span>
              </div>
              <div className="settings-spacer-6" style={{ height: 6 }} />
              <SettingsSlider
                value={blueLightAlpha}
                min={0}
                max={1}
                step={0.01}
                onChange={(next) => {
                  setBlueLightAlpha(next);
                  void persist((settings) => settings.setFloat('blue_light_alpha', next));
                }}
                startText="0"
                endText="100"
                bubbleText={`${Math.round(blueLightAlpha * 100)}%`}
              />
            </>
          ) : null}
        </GlassCard>

        {/* ── Section: 隐私与安全 ── */}
        <SettingsSectionHeader text={tr('隐私与安全')} />
        <GlassCard>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              padding: 16,
              marginLeft: -16,
              marginRight: -16,
              marginTop: -16,
            }}
          >
            <span className="settings-card-icon" style={{ width: 24, height: 24 }}>
              <IconShield />
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div
                className="settings-card-title-row__label settings-card-title-row__label--semibold"
                style={{ fontSize: 15 }}
              >
                {tr('隐私模式')}</div>
              <div style={{ fontSize: 12, color: 'var(--color-medium-gray)' }}>
                {privacyModeEnabled
                  ? tr('已开启 · 分类密码保护与无痕阅读')
                  : tr('设置 6 位密码，为分类加锁')}
              </div>
            </div>
            {!privacyModeEnabled ? (
              <AppSwitch
                checked={privacySwitchPending}
                onCheckedChange={(wantOn) => {
                  if (wantOn) {
                    setNewPinMode('setup');
                    setPrivacySwitchPending(true);
                    setShowPinSetup(true);
                  } else {
                    setPrivacySwitchPending(false);
                  }
                }}
                ariaLabel={tr('隐私模式')}
              />
            ) : (
              <button
                type="button"
                className="settings-link-btn"
                onClick={() => setShowManageVerify(true)}
              >
                {tr('管理')}</button>
            )}
          </div>
        </GlassCard>

        {/* SettingsTabScreen.kt:947-960. iOS delegates proxy and DNS to the system. */}
        <SettingsSectionHeader text={appLanguage === AppLanguage.EN ? 'Network toolbox' : '网络工具箱'} />
        <SettingsNavigationCard
          title={appLanguage === AppLanguage.EN ? 'Network toolbox' : '网络工具箱'}
          symbol="Wifi"
          subtitle={appLanguage === AppLanguage.EN ? 'Connection status and troubleshooting' : '查看连接状态，排查网络问题'}
          testId="network_toolbox_entry"
          onClick={() => setRoute('networkToolbox')}
        />

        {/* ── Section: 存储管理（Kotlin `SettingsTabScreen.kt:939-950`）──
            ```
            SettingsNavigationCard(
                title = str.t("缓存管理"),
                subtitle = str.t("查看存储占用与离线文件"),
                symbol = WenkuSymbol.Folder,
                onClick = open
            )
            ```
            —— 副标题是 Kotlin 原文的 `查看存储占用与离线文件`（词表里有对应英文
            `Storage use and offline files`）；此前 iOS 写的是自造的
            `查看应用占用，清理缓存与离线数据`（词表里没有，英文界面永远是中文），
            图标也换成了 `CleaningServices` 而不是 Kotlin 的 `WenkuSymbol.Folder`。 */}
        <SettingsSectionHeader text={tr('存储管理')} />
        <SettingsNavigationCard
          title={tr('缓存管理')}
          symbol="Folder"
          subtitle={tr('查看存储占用与离线文件')}
          onClick={() => setRoute('cacheManagement')}
        />

        {/* ── Section: 数据管理（Kotlin `SettingsTabScreen.kt:952-960`）──
            ```
            item(key = "user_backup") {
                SettingsSection(str.t("数据管理")) {
                    SettingsNavigationCard(
                        str.t("设备互传与备份"), WenkuSymbol.Sync,
                        modifier = Modifier.testTag("device_transfer_entry"),
                        onClick = { com.example.transfer.TransferManager.get(context).show() }
                    )
                }
            }
            ```
            —— 这一节此前在 iOS 侧**整节缺失**（只有「数据备份」，没有「数据管理」）。
            Android 里是两节：「数据管理」= 一行导航入口（跳到设备互传），
            「数据备份」在 iOS 侧承担导出/恢复卡片。这里**新增**导航节，
            既有的「数据备份」卡片保持不动（它的内容属于设备互传页）。 */}
        <SettingsSectionHeader text={tr('数据管理')} />
        <SettingsNavigationCard
          title={tr('设备互传与备份')}
          symbol="Sync"
          testId="device_transfer_entry"
          onClick={() => setRoute('deviceTransfer')}
        />
        {/*
          1.6.11 新增：密码箱入口（`SettingsTabScreen.kt:960-965`，testTag `credential_vault_entry`）。
          与「设备互传」同属「数据管理」分组，且排在它**后面** —— 顺序照 Kotlin。
        */}
        <SettingsNavigationCard
          title={tr('密码箱')}
          symbol="Shield"
          testId="credential_vault_entry"
          onClick={() => setRoute('credentialVault')}
        />

        {/* ── Section: 数据备份 ── */}
        <SettingsSectionHeader text="数据备份" />
        <GlassCard><h3 style={{ margin: '0 0 8px' }}>{tr('设备互传')}</h3><p style={{ margin: '0 0 12px', fontSize: 14 }}>向附近设备迁移书籍、收藏、标注和设置。</p><AppButton size="sm" onClick={() => setRoute('deviceTransfer')}>打开设备互传</AppButton></GlassCard>
        <GlassCard>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <p style={{ margin: 0, fontSize: 14, lineHeight: 1.6 }}>
              {appLanguage === AppLanguage.EN
                ? 'Back up books, files, annotations, favorites, reading history and settings. Sign-in credentials are excluded.'
                : '备份书籍、原文件、标注、收藏、阅读记录与设置。登录凭据不包含在备份中。'}
              {nativeBackupAvailable && (appLanguage === AppLanguage.EN
                ? ' Protected categories and protected favorites are also excluded.'
                : '受保护的分类和收藏也不导出。')}
            </p>
            <div style={{ display: 'flex', gap: 12 }}>
              <AppButton
                size="sm"
                variant="primary"
                disabled={backupBusy}
                onClick={() => {
                  void handleExport();
                }}
              >
                {backupBusy ? '正在处理…' : appLanguage === AppLanguage.EN ? 'Export backup' : '导出备份'}
              </AppButton>
              {/* Kotlin L1293–1295: `importBackupLauncher.launch(arrayOf(...))` —
                  picking a file only opens the confirm dialog; the restore itself waits for
                  the confirm button (L163–198).
                  iOS 原生：`.ciallo` / `.zip` 必须走 `ReaderDocuments.pickTransfer`，
                  由原生复制 + `ReaderTransferArchive.extract` 校验，绝不整包读进 JS。 */}
              <AppButton
                size="sm"
                variant="secondary"
                disabled={backupBusy || restoreInspecting}
                onClick={() => {
                  if (nativeBackupAvailable) {
                    void pickPortableArchive();
                    return;
                  }
                  void getPlatform().documents.pickFile({ accept: '.json,.zip,.ciallo', multiple: false })
                    .then((files) => {
                      const file = files[0];
                      if (file !== undefined) onRestorePicked(new File([file.bytes as Uint8Array<ArrayBuffer>], file.name, { type: file.mime }));
                    }).catch((error: unknown) => showToast(error instanceof Error ? error.message : '无法打开备份文件'));
                }}
              >
                {restoreInspecting ? '正在读取…' : '恢复备份'}
              </AppButton>
              {/* 旧导出通道是 JSON 信封；原生文件选择器只接受 ZIP/数据包，
                  因此保留一条显式的旧版 JSON 入口（读取量受 16 MiB 信封上限约束）。 */}
              {nativeBackupAvailable ? (
                <AppButton
                  size="sm"
                  variant="tertiary"
                  disabled={backupBusy || restoreInspecting}
                  onClick={() => {
                    void getPlatform().documents.pickFile({ accept: '.json', multiple: false })
                      .then((files) => {
                        const file = files[0];
                        if (file !== undefined) onRestorePicked(new File([file.bytes as Uint8Array<ArrayBuffer>], file.name, { type: file.mime }));
                      }).catch((error: unknown) => showToast(error instanceof Error ? error.message : '无法打开备份文件'));
                  }}
                >
                  恢复旧版 JSON
                </AppButton>
              ) : null}
            </div>
          </div>
        </GlassCard>

        {/* ── 自动备份 — Android `TransferScreen.kt` L186-193 / L405-430 ──
            开关写 `auto_backup_enabled`（默认 false）；目录是应用私有 `backups/auto`
            （无 SAF，见 `@platform/autoBackupRuntime`）；`立即备份` 走
            `AutoBackup.backupNow()`，结果落 `auto_backup_last_result`。 */}
        <GlassCard>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
              }}
            >
              <span style={{ fontWeight: 700, fontSize: 15 }}>{tr('自动备份')}</span>
              <AppSwitch
                checked={autoBackup.enabled}
                onCheckedChange={onAutoBackupToggle}
                ariaLabel={tr('自动备份')}
              />
            </div>
            <p style={{ margin: 0, fontSize: 14, lineHeight: 1.6 }}>
              {appLanguage === AppLanguage.EN
                ? 'On launch or return, the app backs up if 12 hours have passed and keeps the latest 3 copies. Deleting the app also deletes these copies. Before reinstalling, use “Export backup” to save a copy outside the app.'
                : '启动或回到前台时，距上次备份满 12 小时才备份，保留最近 3 份。删除应用会一并删除自动备份。重装前请用「导出备份」保存到应用外。'}
            </p>
            <p
              style={{ margin: 0, fontSize: 12, color: 'var(--color-medium-gray)' }}
              data-testid="auto_backup_status"
            >
              {autoBackupStatusText(autoBackup)}
            </p>
            <p style={{ margin: 0, fontSize: 12 }} data-testid="auto_backup_last_result">
              {autoBackupResultText(autoBackup, autoBackupMessage)}
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
              <AppButton
                size="sm"
                variant="primary"
                disabled={autoBackupBusy}
                onClick={runAutoBackupNow}
              >
                {autoBackupBusy ? tr('备份中…') : tr('立即备份')}
              </AppButton>
              <AppButton size="sm" variant="secondary" onClick={onChooseAutoBackupFolder}>
                {appLanguage === AppLanguage.EN ? 'Use app folder' : '使用应用内目录'}
              </AppButton>
              <AppButton size="sm" variant="secondary" onClick={onResetAutoBackupFolder}>
                {tr('重置目录')}
              </AppButton>
              <AppButton size="sm" variant="secondary" onClick={onPruneAutoBackups}>
                {tr('清理旧备份')}
              </AppButton>
            </div>
            {autoBackup.restorable && autoBackup.latest !== null ? (
              <AppButton size="sm" variant="secondary" onClick={() => setAutoRestoreSnapshot(autoBackup.latest)}>
                {tr('从自动备份恢复')}
              </AppButton>
            ) : null}
          </div>
        </GlassCard>

        {/* ── Section: 帮助手册 ── */}
        <SettingsSectionHeader text={tr('帮助手册')} />
        {/* Kotlin L1306–1339 + L1445–1451 — `GlassCard(testTag("library_help_entry_card"),
           clickableWithFeedback { showHelpBottomSheet = true })` then
           `if (showHelpBottomSheet) LibraryHelpBottomSheet(onDismissRequest = …,
           onOpenSourceManager = { onOpenSourceManager?.invoke() })`. */}
        <SettingsNavigationCard
          title={tr('书库使用手册')}
          symbol="Help"
          testId="library_help_entry_card"
          onClick={() => {
            setShowHelpBottomSheet(true);
          }}
        />

        {/* ── Kotlin `SettingsTabScreen.kt:973-975` Section 8 — About ──
            `item(key = "settings-关于", span = { GridItemSpan(maxLineSpan) }) {
                SettingsSection(str.t("关于")) { GlassCard(…testTag("software-info")) { … } } }`
            —— 卡片本体（Ciallo Reader / 版本 / 检查更新 / GitHub 发布页 / Star）早已移植在下面，
            但**节标题一直没渲染**，所以 Android 的「关于」这一节在 iOS 上整体不可见。
            这一行就是补上那个缺失的分节头。 */}
        <SettingsSectionHeader text={tr('关于')} />
        {/* Kotlin L1341–1435: Section 8 — About + 检查更新 */}
        <GlassCard>
          <div className="settings-about">
            {/* Kotlin L1351–1356 */}
            <h3 className="settings-about__name">Ciallo Reader</h3>
            <div className="settings-spacer-4" />
            {/* Kotlin L1358–1367: `packageManager.getPackageInfo(...).versionName
                ?: BuildConfig.VERSION_NAME` with a `catch` fallback, rendered as
                `str.version(versionName)`. The port supplies the value (native =
                CFBundleShortVersionString, preview = pinned baseline); on failure the
                row degrades to a neutral "版本 未知" instead of surfacing the raw
                internal exception (Kotlin never shows one — it falls back to a version). */}
            <p className="settings-about__version">
              {appVersion !== null
                ? `${tr('版本')} ${appVersion}`
                : appVersionError !== null
                  ? `${tr('版本')} ${tr('状态未知')}`
                  : '版本读取中…'}
            </p>
            <div className="settings-spacer-10" />

            {/* Kotlin L1369–1384 */}
            <AppButton
              size="sm"
              disabled={updateChecking}
              onClick={() => {
                onCheckUpdate();
              }}
            >
              {updateChecking ? tr('检查中…') : tr('检查更新')}
            </AppButton>

            {/* Kotlin L1385–1388: `updateMessage?.let { Spacer(6.dp); Text(it, 10.sp) }` */}
            {updateMessage !== null ? (
              <>
                <div className="settings-spacer-6" style={{ height: 6 }} />
                <p className="settings-about__update">{updateMessage}</p>
              </>
            ) : null}

            {/* Kotlin L1390–1396: shown when a check ran, no APK is being handled, and the
                verdict is NOT "已是最新版本" (`!updateMessage.contains("最新版本")`). */}
            {updateMessage !== null &&
            appUpdateState.release === null &&
            !updateMessage.includes('最新版本') ? (
              <button
                type="button"
                className="settings-about__textbtn"
                onClick={() => {
                  // Kotlin L1392-1393 `runCatching { … }.onFailure { toast("无法打开发布页，请检查浏览器。") }`
                  void updateIo.openUri(updateReleaseUrl ?? updateIo.releaseNotesUrl ?? GITHUB_LATEST_URL).catch(() => {
                    showToast(tr('无法打开发布页，请检查浏览器。'));
                  });
                }}
              >
                {updateIo.releaseNotesLabel ?? tr('GitHub 发布页')}
              </button>
            ) : null}

            {/* Android 1.6.4 SettingsTabScreen L1040-1048：
                ```
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    WenkuTextButton(str.t("更新目录"), onClick = { showReleaseHistory = true },
                        modifier = Modifier.weight(1f), compact = true, wenkuSymbol = WenkuSymbol.Document)
                    WenkuTextButton("GitHub", onClick = {
                        runCatching { uriHandler.openUri(UPDATE_REPOSITORY) }
                            .onFailure { AppToast.makeText(context, tr("无法打开 GitHub"), …).show() }
                    }, modifier = Modifier.weight(1f), compact = true, wenkuSymbol = WenkuSymbol.External)
                }
                ```
                —— 「更新目录」与「GitHub」是**并排的两个等宽按钮**（此前 iOS 只渲染了前者，
                GitHub 那个连 `tr("无法打开 GitHub")` 的失败提示一起缺失）。 */}
            <div style={{ display: 'flex', gap: 12 }}>
              <button
                type="button"
                className="settings-about__textbtn"
                style={{ flex: 1 }}
                onClick={() => setShowReleaseHistory(true)}
              >
                {tr('更新目录')}
              </button>
              <button
                type="button"
                className="settings-about__textbtn"
                style={{ flex: 1 }}
                onClick={() => {
                  void updateIo.openUri(updateIo.projectUrl ?? UPDATE_REPOSITORY).catch(() => {
                    showToast(tr('无法打开 GitHub'));
                  });
                }}
              >
                GitHub
              </button>
            </div>

            {/* Kotlin L1397–1401 */}
            {appUpdateState.release !== null ? (
              <button
                type="button"
                className="settings-about__textbtn"
                onClick={() => {
                  updateIo.showAppUpdateSheet();
                }}
              >
                {appUpdateState.transferring
                  ? tr('查看下载进度')
                  : appUpdateState.hasPackage
                    ? tr('继续安装更新')
                    : tr('查看更新')}
              </button>
            ) : null}

            {/* Kotlin SettingsTabScreen.kt L1035–1039：
                `Spacer(12.dp)` + `HorizontalDivider` + `Spacer(12.dp)` +
                `StartupDiagnosticsExportButton(Modifier.fillMaxWidth())` + `Spacer(12.dp)` */}
            <div className="settings-spacer-12" />
            <hr className="settings-divider" />
            <div className="settings-spacer-12" />
            <StartupDiagnosticsExportButton ports={diagnosticsPorts} />
            <div className="settings-spacer-12" />
          </div>
        </GlassCard>

        {/* ── Kotlin L1049–1090: `item(key = "language_section")` + `item(key = "language_card")`
            —— 界面语言。选项值 0/1 ↔ ZH/EN，与 Kotlin `listOf(0 to str.t("中文"), 1 to "English")`
            一致；`"English"` 在词表里的 value 仍是 `"English"`，所以英文那一项保持字面量。 */}
        <SettingsSectionHeader text={tr('界面语言')} />
        <GlassCard>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <span style={{ fontWeight: 700, fontSize: 15 }}>{tr('界面语言')}</span>
            <span style={{ fontSize: 12, color: 'var(--color-medium-gray)' }}>
              {tr('切换后立即生效，无需重启。')}
            </span>
            <SettingsSegmentedPillSelector
              options={[
                [0, tr('中文')],
                [1, 'English'],
              ]}
              selected={appLanguage === AppLanguage.EN ? 1 : 0}
              onSelect={(index) => {
                // Kotlin: `AppLocale.language = language` + `prefs.appLanguage = language.tag`
                void setAppLanguagePreference(index === 1 ? AppLanguage.EN : AppLanguage.ZH);
              }}
            />
          </div>
        </GlassCard>
      </div>

      {/* ── Kotlin L160–162: the hidden `OpenDocument()` target. Picking a file sets
          `restoreFile`, which opens the confirm dialog above. ── */}
      {showReleaseHistory ? (
        <ReleaseHistoryDialog
          onDismiss={() => setShowReleaseHistory(false)}
          {...(appVersion !== null ? { installedVersion: appVersion } : {})}
        />
      ) : null}

      <input
        ref={restoreFileRef}
        className="settings-file-input"
        type="file"
        accept="application/zip,application/octet-stream"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          onRestorePicked(file);
        }}
      />

      {/* ── Kotlin L163–198: the 恢复备份 confirm AlertDialog ── */}
      {restoreFile !== null ? (
        <RestoreBackupDialog
          busy={backupBusy}
          onConfirm={() => {
            void handleImport();
          }}
          onDismiss={dismissRestore}
        />
      ) : null}

      {/* ── 便携归档（`.ciallo`）的恢复确认：预览来自原生解包校验，
          确认后才以 REPLACE 模式导入；含受保护内容时先引导设置本机 PIN。 ── */}
      {restorePortable !== null ? (
        <RestoreBackupDialog
          busy={backupBusy}
          summary={portableRestoreSummary(restorePortable.archive.preview)}
          warnings={restorePortable.archive.preview.warnings}
          needsPin={restoreNeedsPrivacy}
          onEnablePrivacy={() => {
            dismissPortableRestore();
            setNewPinMode('setup');
            setPrivacySwitchPending(true);
            setShowPinSetup(true);
          }}
          onConfirm={() => {
            void handleImportPortable();
          }}
          onDismiss={dismissPortableRestore}
        />
      ) : null}

      {/* ── 自动备份的恢复确认（Kotlin `MainViewModel` L798-831 `_restoreOffer` 的弹窗） ── */}
      {autoRestoreSnapshot !== null ? (
        <AutoBackupRestoreDialog
          snapshot={autoRestoreSnapshot}
          onClose={() => {
            setAutoRestoreSnapshot(null);
            void refreshAutoBackup();
          }}
        />
      ) : null}

      {/* ── Kotlin L1465–1502: the 新建分类 AlertDialog. Android never sets
          `showAddCategoryDialog = true`; kept verbatim (see the file header). ── */}
      {showAddCategoryDialog ? (
        <AddCategoryDialog
          value={newCategoryText}
          onValueChange={setNewCategoryText}
          onConfirm={() => {
            if (newCategoryText.trim() === '') return;
            const name = newCategoryText.trim();
            if (props.onAddCategory !== undefined) {
              props.onAddCategory(name);
            } else {
              useAppStore.setState((state) => ({
                categories: [
                  ...state.categories,
                  { id: nextCategoryId(state.categories), name, isProtected: false },
                ],
              }));
            }
            setNewCategoryText('');
            setShowAddCategoryDialog(false);
            showToast(tr('新建成功'));
          }}
          onDismiss={() => setShowAddCategoryDialog(false)}
        />
      ) : null}

      {/* ── Overlays ── */}
      {showCustomMinutes ? (
        <CustomMinutesDialog
          current={
            PRESET_REST_MINUTES.includes(restReminderMinutes)
              ? 15
              : restReminderMinutes
          }
          onConfirm={(minutes) => {
            setRestReminderMinutes(minutes);
            void persist((settings) => settings.setInt('rest_reminder_minutes', minutes));
            setShowCustomMinutes(false);
          }}
          onDismiss={() => setShowCustomMinutes(false)}
        />
      ) : null}

      {showPinSetup ? (
        <PrivacyPinOverlay
          mode={newPinMode}
          onPinSet={async (pin) => {
            const changed = changingPinRef.current;
            const ok = changed && changingPinOld.current !== null ? await getPrivacyService().change(changingPinOld.current, pin) : await getPrivacyService().enable(pin);
            if (ok) {
              setPrivacyModeEnabled(true);
              setPrivacySwitchPending(false);
              setShowPinSetup(false);
              setShowManageWindow(getPlatform().appLifecycle.isForeground());
              // Kotlin L1551-1555：只有「改密」这条路径在设置新 PIN 成功后弹
              // `AppToast.makeText(context, "密码已更新", LENGTH_SHORT)`。
              // 首次开启隐私模式（Kotlin 的 SETUP 模式）没有这句 toast。
              if (changingPinRef.current) showToast(tr('密码已更新'));
              changingPinRef.current = false;
              changingPinOld.current = null;
            } else {
              throw new Error('密码设置失败，请重新验证原密码');
            }
          }}
          onDismiss={() => {
            // 同上：放弃这次「设置新 PIN」⇒ 改密流程未完成，清标记。
            changingPinRef.current = false;
            changingPinOld.current = null;
            setShowPinSetup(false);
            setPrivacySwitchPending(false);
          }}
        />
      ) : null}

      {showManageVerify ? (
        <PrivacyPinOverlay
          mode="verify"
          onPinVerified={async (pin) => {
            if (await getPrivacyService().verify(pin)) {
              setShowManageVerify(false);
              setShowManageWindow(true);
              return true;
            }
            return false;
          }}
          onDismiss={() => setShowManageVerify(false)}
        />
      ) : null}

      {showChangePin ? (
        <PrivacyPinOverlay
          mode="change-old"
          onPinVerified={async (pin) => {
            if (!(await getPrivacyService().verify(pin))) return false;
            changingPinOld.current = pin;
            setShowChangePin(false);
            // 接下来的「设置新 PIN」属于改密流程（Kotlin L1551-1556 的 `onPinSet`）。
            changingPinRef.current = true;
            setNewPinMode('change-new');
            setShowPinSetup(true);
            return true;
          }}
          onDismiss={() => {
            // 取消改密的**验证**步 ⇒ 后面的「设置新 PIN」不会发生，清掉标记，
            // 否则下次首次开启隐私模式会误弹「密码已更新」。
            changingPinRef.current = false;
            changingPinOld.current = null;
            setShowChangePin(false);
          }}
        />
      ) : null}

      {showDisableVerify ? (
        <PrivacyPinOverlay
          mode="verify"
          onPinVerified={async (pin) => {
            if (await getPrivacyService().disable(pin)) {
              setPrivacyModeEnabled(false);
              setShowDisableVerify(false);
              setShowManageWindow(false);
              showToast(tr('隐私模式已关闭'));
              return true;
            }
            return false;
          }}
          onDismiss={() => setShowDisableVerify(false)}
        />
      ) : null}

      {protectionRemovalId !== null ? (
        <CategoryProtectionRemovalOverlay
          categoryId={protectionRemovalId}
          onDismiss={() => setProtectionRemovalId(null)}
        />
      ) : showManageWindow ? (
        <PrivacyManageOverlay
          categories={categories}
          incognitoEnabled={incognitoBrowsingEnabled}
          favoritesProtected={favoritesProtected}
          onToggleIncognito={(enabled) => {
            void getServices().settings.setBoolean('incognito_browsing_enabled', enabled).then(() => setIncognitoBrowsingEnabled(enabled))
              .catch(() => showToast('无痕设置保存失败，请重试'));
          }}
          onToggleFavoritesProtected={(enabled) => {
            void getServices().settings.setBoolean('favorites_protected', enabled).then(() => setFavoritesProtected(enabled))
              .catch(() => showToast('收藏保护设置保存失败，请重试'));
          }}
          onToggleCategoryProtected={(id, protectedFlag) => {
            if (!protectedFlag) {
              setProtectionRemovalId(id);
              return;
            }
            void protectCategory(id).catch(() => showToast('分类保护保存失败，请重试'));
          }}
          onChangePin={() => {
            setShowManageWindow(false);
            setShowChangePin(true);
          }}
          onDisablePrivacy={() => {
            setShowManageWindow(false);
            setShowDisableVerify(true);
          }}
          onDismiss={() => setShowManageWindow(false)}
        />
      ) : null}

      {/* ── Kotlin L1445–1451: `if (showHelpBottomSheet) { LibraryHelpBottomSheet(
            onDismissRequest = { showHelpBottomSheet = false },
            onOpenSourceManager = { onOpenSourceManager?.invoke() }) }` ──
          The real port replaced the old placeholder dialog (and its two invented
          "将在后续移植中接入" strings). `deleteStaleDownloadTemps` is left undefined,
          which is exactly the Kotlin path where the sheet has no platform IO injected —
          the 清除临时文件 action then stays inert instead of faking a deletion count. */}
      {showHelpBottomSheet ? (
        <LibraryHelpBottomSheet
          onDismissRequest={() => {
            setShowHelpBottomSheet(false);
          }}
          onOpenSourceManager={() => {
            setShowHelpBottomSheet(false);
            if (props.onOpenSourceManager !== undefined) {
              props.onOpenSourceManager();
            } else {
              setRoute('sourceManagement');
            }
          }}
        />
      ) : null}
    </div>
  );
}
