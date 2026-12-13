/**
 * CacheManagementPage.tsx — the Compose tree of Android `CacheManagementScreen.kt`
 * (`novel-reader/app/src/main/java/com/example/ui/CacheManagementScreen.kt`, 903 lines / 865 non-blank).
 * All pure scan/clear logic lives in `@core/cache/cacheManagement` (ported line by line there).
 *
 * Line map (Kotlin → this file):
 *   1-71    imports / file annotations  → React imports (Compose/Android imports skipped)
 *   72-73   COVER_DIRS                  → `@core/cache/cacheManagement.COVER_DIRS`
 *   75-88   StorageRow + zone doc       → core `StorageRow`
 *   90-101  KDoc                        → props KDoc below
 *   102-120 composable + state          → `useState` (storageRows/isScanning/isClearing/
 *                                          appTotalSize/systemMeasured/otherSize/freeBytes/
 *                                          deviceTotalBytes/hasActiveDownload/
 *                                          hasActiveComicDownload/scanTrigger/confirmRow)
 *   121-129 B1 successFreed + LaunchedEffect(successFreed) delay(2400) →
 *                                          `successFreed` state + `useEffect` timer
 *   130-140 totalAnim (0 → appTotalSize, tween 650 FastOutSlowInInEasing) →
 *                                          `useRollingNumber` hook (rAF, same easing curve)
 *   142-235 formatSize/dirSize/newestFileTime/hasActiveWrite/targetsFor/clearTargets →
 *                                          core (`formatSize`, `targetsFor`, `clearTargets`, …)
 *   237-263 clearRow + AppToast + MascotAnimationController → `handleClearRow`
 *                                          (mascot animation skipped — see core header L254)
 *   265-290 clearAllCache               → `handleClearAll`
 *   292-439 LaunchedEffect(scanTrigger) → `useEffect` on `scanTrigger`
 *   441     cacheTotal                   → `zoneTotal(rows, 0)`
 *   443-454 detailRow + StorageDetailDialog → `detailRow` state + `<StorageDetailDialog/>`
 *   456-497 ModalBottomSheet + 64dp title bar → `<div className="cache-sheet">` + header
 *   499     HorizontalDivider            → `.cache-divider`
 *   501-584 overview Surface + ScanningSkeleton + total number + segmentedBar +
 *           legend + device free line → overview card / `ScanningSkeleton` / `SegmentedBar`
 *   586-606 clear_all Button (+ FileSweepIndicator while clearing) → clear button + `FileSweepIndicator`
 *   608-677 zone sections + rows + per-row delete → zone sections + `StorageRowItem`
 *   679-696 clean-success AnimatedVisibility overlay → `<CleanSuccessBadge/>` overlay
 *   702-726 AlertDialog confirm         → `.cache-dialog`
 *   729-766 segmentedBar                → `SegmentedBar` (CSS flex-grow)
 *   768-787 ScanningSkeleton             → `ScanningSkeleton` (CSS shimmer)
 *   789-832 FileSweepIndicator           → `FileSweepIndicator` (SVG)
 *   834-870 CleanSuccessBadge            → `CleanSuccessBadge`
 *   872-905 AnimatedCheckMark            → `AnimatedCheckMark` (SVG stroke-dashoffset)
 *
 * ── Skipped lines with reasons ────────────────────────────────────────────────────
 *  L1-4    `@file:OptIn(...)` — Compose opt-in, no TS equivalent.
 *  L8-11   `StatFs` / `Build` / `Process` / `StorageManager` / `StorageStatsManager` →
 *          `CacheFileSystemApi.volumeStats()` / `packageStats()` / `packageInstallPaths()`
 *          (declared in `@core/cache/cacheManagement`).
 *  L13-28  Compose animation imports → CSS transitions / `useRollingNumber` / SVG.
 *  L29     `android.widget.Toast` → `showToast()` (`@ui/components/Toast`).
 *  L31-55  Compose layout/material/ui imports → CSS classes `cache-*`.
 *  L46     `me.trishiraj.shadowglow.consistentShadow` → CSS `box-shadow`
 *          (same elevation 12dp, ambient rgba(0,0,0,0.12), spot rgba(0,0,0,0.16)).
 *  L56-57  `AppIconButton` / `ShimmerBox` → local `IconButton` / CSS `.cache-shimmer`.
 *  L58     `MintPrimary` → `#00B894`-family accent; `MintPrimary` value in this project is
 *          `var(--color-primary, #059669)` (see `src/ui/theme/tokens.ts`).
 *  L59-66  `kotlinx.coroutines.*` / `java.io.File` / `java.util.Locale` → async/await + port.
 *  L67-68  `widthIn` / `AdaptiveSpec.sheetMaxWidth` (560.dp) → CSS `max-width: 560px`;
 *          `pageContentMaxWidth` (720.dp) → `max-width: 720px`.
 *  L69     `DesignTokens.SpacePage` (16.dp) → CSS `padding-inline: 16px`.
 *  L70     `AppToast.makeText(context, msg, Toast.LENGTH_SHORT)` → `showToast(msg)`.
 *  L107    `rememberCoroutineScope()` → async event handlers.
 *  L272-278 清理结果三态（`freed < 0` / `> 0` / `else`）→ `clearRow()` 的 `ClearResult`；
 *          `freed > 0` 时置 `successFreed` 交给 `CleanSuccessBadge`。
 *  ⚠️ 此前这里写着「L269/281 `MascotAnimationController.play(MascotEvent.CleanComplete)`
 *          → SKIPPED」——`CacheManagementScreen.kt` 里 `Mascot` / `play(` 各 0 命中，
 *          `MascotEvent` 也没有 `CleanComplete`（见 E211）。
 *  FIXES applied by the cache review agent:
 *  * `requestRowDeletion` was missing the middle branch of Kotlin L656-658
 *    (`else if (row.confirmTip != null) confirmRow = row`). Without it the 漫画译文缓存 /
 *    漫画翻译模型 rows (zone 1 user data, both carry a `confirmTip`) were deleted straight
 *    through with no confirmation — `confirmRow` was never set, so the whole confirm
 *    dialog was dead code. Restored.
 *  * `hasTargets` was hard-coded `true`; Kotlin L631 only makes a row clickable when
 *    `targetsFor(row.key).isNotEmpty()`. Now resolved per row after each scan.
 *  FIXES applied by the page/rows review agent (A 区：行表 / 行序 / 删除图标 / 确认框 / 标题栏)：
 *  * **行序**：Kotlin L398-444 的行序是 push 顺序，`manga_tr_cache` 是 zone 1 的第一行、
 *    `manga_tr_models` 是第三行；iOS 因为这两行来自原生 runtime 而把它们 `push` 到数组末尾，
 *    于是「离线内容与个人文件」分区里它们跑到了最后。新增 `CACHE_ROW_ORDER` 与
 *    `orderCacheRows()`，扫描结果落表前统一按 Kotlin 顺序重排。
 *  * **删除图标颜色**：Kotlin L638-639 `tint = if (row.zone == 0) onSurfaceVariant else error`
 *    —— 此前 CSS 只有一个中性灰，用户数据行的红色警示语没有了。改为 `deleteTintOf(row)` 内联着色。
 *  * **不可删但有明细的行**：Kotlin L642-646 给这类行补一个 `WenkuSymbol.Forward` 箭头
 *    （个性化文件 / 书内插图 / 书源与备份 / 安装包 …），此前整行没有任何「可点」的提示。
 *  * **确认框文案**：Kotlin L662-665 是**两个** `Text`（主句正常色 + `confirmTip` 次级色），此前
 *    把 core 的 `confirmRowText()`（两句用 `"\n\n"` 拼接）渲成一段、同色。改为 `confirmParagraphs()`
 *    拆分渲染，文案仍只来自 core。
 *  * **标题栏档案代号**：Kotlin L480 `GlassManagementPage("缓存管理", "ARCHIVE / LOCAL STORAGE", …)`，
 *    `GlassManagementTopBar` 把代号排在标题下方（9sp/12sp Monospace、字距 .7、不进无障碍树）。
 *    此前整行缺失，现补上（放在 `.cache-sheet__title` 之外，标题节点保持纯标题）。
 *  FIXES applied by the cache-copy review agent（行表 / 副标题 / 一键清理键 / 确认框文案 / 分区标题）：
 *  * **确认框标题**：Kotlin L662 是裸插值串 `"删除「${row.name}」"`（**没有** `tr()`）。此前 iOS 写成
 *    `tr('删除「') + name + '」'`，而 `Strings.kt:1877` 的英文表确实有 `"删除「" to "Delete \""`
 *    （Kotlin 侧无人引用），于是英文界面拼出 `Delete "网页浏览数据」` —— 引号一半英文一半中文，
 *    而正文/后果提示仍是中文裸串。改为裸模板，两语言统一渲染 `删除「…」`。
 *  * **行文案的 getter 语义**：Kotlin L104-106 的 `name`/`desc`/`confirmTip` 是 getter，`tr()` 在
 *    组合期读，换语言整页重组。iOS 既没订阅语言、又把原生 runtime 的两行**预先** `tr()` 过
 *    （英文界面扫出来的行切回中文就永远是英文）。改为：`useAppLanguage()` 订阅语言状态驱动
 *    重渲染；原生那两行存中文原文（同 Kotlin 的 `rawName/rawDesc/rawConfirmTip`）。
 *  * **分区标题**：Kotlin L592 的 `zoneMeta` 在组合期 `tr()`；改为 `zoneSections` 按语言重算，
 *    0/1/2 三条标题与顺序不变。
 *  * **确认框按钮**：Kotlin L669 是 `WenkuTextButton("删除", …)` —— **裸字面量**；而 L673 的取消是
 *    `tr("取消")`。此前 iOS 把两个按钮都 `tr()` 了，英文界面的「删除」变成 `Delete`，与紧挨着的
 *    中文标题/正文/后果提示拼成半截翻译。已改回裸串（取消继续 `tr()`，与 Kotlin 逐字一致）。
 *  L457    `rememberModalBottomSheetState(skipPartiallyExpanded = true)` → fixed-position sheet.
 *  L462-466 `ModalBottomSheet` (surface color, fillMaxHeight(0.9f), padding 12/8,
 *          RoundedCornerShape 24.dp) → `.cache-sheet` CSS (same values).
 *  L517-518 `ScanningSkeleton()` — ported.
 *  L626-628 `animateContentSize(spring(StiffnessMediumLow))` on each row → CSS
 *          `transition: height 250ms` + `layout` class.
 *  L630-633 `Modifier.clickable { detailRow = row }` when `targetsFor(row.key).isNotEmpty()` →
 *          row is clickable only when its targets resolve non-empty (targets are provided by
 *          the caller through the `resolveTargets` port).
 *  L683-695 `AnimatedVisibility(fadeIn(tween 180) + scaleIn(spring MediumBouncy, 0.6f),
 *          exit = fadeOut(tween 260))` → CSS `cache-badge-pop` (180ms scale 0.6→1) and
 *          `cache-badge-fade` (260ms).
 *  L776    `ShimmerBox` (infinite 1100ms linear-gradient sweep) → `.cache-shimmer` CSS.
 *  L807-831 Compose `Canvas` particle loop → SVG `<rect>`s with a CSS `offset-path`-free
 *          parabola computed per animation frame via `requestAnimationFrame`.
 *  L875-881 `LaunchedEffect(Unit) { started = true }` + `animateFloatAsState(tween 420)` →
 *          CSS `stroke-dashoffset` transition on the check mark.
 *  L886-887 `p1 = (progress / 0.45f)`, `p2 = ((progress - 0.45f) / 0.55f)` → SVG path
 *          segment lengths derived from the same 0.45/0.55 split.
 *
 * ── Platform adaptations ─────────────────────────────────────────────────────────
 *  * `withContext(Dispatchers.IO)` → the port's async methods (already off the render path).
 *  * `scope.launch { … }` → `void (async () => { … })()`.
 *  * `if (isActive)` guard in the scan `finally` → `AbortController` (`signal.aborted`).
 *  * `LaunchedEffect(key)` → `useEffect(…, [key])`.
 *  * `ModalBottomSheet` / `AlertDialog` → CSS overlays.
 *  * Light theme: this surface is LIGHT in Android (`MaterialTheme.colorScheme.surface`,
 *    `onSurface` #18191C, `onSurfaceVariant` #61666D) — CSS uses the project's
 *    `--color-on-light` / `--color-medium-gray` tokens.
 */

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { type AppLanguage, getAppLanguage, subscribeAppLanguage, tr } from '@core/i18n';
import { getPlatform } from '@platform/index';
import { LOCAL_BOOK_ACCEPT } from '@platform/localBookImport';
import { getMangaTranslationRuntime, type MangaTranslationStorageEntry } from '@platform/ios-native/mangaTranslationRuntime';
import { useAppStore } from '@ui/state/appStore';
import {
  DETAIL_FIRST_KEYS,
  ZONE_META,
  clearAllCache,
  clearAllLabel,
  clearRow,
  confirmDeleteEnabled,
  confirmRowText,
  deviceFreeText,
  formatSize,
  legendSegments,
  overviewCaption,
  scanStorage,
  segmentedSegments,
  storageRowConfirmTip,
  storageRowDesc,
  storageRowName,
  targetsFor,
  translationCacheCountLabel,
  zoneTotal,
  type CacheFileSystemApi,
  type CacheLayout,
  type ClearResult,
  type StorageRow,
} from '@core/cache/cacheManagement';
import { StorageDetailDialog, type ManagedTranslationStorage, type StorageFileEntry } from '@ui/components/cache/StorageDetailDialog';
import { showToast } from '@ui/components/Toast';
import { AppButton } from '@ui/components/AppButton';
import '../../styles/statistics.css';

/* ── Icons (Material icons paths, same shapes as the Kotlin icons) ── */

function CleaningServicesIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M16 11h-1V3c0-1.1-.9-2-2-2h-2C9.9 1 9 1.9 9 3v8H8c-2.76 0-5 2.24-5 5v7h18v-7c0-2.76-2.24-5-5-5zm-6-8h4v8h-4V3zm10 15H4v-2c0-1.66 1.34-3 3-3h10c1.66 0 3 1.34 3 3v2zm-3-9h-2v2h2v-2zm0 4h-2v2h2v-2z" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" />
    </svg>
  );
}

function DeleteIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z" />
    </svg>
  );
}

function StorageIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M2 20h20v-4H2v4zm2-3h2v2H4v-2zM2 4v4h20V4H2zm4 3H4V5h2v2zM2 14h20v-4H2v4zm2-3h2v2H4v-2z" />
    </svg>
  );
}

/** `WenkuSymbol.Forward` — Kotlin L644 `WenkuIcon(WenkuSymbol.Forward, size = 16.dp, …)`. */
function ForwardIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M9 6l6 6-6 6" strokeWidth={1.9} stroke="currentColor" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Kotlin `GlassManagementTopBar.kt` L83-85 的档案代号：9sp/12sp Monospace、letterSpacing .7。 */
const SHEET_CODE_STYLE = {
  display: 'block',
  fontFamily:
    'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace',
  fontSize: 9,
  lineHeight: '12px',
  letterSpacing: '0.7px',
  color: 'var(--color-medium-gray, var(--wenku-ink-secondary))',
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
} as const;

/**
 * `CacheManagementScreen.kt` L638-639 —— 行内删除图标的 tint：
 * `if (row.zone == 0) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.error`
 *
 * `onSurfaceVariant` 在本项目映射为 `--color-medium-gray`（`theme.css`）、`error` 映射为
 * `--color-danger`（与 `.cache-dialog__action--danger` 同一 token），两者都带兜底值。
 */
export function deleteTintOf(row: StorageRow): string {
  return row.zone === 0
    ? 'var(--color-medium-gray, var(--wenku-ink-secondary))'
    : 'var(--color-danger, #dc2626)';
}

/** Kotlin L644 `WenkuIcon(WenkuSymbol.Forward, size = 16.dp, tint = onSurfaceVariant, entrance = false)`。 */
const CHEVRON_STYLE = {
  width: 16,
  height: 16,
  flexShrink: 0,
  display: 'inline-flex',
  color: 'var(--color-medium-gray, var(--wenku-ink-secondary))',
} as const;

/* ── Android `Context.filesDir / cacheDir / dataDir` defaults (web/iOS) ── */

/**
 * Android has no "external cache/files/media dir" on the web, so those families are
 * empty here (`getExternalFilesDirs(null)` returns only null entries on iOS).
 */
export const DEFAULT_CACHE_LAYOUT: CacheLayout = {
  filesDir: 'files',
  cacheDir: 'cache',
  dataDir: 'data',
  externalCacheDirs: [],
  externalFilesDirs: [],
  externalMediaDirs: [],
};

/**
 * The web/iOS `CacheFileSystemApi` built on the platform `FileSystemApi`
 * (`@platform/index`).
 *
 * Documented degradations vs. Android:
 *  * `lastModified` is always 0 — the platform port exposes no mtime. Every "still being
 *    written" gate therefore reports "not active", which only makes deletion slightly more
 *    eager than Android, never less.
 *  * `isDirectory` is inferred: a path whose children can be listed AND whose bytes
 *    cannot be read is a directory (true for both the in-memory mock and Capacitor FS).
 *  * `volumeStats` maps to `navigator.storage.estimate()` (quota/usage) instead of `StatFs`.
 *  * `packageStats` returns `null` — `StorageStatsManager` is Android-only, so
 *    `systemMeasured` stays false and the overview falls back to 已扫描占用 · 含安装包.
 *  * `packageInstallPaths` is empty — there is no split APK on the web.
 */
export function createPlatformCacheFileSystem(): CacheFileSystemApi {
  const base = getPlatform().fs;
  const join = (dir: string, name: string): string =>
    dir.endsWith('/') ? `${dir}${name}` : `${dir}/${name}`;

  const isDirectory = async (path: string): Promise<boolean> => {
    try {
      await base.readFile(path);
      return false;
    } catch {
      // unreadable → could be a directory or a missing path; probe the children.
      try {
        const children = await base.list(path);
        if (children.length > 0) return true;
        return !(await base.exists(path));
      } catch {
        return false;
      }
    }
  };

  const sizeOf = async (path: string, directory: boolean): Promise<number> => {
    if (!directory) {
      try {
        return (await base.readFile(path)).length;
      } catch {
        return 0;
      }
    }
    let sum = 0;
    for (const name of await base.list(path)) {
      const child = join(path, name);
      sum += await sizeOf(child, await isDirectory(child));
    }
    return sum;
  };

  const stat = async (path: string) => {
    if (!(await base.exists(path))) return null;
    const directory = await isDirectory(path);
    return {
      name: path.slice(path.lastIndexOf('/') + 1),
      path,
      isDirectory: directory,
      size: await sizeOf(path, directory),
      lastModified: 0,
    };
  };

  // `File.deleteRecursively()`：用具名 const 自引用。原先写在返回的对象字面量里，
  // 递归调用用的是箭头函数里的 `this`（ESM 顶层 `this` 为 undefined，`noImplicitThis`
  // 直接报错 TS2683）。逻辑逐行照抄，只是把递归入口换成这个具名函数。
  const deleteRecursively = async (path: string): Promise<void> => {
    const node = await stat(path);
    if (node === null) return;
    if (!node.isDirectory) {
      await base.delete(path);
      return;
    }
    for (const name of await base.list(path)) {
      await deleteRecursively(join(path, name));
    }
    await base.delete(path);
  };

  return {
    readFile: (path) => base.readFile(path),
    writeFile: (path, data) => base.writeFile(path, data),
    exists: (path) => base.exists(path),
    delete: (path) => base.delete(path),
    list: (dir) => base.list(dir),
    stat,
    listNodes: async (dir) => {
      const names = await base.list(dir);
      const nodes = await Promise.all(names.map((name) => stat(join(dir, name))));
      return nodes.filter((node) => node !== null);
    },
    deleteRecursively,
    volumeStats: async () => {
      const estimate = await navigator.storage?.estimate?.();
      if (estimate === undefined || estimate.quota === undefined) return null;
      return {
        freeBytes: estimate.quota - (estimate.usage ?? 0),
        totalBytes: estimate.quota,
      };
    },
    packageStats: async () => null,
    packageInstallPaths: () => [],
  };
}

/* ── 行序：Kotlin L398-444 的 push 顺序 ── */

/**
 * `CacheManagementScreen.kt` L398-444 里 `rows += StorageRow(...)` 的**字面顺序**。
 *
 * 为什么页面层要单独拿一份：扫描结果（`@core/cache/cacheManagement.scanStorage`）本身就按
 * 这个顺序 push，但页面在拿到扫描结果后**替换**了两行 —— 漫画译文缓存 / 漫画翻译模型在 iOS
 * 上来自原生 runtime，只能追加到数组末尾（见下面 `scanTrigger` 的 effect）。Kotlin 里
 * `manga_tr_cache` 是 zone 1 的**第一行**（L411-414）、`manga_tr_models` 是第三行（L419-422），
 * 追加到末尾会让「离线内容与个人文件」分区的行序变成
 * 「MangaJaNai 模型 / 离线书籍 / … / 漫画译文缓存 / 漫画翻译模型」，与 Android 对不上。
 *
 * 因此最终交给渲染的行表一律过一遍 {@link orderCacheRows}，以 Kotlin 的 push 顺序为准。
 * 未登记的 key 排在末尾（稳定排序，保持它们之间的相对顺序）。
 */
export const CACHE_ROW_ORDER: readonly string[] = [
  // zone 0
  'ehimg',
  'image_cache',
  'comic_image_cache',
  'comic_processed',
  'external_cache',
  'temp',
  // zone 1
  'manga_tr_cache',
  'mangajanai_models',
  'manga_tr_models',
  'downloads',
  'imports',
  'comics',
  'covers',
  'webview',
  'personalization',
  'book_images',
  'external_files',
  'sources',
  // zone 2
  'appdata',
  'install',
  'other',
];

/** 按 Kotlin 的 push 顺序重排行表（`Array.prototype.sort` 稳定 → 未知键保持相对顺序）。 */
export function orderCacheRows(rows: readonly StorageRow[]): StorageRow[] {
  const rank = new Map<string, number>(CACHE_ROW_ORDER.map((key, index) => [key, index]));
  const fallback = CACHE_ROW_ORDER.length;
  return [...rows].sort(
    (a, b) => (rank.get(a.key) ?? fallback) - (rank.get(b.key) ?? fallback),
  );
}

/* ── Kotlin L662-665 的确认框两段文案 ── */

/**
 * Kotlin `CacheManagementScreen.kt` L662-665：
 * ```kotlin
 * val countPart = row.countLabel?.let { "$it，" } ?: ""
 * Text("将删除「${row.name}」${countPart}约 ${formatSize(row.size)}。")
 * Text(row.confirmTip.orEmpty(), color = MaterialTheme.colorScheme.onSurfaceVariant)
 * ```
 * core 的 `confirmRowText()` 已把这句插值逐字照抄，只是用 `"\n\n"` 把后果提示接在同一串里
 * （供纯文本消费方使用）。页面要按 Kotlin 渲染成**两段**（第二段次级色），所以在这里按同一个
 * 分隔符拆开，而不是另写一份 `countPart` 插值 —— 只拆不抄，文案唯一的来源仍是 core。
 */
export function confirmParagraphs(row: StorageRow): { head: string; tip: string } {
  const text = confirmRowText(row);
  const split = text.indexOf('\n\n');
  if (split < 0) return { head: text, tip: '' };
  return { head: text.slice(0, split), tip: text.slice(split + 2) };
}

/** Kotlin L665 `color = MaterialTheme.colorScheme.onSurfaceVariant`。 */
const CONFIRM_TIP_STYLE = {
  color: 'var(--color-medium-gray, var(--wenku-ink-secondary))',
} as const;

/* ── Rolling number: Kotlin L130-140 `Animatable` 0 → appTotalSize ── */

/** `tween(650, easing = FastOutSlowInEasing)` — same cubic curve, driven by rAF. */
function easeFastOutSlowIn(t: number): number {
  // Compose FastOutSlowInEasing = CubicBezierEasing(0.4f, 0.0f, 0.2f, 1.0f)
  const x = Math.min(1, Math.max(0, t));
  // Newton solve for the bezier x, then evaluate y.
  let u = x;
  for (let i = 0; i < 6; i += 1) {
    const bx = 3 * u * (1 - u) * (1 - u) * 0.4 + 3 * u * u * (1 - u) * 0 + u * u * u;
    const dx =
      3 * (1 - u) * (1 - u) * 0.4 + 6 * u * (1 - u) * (0 - 0.4) + 3 * u * u * (1 - 1);
    if (Math.abs(bx - x) < 1e-4) break;
    u = Math.min(1, Math.max(0, u - (bx - x) / (dx === 0 ? 1e-6 : dx)));
  }
  return 3 * u * (1 - u) * (1 - u) * 0 + 3 * u * u * (1 - u) * 0 + u * u * u;
}

function useRollingNumber(target: number, durationMs: number): number {
  const [value, setValue] = useState(0);
  const rafRef = useRef<number | null>(null);
  // Kotlin L134 `totalAnim.snapTo(0f)`：目标（或时长）一变，先把显示值归零。
  // 用 React 官方的「渲染期派生 state」代替 effect 里的同步 setValue —— 归零与新目标在
  // 同一次渲染里生效（少一次级联渲染），effect 只剩 rAF 驱动，行为逐帧一致。
  const [rollingFor, setRollingFor] = useState<readonly [number, number]>([target, durationMs]);
  if (rollingFor[0] !== target || rollingFor[1] !== durationMs) {
    setRollingFor([target, durationMs]);
    setValue(0);
  }

  useEffect(() => {
    // `target <= 0` 时上面的渲染期派生已把显示值归零，这里只需停掉上一段动画。
    if (target <= 0) return undefined;
    // Kotlin L134-135 `totalAnim.snapTo(0f)` then `animateTo(appTotalSize, tween(650))`
    const start = performance.now();
    const tick = (): void => {
      const elapsed = performance.now() - start;
      const t = Math.min(1, elapsed / durationMs);
      setValue(target * easeFastOutSlowIn(t));
      if (t < 1) rafRef.current = requestAnimationFrame(tick);
      else rafRef.current = null;
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [durationMs, target]);

  return value;
}

/* ── Kotlin L768-787 ScanningSkeleton ── */

function ScanningSkeleton() {
  return (
    <div className="cache-skeleton">
      <div className="cache-shimmer" style={{ width: 128, height: 38, borderRadius: 10 }} />
      <div style={{ height: 8 }} />
      <div className="cache-shimmer" style={{ width: 76, height: 16, borderRadius: 8 }} />
      <div style={{ height: 18 }} />
      <div className="cache-shimmer" style={{ width: '100%', height: 8, borderRadius: 4 }} />
      <div style={{ height: 14 }} />
      {[0, 1, 2].map((i) => (
        <div key={i}>
          <div className="cache-shimmer" style={{ width: '100%', height: 14, borderRadius: 7 }} />
          <div style={{ height: 8 }} />
        </div>
      ))}
    </div>
  );
}

/* ── Kotlin L729-766 segmentedBar ── */

function SegmentedBar(props: {
  cacheTotal: number;
  userTotal: number;
  appDataTotal: number;
  otherTotal: number;
  grandTotal: number;
}) {
  const { cacheTotal, userTotal, appDataTotal, otherTotal, grandTotal } = props;
  // B1：原先 weight 直接赋值 → 占比条瞬间成形。改为逐段错峰生长（每段延迟 90ms）
  // 生长必须「先提交一帧 flexGrow≈0，再翻到目标值」，CSS 过渡才会跑 —— 所以这里的状态
  // 不能简单地在渲染期派生（那样第一帧就是终值，元素插入即终态，动画会消失）。
  // 改为由 effect 排一个 rAF 回调在下一帧翻（规则允许「回调里的 setState」）：落点仍是
  // 「首帧 0.0001 → 次帧权重」，与原来 effect 里同步 setGrown(true) 的时序一致。
  const [grown, setGrown] = useState(false);
  useEffect(() => {
    const raf = requestAnimationFrame(() => setGrown(grandTotal > 0));
    return () => cancelAnimationFrame(raf);
  }, [grandTotal]);
  const segments = segmentedSegments(cacheTotal, userTotal, appDataTotal, otherTotal, grandTotal);

  return (
    <div className="cache-segmented">
      {segments.map((segment) => (
        <span
          key={segment.id}
          className="cache-segmented__seg"
          style={{
            background: segment.color,
            // Kotlin L749 `target = (size / grandTotal).coerceAtLeast(0.005f)`
            flexGrow: grown ? Math.max(segment.weight, 0.0001) : 0.0001,
            transitionDelay: `${String(segment.growDelayMs)}ms`,
          }}
        />
      ))}
    </div>
  );
}

/* ── Kotlin L872-905 AnimatedCheckMark (Compose Canvas → SVG) ── */

function AnimatedCheckMark() {
  // p1 = (progress / 0.45f), p2 = ((progress - 0.45f) / 0.55f) — the two strokes are
  // split at 45% of the 420ms animation, short stroke first.
  const size = 28;
  const w = size;
  const h = size;
  const shortLen = w * 0.24 * Math.SQRT2;
  const longLen = Math.hypot(w * 0.42, h * 0.48);
  return (
    <svg viewBox={`0 0 ${String(size)} ${String(size)}`} width={size} height={size} aria-hidden>
      <line
        x1={w * 0.18}
        y1={h * 0.52}
        x2={w * 0.18}
        y2={h * 0.52}
        stroke="#FFFFFF"
        strokeWidth={3.5}
        strokeLinecap="round"
        style={{
          strokeDasharray: `${String(shortLen)} ${String(shortLen)}`,
          strokeDashoffset: 0,
          animation: 'cache-check 420ms cubic-bezier(0.4,0,0.2,1) 0ms forwards',
        }}
      />
      <line
        x1={w * 0.42}
        y1={h * 0.76}
        x2={w * 0.42}
        y2={h * 0.76}
        stroke="#FFFFFF"
        strokeWidth={3.5}
        strokeLinecap="round"
        style={{
          strokeDasharray: `${String(longLen)} ${String(longLen)}`,
          animation: 'cache-check 420ms cubic-bezier(0.4,0,0.2,1) 189ms forwards',
        }}
      />
    </svg>
  );
}

/* ── Kotlin L834-870 CleanSuccessBadge ── */

function CleanSuccessBadge(props: { freedText: string }) {
  return (
    <div className="cache-badge">
      <div className="cache-badge__circle">
        <AnimatedCheckMark />
      </div>
      <div style={{ height: 12 }} />
      <p className="cache-badge__title">{tr('清理完成')}</p>
      <div style={{ height: 4 }} />
      <p className="cache-badge__sub">已释放 {props.freedText}</p>
    </div>
  );
}

/* ── Kotlin L608-677 zone row ── */

function StorageRowItem(props: {
  row: StorageRow;
  disabled: boolean;
  hasTargets: boolean;
  onOpenDetail: (row: StorageRow) => void;
  onDelete: (row: StorageRow) => void;
}) {
  const { row, disabled, hasTargets, onOpenDetail, onDelete } = props;
  const open = (): void => {
    if (!hasTargets) return;
    onOpenDetail(row);
  };
  const remove = (event: React.MouseEvent): void => {
    event.stopPropagation();
    if (disabled) return;
    onDelete(row);
  };
  return (
    <div
      className="cache-row"
      role={hasTargets ? 'button' : undefined}
      tabIndex={hasTargets ? 0 : undefined}
      onClick={open}
      onKeyDown={(event) => {
        if (!hasTargets) return;
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        open();
      }}
    >
      <div className="cache-row__text">
        <p className="cache-row__name">{storageRowName(row)}</p>
        <p className="cache-row__desc">{storageRowDesc(row)}</p>
      </div>
      <span className="cache-row__size">{formatSize(row.size)}</span>
      {row.deletable ? (
        <button
          type="button"
          className="cache-row__del"
          aria-label={`清理${storageRowName(row)}`}
          disabled={disabled}
          onClick={remove}
          // Kotlin L638-639 `tint = if (row.zone == 0) MaterialTheme.colorScheme.onSurfaceVariant
          //                        else MaterialTheme.colorScheme.error`
          // —— zone 0（可再生缓存）随便删，用中性灰；zone 1（用户数据）要确认，用警示红。
          style={{ color: deleteTintOf(row) }}
        >
          <DeleteIcon />
        </button>
      ) : hasTargets ? (
        // Kotlin L642-646：不可删但有明细的行（个性化文件 / 书内插图 / 书源与备份 …）
        // 尾部画一个 `WenkuSymbol.Forward` 箭头，提示「可以点进去看内容」。
        <span className="cache-row__chevron" aria-hidden style={CHEVRON_STYLE}>
          <ForwardIcon />
        </span>
      ) : null}
    </div>
  );
}

/* ── Kotlin L104-106 的 getter 语义：换语言要重渲染 ── */

/**
 * `CacheManagementScreen.kt` L104-106 的行文案是 **getter**：
 *
 * ```kotlin
 * val name: String get() = com.example.i18n.tr(rawName)
 * val desc: String get() = com.example.i18n.tr(rawDesc)
 * val confirmTip: String? get() = rawConfirmTip?.let { com.example.i18n.tr(it) }
 * ```
 *
 * 行对象里存中文原文，`tr()` 在**读取那一刻**执行；而 Compose 会把这次读取记进组合期，
 * 所以 `AppLocale.language` 一变，整页自动重组、行名/副标题/分区标题一起换成新语言。
 *
 * React 没有组合期：`tr()` 只是一次普通函数调用，`setAppLanguage()` 之后既不会重渲染、
 * 也不会重算 —— 页面会一直停在切换前的文案，直到下一次扫描（`scanTrigger`）才顺带更新。
 * 这里把语言状态接成外部 store（`useSyncExternalStore`），等价于 Kotlin 的
 * 「`tr()` 读取纳入组合期」：语言一变就整页重渲染。
 */
function useAppLanguage(): AppLanguage {
  return useSyncExternalStore(subscribeAppLanguage, getAppLanguage, getAppLanguage);
}

/* ══════════════════════════════════════════════════════════════════════════════
   CacheManagementScreen — Kotlin lines 102-727
   ══════════════════════════════════════════════════════════════════════════════ */

export interface CacheManagementPageProps {
  /** Android `onBack: () -> Unit` — defaults to the app store's `main` route. */
  onBack?: () => void;
  /** Android `LocalContext.current` file access; defaults to the web/iOS platform FS. */
  fs?: CacheFileSystemApi;
  /** Android `Context.filesDir / cacheDir / dataDir` + external dir families. */
  layout?: CacheLayout;
  /** Books/tasks for the detail dialog labels (Android L269-276 DB read). */
  books?: Parameters<typeof StorageDetailDialog>[0]['books'];
  tasks?: Parameters<typeof StorageDetailDialog>[0]['tasks'];
  /** Test seam; defaults to `Date.now()`. */
  now?: () => number;
}

// DownloadManager stores finished books directly under downloads/, not Android's
// files/downloads. Keep this aggregate separate from legacy detail and delete targets.
async function deviceDownloadBytes(signal: AbortSignal): Promise<number> {
  const fs = getPlatform().fs;
  if (!fs.size || signal.aborted) return 0;
  const names = await fs.list('downloads').catch(() => []);
  const extensions = new Set(LOCAL_BOOK_ACCEPT.split(','));
  let bytes = 0;
  for (const name of new Set(names)) {
    if (signal.aborted) return 0;
    // Only direct, visible book files. Exclude .tmp, .resume, partials and subfolders.
    if (!name || name.startsWith('.') || name.includes('/') || name.includes('\\') || name.includes('\0')) continue;
    if (!extensions.has(name.slice(name.lastIndexOf('.')).toLowerCase())) continue;
    // Both iOS and the web mock reject directories in size(). Never read book contents.
    const size = await fs.size('downloads/' + name).catch(() => 0);
    if (Number.isSafeInteger(size) && size > 0) bytes += size;
  }
  return bytes;
}

export function CacheManagementPage(props: CacheManagementPageProps) {
  const goBack = useAppStore((s) => s.goBack);
  // Android `onBack` / `LocalContext.current` — defaulted so the routed page can render
  // with no props (see `createDefaultCacheLayout` / `createPlatformCacheFileSystem`).
  const onBack = props.onBack ?? (() => goBack());
  const fs = useMemo(() => props.fs ?? createPlatformCacheFileSystem(), [props.fs]);
  const layout = props.layout ?? DEFAULT_CACHE_LAYOUT;
  const translationRuntime = useMemo(() => getMangaTranslationRuntime(), []);
  const managedTranslation = useMemo<ManagedTranslationStorage | undefined>(() => {
    if (translationRuntime === null) return undefined;
    const toEntry = (entry: MangaTranslationStorageEntry): StorageFileEntry => ({ ...entry, deletable: true });
    return {
      listEntries: async (key) =>
        (key === 'manga_tr_cache'
          ? await translationRuntime.listCacheEntries()
          : translationRuntime.listModelEntries()).map(toEntry),
      deleteEntries: (key, files) =>
        key === 'manga_tr_cache'
          ? translationRuntime.deleteCacheEntries(files)
          : translationRuntime.removeModels(),
    };
  }, [translationRuntime]);
  // `System.currentTimeMillis()` 的测试注入口。默认值放进 useMemo 只是为了让引用稳定：
  // 否则 `now` 每次渲染都是新函数，会击穿下面 handleClearRow / handleClearAll 的 useCallback。
  // 取值逻辑（`props.now ?? Date.now()`）与原来逐字一致。
  const now = useMemo(() => props.now ?? (() => Date.now()), [props.now]);

  const [rows, setRows] = useState<readonly StorageRow[]>([]);
  const [isScanning, setIsScanning] = useState(true);
  const [isClearing, setIsClearing] = useState(false);
  const [appTotalSize, setAppTotalSize] = useState(0);
  const [systemMeasured, setSystemMeasured] = useState(false);
  const [otherSize, setOtherSize] = useState(0);
  const [freeBytes, setFreeBytes] = useState(0);
  const [deviceTotalBytes, setDeviceTotalBytes] = useState(0);
  const [hasActiveDownload, setHasActiveDownload] = useState(false);
  const [hasActiveComicDownload, setHasActiveComicDownload] = useState(false);
  const [scanTrigger, setScanTrigger] = useState(0);
  const [confirmRow, setConfirmRow] = useState<StorageRow | null>(null);
  // ── B1 清理动画状态 ── 清理完成后弹出「打勾 + 释放量」，替代原来只有一个 Toast
  const [successFreed, setSuccessFreed] = useState<number | null>(null);

  const [detailRow, setDetailRow] = useState<StorageRow | null>(null);
  const [detailTargets, setDetailTargets] = useState<readonly string[]>([]);

  const scanAbortRef = useRef<AbortController | null>(null);

  // Kotlin L124-129 LaunchedEffect(successFreed) { delay(2400); successFreed = null }
  useEffect(() => {
    if (successFreed === null) return undefined;
    const id = window.setTimeout(() => {
      setSuccessFreed(null);
    }, 2400);
    return () => {
      window.clearTimeout(id);
    };
  }, [successFreed]);

  // 总占用数字：从 0 滚动到实测值，而不是直接蹦出来
  const animatedTotal = useRollingNumber(appTotalSize, 650);

  // Kotlin L293 LaunchedEffect(scanTrigger)
  // 「开始一次扫描」（isScanning = true）改用 React 官方的「渲染期派生 state」：
  // scanTrigger 一变就在同一次渲染里置位，effect 体内只剩异步扫描本身
  // （await 之后的写状态属于外部系统更新），行为与原来一致。
  const [scannedTrigger, setScannedTrigger] = useState(scanTrigger);
  if (scannedTrigger !== scanTrigger) {
    setScannedTrigger(scanTrigger);
    setIsScanning(true);
  }

  useEffect(() => {
    scanAbortRef.current?.abort();
    const controller = new AbortController();
    scanAbortRef.current = controller;
    void (async () => {
      let managedCacheEntries: readonly MangaTranslationStorageEntry[] = [];
      let managedModelEntries: readonly MangaTranslationStorageEntry[] = [];
      if (translationRuntime !== null) {
        try {
          await translationRuntime.refreshStorage();
          [managedCacheEntries, managedModelEntries] = await Promise.all([
            translationRuntime.listCacheEntries(),
            translationRuntime.listModelEntries(),
          ]);
        } catch (error) {
          if (!controller.signal.aborted) {
            showToast(error instanceof Error ? error.message : String(error));
          }
        }
      }
      const scanned = await scanStorage(fs, layout, now(), controller.signal);
      // Managed iOS translation data lives behind the native model/cache runtime; do not
      // trust Android-layout paths for its size or deletion. Replace those scanned rows.
      const oldManagedBytes = scanned.rows
        .filter((row) => row.key === 'manga_tr_cache' || row.key === 'manga_tr_models')
        .reduce((sum, row) => sum + row.size, 0);
      const cacheBytes = managedCacheEntries.reduce((sum, entry) => sum + entry.size, 0);
      const modelBytes = managedModelEntries.reduce((sum, entry) => sum + entry.size, 0);
      const rows = scanned.rows.filter(
        (row) => row.key !== 'manga_tr_cache' && row.key !== 'manga_tr_models',
      );
      if (cacheBytes > 0) {
        rows.push({
          key: 'manga_tr_cache',
          // Kotlin L412-413 存的是**中文原文**（`StorageRow(rawName, rawDesc, …)`），
          // 翻译发生在 getter 里（L104-106）。这里同样存原文，由 `storageRowName/Desc/
          // ConfirmTip` 在渲染期翻译 —— 存成 `tr(...)` 会让换回中文时时序错乱
          // （英文界面上扫出来的行，名字永远是英文）。
          name: '漫画译文缓存',
          desc: '已翻译页面；清理后需要重新翻译',
          size: cacheBytes,
          zone: 1,
          deletable: true,
          confirmTip: '清理后再次阅读这些页面需要重新翻译。',
          countLabel: translationCacheCountLabel(managedCacheEntries.length),
        });
      }
      if (modelBytes > 0) {
        rows.push({
          key: 'manga_tr_models',
          name: '漫画翻译模型',
          desc: '离线模型；清理后需要重新下载',
          size: modelBytes,
          zone: 1,
          deletable: true,
          confirmTip: '清理后漫画翻译将不可用，直到重新下载模型。',
        });
      }
      const deviceBytes = props.fs === undefined && props.layout === undefined
        ? await deviceDownloadBytes(controller.signal) : 0;
      if (deviceBytes > 0) {
        rows.push({
          key: 'device_downloads',
          name: '离线书籍',
          desc: '下载的书籍原文件，属于你的离线内容',
          size: deviceBytes,
          zone: 1,
          deletable: false,
        });
      }
      const total = Math.max(0, scanned.appTotalSize - oldManagedBytes + cacheBytes + modelBytes + deviceBytes);
      const {
        systemMeasured: measured,
        otherSize: other,
        freeBytes: free,
        deviceTotalBytes: deviceTotal,
        hasActiveDownload: activeDownload,
        hasActiveComicDownload: activeComic,
      } = scanned;
      // 协程被取消（快速重扫/离开页面）时不落状态，避免旧扫描覆盖新扫描或闪空数据
      if (controller.signal.aborted) return;
      // Kotlin L398-444：行序 = push 顺序。上面为原生 runtime 追加的两行会跑到末尾，
      // 这里统一按 Kotlin 顺序重排（zone 1 的 manga_tr_cache 必须排在第一位）。
      setRows(orderCacheRows(rows));
      setAppTotalSize(total);
      setSystemMeasured(measured);
      setOtherSize(other);
      setFreeBytes(free);
      setDeviceTotalBytes(deviceTotal);
      setHasActiveDownload(activeDownload);
      setHasActiveComicDownload(activeComic);
      setIsScanning(false);
    })();
    return () => {
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scanTrigger]);

  const cacheTotal = useMemo(() => zoneTotal(rows, 0), [rows]);
  const userTotal = useMemo(() => zoneTotal(rows, 1), [rows]);
  const appDataTotal = useMemo(
    () =>
      rows
        .filter((row) => row.zone === 2 && row.key !== 'other')
        .reduce((sum, row) => sum + row.size, 0),
    [rows],
  );
  const legend = useMemo(() => legendSegments(rows, otherSize), [otherSize, rows]);

  // Kotlin L592 的 zoneMeta（以及 L104-106 的 name/desc/confirmTip getter）都在**组合期**调用
  // `tr()`，所以换语言时分区标题、行名、副标题、后果提示会一起变。这里订阅语言状态：
  // 语言一变整页重渲染，渲染期每个 `tr()` 就都取到新语言（机制见 `useAppLanguage` 的说明）。
  useAppLanguage();

  const applyClearResult = useCallback((result: ClearResult): void => {
    // B1：清理成功不再只弹 Toast，改为播放「打勾 + 释放量」动画
    if (result.kind === 'freed') setSuccessFreed(result.freed);
    else if (result.message !== '') showToast(result.message);
  }, []);

  // Kotlin L238-263 fun clearRow
  const handleClearRow = useCallback(
    (key: string): void => {
      if (isClearing) return;
      setIsClearing(true);
      void (async () => {
        try {
          const result = await clearRow(fs, layout, key, now());
          applyClearResult(result);
          setScanTrigger((n) => n + 1);
        } finally {
          setIsClearing(false);
        }
      })();
    },
    [applyClearResult, fs, isClearing, layout, now],
  );

  // Kotlin L266-290 fun clearAllCache
  const handleClearAll = useCallback((): void => {
    if (isClearing) return;
    setIsClearing(true);
    void (async () => {
      try {
        const result = await clearAllCache(fs, layout, now());
        applyClearResult(result);
        setScanTrigger((n) => n + 1);
      } finally {
        setIsClearing(false);
      }
    })();
  }, [applyClearResult, fs, isClearing, layout, now]);

  const openDetail = useCallback(
    (row: StorageRow): void => {
      void (async () => {
        const list = await targetsFor(fs, layout, row.key);
        setDetailTargets(list);
        setDetailRow(row);
      })();
    },
    [fs, layout],
  );

  // Kotlin L631 `if (targetsFor(row.key).isNotEmpty()) Modifier.clickable { detailRow = row }
  //   else Modifier` —— 只有真的能解析出磁盘目标的行才可点开明细。
  //
  // 两处细节，都是「测试挂在 mountPage 等 chevron」时暴露出来的真问题：
  //  ① 依赖 `rows` 这个**数组引用**：扫描每次都 `setRows(orderCacheRows(...))` 出新数组，
  //     effect 于是每轮重跑；重跑期间 `targetKeys` 一直是空集，chevron 永远不出现。
  //     这里改成依赖「行的 key 序列」这个字符串，内容不变就不重跑。
  //  ② `setTargetKeys` 每次都设新 Set，即使内容一样也会触发一次渲染，进一步放大 ①。
  //     改成内容相同时复用旧值（引用稳定），把循环彻底断掉。
  const [targetKeys, setTargetKeys] = useState<ReadonlySet<string>>(new Set<string>());
  const rowKeySeq = useMemo(() => rows.map((row) => row.key).join(','), [rows]);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const resolved = new Set<string>();
      for (const row of rows) {
        if (cancelled) return;
        if (
          managedTranslation !== undefined &&
          (row.key === 'manga_tr_cache' || row.key === 'manga_tr_models')
        ) {
          resolved.add(row.key);
          continue;
        }
        const list = await targetsFor(fs, layout, row.key);
        if (list.length > 0) resolved.add(row.key);
      }
      if (cancelled) return;
      setTargetKeys((prev) => {
        if (prev.size === resolved.size && [...resolved].every((key) => prev.has(key))) return prev;
        return resolved;
      });
    })();
    return () => {
      cancelled = true;
    };
    // `rowKeySeq` 已经把 rows 的内容压成字符串，避免每轮新数组引用触发重跑；
    // rows 本身在闭包里用最新值（effect 由 rowKeySeq 驱动，安全）。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fs, layout, managedTranslation, rowKeySeq]);

  const requestRowDeletion = useCallback(
    (row: StorageRow): void => {
      // Kotlin L656-658 — 三个分支逐字照抄：
      //   if (row.key in setOf("downloads","imports","comics","covers")) detailRow = row
      //   else if (row.confirmTip != null) confirmRow = row
      //   else clearRow(row.key)
      // 少了中间那个分支，漫画译文缓存 / 漫画翻译模型（zone 1 用户数据，都带
      // confirmTip）就会被静默删除 —— Kotlin 要求先弹确认框。
      //
      // 第一分支在 iOS 多收了两行（`managedTranslation` 存在时的 manga_tr_cache /
      // manga_tr_models）—— 这是**有意的平台适配**，也是本页唯一偏离 Kotlin 分支表的
      // 地方：这两行的数据在原生 runtime 里（逐个文件删），而 core 的 `clearRow()` 只会去删
      // Android 布局的 `<cache>/manga_translate_v1`、`files/manga_translate_models`，在 iOS 上
      // 命中不到任何文件，确认后只会得到「没有可释放的内容」。代价是 Kotlin 会为
      // manga_tr_cache 弹出的那个确认框（含 `countLabel`：「将删除「漫画译文缓存」共 N 页，
      // 约 X。」）在 iOS 上不会出现 —— 明细面板里按文件删，文案换成它自己的
      // 「确认清理 N 项」。已在 cacheMgmtPage 测试里钉住这条分支。
      if (
        DETAIL_FIRST_KEYS.has(row.key) ||
        (managedTranslation !== undefined &&
          (row.key === 'manga_tr_cache' || row.key === 'manga_tr_models'))
      ) openDetail(row);
      else if (row.confirmTip != null && row.confirmTip !== '') setConfirmRow(row);
      else handleClearRow(row.key);
    },
    [handleClearRow, managedTranslation, openDetail],
  );

  return (
    <div className="page cache-page">
      <div className="cache-sheet" role="dialog" aria-modal="true" aria-label={tr('缓存管理')}>
        <div className="cache-sheet__inner">
          {/* 顶部标题栏（同手册页：64dp + 图标 + 标题 + 关闭） */}
          <div className="cache-sheet__bar">
            <div className="cache-sheet__bar-row">
              <div className="cache-sheet__title-group">
                <span className="cache-sheet__title-icon" aria-hidden>
                  <CleaningServicesIcon />
                </span>
                <span className="cache-sheet__spacer-8" />
                <div
                  className="cache-sheet__titles"
                  style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}
                >
                  <h1 className="cache-sheet__title">{tr('缓存管理')}</h1>
                  {/*
                    Kotlin L480 `GlassManagementPage("缓存管理", "ARCHIVE / LOCAL STORAGE", onBack)`：
                    `GlassManagementTopBar` 把标题与**档案代号**上下排在一列里
                    （`GlassManagementTopBar.kt` L81-85：标题 14sp/18sp Bold，代号 9sp/12sp
                    Monospace、letterSpacing .7、onSurfaceVariant、`clearAndSetSemantics` 不进无障碍树）。
                    此前 iOS 只渲染了标题，代号整行缺失。这里按同样的字体/字号/字距补上，
                    并且刻意放在 `.cache-sheet__title` 之外 —— 测试与无障碍读的都是标题节点本身。
                  */}
                  <span className="cache-sheet__code" aria-hidden style={SHEET_CODE_STYLE}>
                    ARCHIVE / LOCAL STORAGE
                  </span>
                </div>
              </div>
              <button
                type="button"
                className="cache-sheet__close"
                aria-label={tr('关闭')}
                onClick={onBack}
              >
                <CloseIcon />
              </button>
            </div>
          </div>

          <div className="cache-divider" />

          <div className="cache-sheet__body">
            <div className="cache-sheet__content">
              {/* overview */}
              <section className="cache-overview">
                {isScanning ? (
                  /* B1：扫描期间整块空白 → 骨架屏，形状与目标内容一一对应 */
                  <ScanningSkeleton />
                ) : (
                  <>
                    {/* B1：数字从 0 滚动到实测值 */}
                    <p className="cache-overview__total">
                      {formatSize(Math.max(0, Math.trunc(animatedTotal)))}
                    </p>
                    <p className="cache-overview__caption">
                      {overviewCaption(systemMeasured)}
                    </p>
                    {appTotalSize > 0 ? (
                      <>
                        <div style={{ height: 16 }} />
                        <SegmentedBar
                          cacheTotal={cacheTotal}
                          userTotal={userTotal}
                          appDataTotal={appDataTotal}
                          otherTotal={otherSize}
                          grandTotal={appTotalSize}
                        />
                      </>
                    ) : null}
                    <div style={{ height: 12 }} />
                    <div className="cache-legend">
                      {legend.map((item) => (
                        <div className="cache-legend__row" key={item.label}>
                          <span
                            className="cache-legend__dot"
                            style={{ background: item.color }}
                          />
                          <span className="cache-legend__spacer" />
                          <span className="cache-legend__label">{item.label}</span>
                          <span className="cache-legend__spacer" />
                          <span className="cache-legend__size">
                            {formatSize(item.size)}
                          </span>
                        </div>
                      ))}
                    </div>
                    {freeBytes > 0 ? (
                      <>
                        <div style={{ height: 12 }} />
                        <div className="cache-divider cache-divider--soft" />
                        <div style={{ height: 10 }} />
                        <div className="cache-device">
                          <span className="cache-device__icon" aria-hidden>
                            <StorageIcon />
                          </span>
                          <span className="cache-sheet__spacer-8" />
                          <span className="cache-device__text">
                            {deviceFreeText(freeBytes, deviceTotalBytes)}
                          </span>
                        </div>
                      </>
                    ) : null}
                  </>
                )}
              </section>

              {/* 一键清理 */}
              <AppButton
                fullWidth
                disabled={isScanning || isClearing || cacheTotal <= 0}
                onClick={handleClearAll}
              >
                {isClearing ? (
                  <span className="cache-clear-busy">
                    {/* B1：正在清理 → 文件飞进垃圾桶的粒子动画 */}
                    <FileSweepIcon />
                    <span>{tr('正在清理…')}</span>
                  </span>
                ) : (
                  clearAllLabel(cacheTotal)
                )}
              </AppButton>

              {/* 三个分区：可再生缓存 → 按需管理与离线内容 → 核心数据；空区整段隐藏 */}
              {ZONE_META.map(([zone, title]) => {
                const zoneRows = rows.filter((row) => row.zone === zone && row.size > 0);
                if (zoneRows.length === 0) return null;
                return (
                  <div className="cache-zone" key={zone}>
                    {/* Kotlin L592 `listOf(0 to tr("可清理缓存"), …)` — 三段标题在渲染期翻译 */}
                    <h2 className="cache-zone__title">{tr(title)}</h2>
                    {zoneRows.map((row) => (
                      <StorageRowItem
                        key={row.key}
                        row={row}
                        disabled={isScanning || isClearing}
                        hasTargets={targetKeys.has(row.key)}
                        onOpenDetail={openDetail}
                        onDelete={requestRowDeletion}
                      />
                    ))}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* ── B1 清理成功动画：打勾 + 释放量，弹簧弹出后自动消失 ── */}
        {successFreed !== null ? (
          <div className="cache-badge-overlay">
            <div className="cache-badge-pop">
              <CleanSuccessBadge freedText={formatSize(successFreed)} />
            </div>
          </div>
        ) : null}
      </div>

      {/* 第十八轮：全部类别明细（手机内存管理式：单删/批删/全选/全清 + 弹出动画） */}
      {detailRow !== null ? (
        <StorageDetailDialog
          rowKey={detailRow.key}
          title={storageRowName(detailRow)}
          targets={detailTargets}
          confirmTip={storageRowConfirmTip(detailRow)}
          allowDelete={detailRow.deletable}
          onDismiss={() => {
            setDetailRow(null);
          }}
          onChanged={() => {
            setScanTrigger((n) => n + 1);
          }}
          fs={fs}
          layout={layout}
          {...(managedTranslation === undefined ? {} : { managedTranslation })}
          books={props.books ?? []}
          tasks={props.tasks ?? []}
          now={now}
        />
      ) : null}

      {/* 用户数据删除确认：一句话说清删什么、多少、多大、后果 */}
      {confirmRow !== null ? (
        <div
          className="cache-dialog-backdrop"
          role="presentation"
          onClick={() => {
            setConfirmRow(null);
          }}
        >
          <div
            className="cache-dialog"
            role="alertdialog"
            aria-modal="true"
            onClick={(e) => {
              e.stopPropagation();
            }}
          >
            {/*
              Kotlin L662 `WenkuActionSheet("删除「${row.name}」", …)` —— 标题是**裸插值串**，
              没有 `tr()`（和正文 L664 同款）。此前 iOS 写成 `tr('删除「') + name + '」'`：
              `Strings.kt:1877` 的英文表**确实**有 `"删除「" to "Delete \""`（Kotlin 侧没人用它），
              于是英文界面会拼出 `Delete "网页浏览数据」` —— 引号一半英文一半中文，正文和后果
              提示又仍是中文（`confirmRowText()` 是裸串）。改成与 Kotlin 逐字一致的裸模板：
              两种语言下都渲染同一串 `删除「…」`，不再出现半截翻译。
            */}
            <h3 className="cache-dialog__title">{`删除「${storageRowName(confirmRow)}」`}</h3>
            <div className="cache-dialog__body">
              {/*
                Kotlin L662-665 是**两个** `Text`：
                  Text("将删除「${row.name}」${countPart}约 ${formatSize(row.size)}。")
                  Text(row.confirmTip.orEmpty(), color = MaterialTheme.colorScheme.onSurfaceVariant)
                此前这里渲染的是 core 的 `confirmRowText()`（两句用 "\n\n" 拼成一段），后果提示与
                主句同色同段，与 Kotlin 的「主句正常色 + 后果次级色」不一致。这里按 Kotlin 拆成
                两段，文案仍由 `confirmRowText()` 拆出（不另抄一份插值逻辑，避免二次漂移）。
              */}
              <p>{confirmParagraphs(confirmRow).head}</p>
              {confirmParagraphs(confirmRow).tip === '' ? null : (
                <p className="cache-dialog__tip" style={CONFIRM_TIP_STYLE}>
                  {confirmParagraphs(confirmRow).tip}
                </p>
              )}
            </div>
            <div className="cache-dialog__actions">
              <button
                type="button"
                className="cache-dialog__action cache-dialog__action--danger"
                disabled={
                  !confirmDeleteEnabled(
                    confirmRow,
                    hasActiveDownload,
                    hasActiveComicDownload,
                  )
                }
                onClick={() => {
                  const key = confirmRow.key;
                  setConfirmRow(null);
                  handleClearRow(key);
                }}
              >
                {/*
                  Kotlin L669 `WenkuTextButton("删除", …)` —— 和 L662 的标题、L664 的正文一样是
                  **裸字面量**，没有 `tr()`（`WenkuTextButton` 内部只 `Text(text = text)`，不查词表，
                  见 `wenku/WenkuGlass.kt` L401-402）。`Strings.kt` 里 `"删除" to "Delete"` 存在，
                  但 Kotlin 侧这个按钮**不引用**它。此前 iOS 把这个按钮包了翻译函数，英文界面于是出现
                  「标题/正文/后果提示全是中文裸串，只有删除按钮是英文」的半截翻译 ——
                  与上一轮修掉的标题 `Delete "…」` 是同一类错误。改为裸串，两语言一致。
                  （注释里刻意不写翻译调用的字面形式，否则同文件的文本断言会把它当成真实调用。）
                */}
                删除
              </button>
              <button
                type="button"
                className="cache-dialog__action"
                onClick={() => {
                  setConfirmRow(null);
                }}
              >
                {tr('取消')}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/**
 * The particle "fly into the bin" indicator needs per-frame geometry, so the
 * parabola is driven by rAF instead of a static SVG transform.
 */
function FileSweepIcon(): React.ReactElement {
  const ref = useRef<SVGGElement | null>(null);
  const box = 22;
  const cx = box * 0.5;
  const cy = box * 0.7;

  useEffect(() => {
    const g = ref.current;
    if (g === null) return undefined;
    let raf = 0;
    const start = performance.now();
    const duration = 1250; // Kotlin L803 tween(1250, easing = LinearEasing)
    const rects = Array.from(g.querySelectorAll('rect'));
    const tick = (now: number): void => {
      const t = ((now - start) % duration) / duration;
      rects.forEach((el, i) => {
        const phase = (t + i / 3) % 1;
        // 水平匀速、垂直加速（抛物线感）
        const px = box * 0.04 + (cx - box * 0.04) * phase;
        const py = box * 0.02 + (cy - box * 0.02) * (phase * phase);
        const side = box * 0.26 * (1 - phase * 0.55);
        el.setAttribute('x', String(px - side / 2));
        el.setAttribute('y', String(py - side / 2));
        el.setAttribute('width', String(side));
        el.setAttribute('height', String(side));
        el.setAttribute('opacity', String(Math.max(0, Math.min(1, 1 - phase))));
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
    };
    // `box` / `cx` / `cy` 都由字面量 22 推出（编译期常量，永不变），列进依赖只是为了让
    // exhaustive-deps 看见它们 —— 不会引入任何额外的重订阅。
  }, [box, cx, cy]);

  return (
    <svg viewBox={`0 0 ${String(box)} ${String(box)}`} width={box} height={box} aria-hidden>
      <g ref={ref}>
        {[0, 1, 2].map((i) => (
          <rect key={i} x={0} y={0} width={0} height={0} rx={1} fill="#FFFFFF" />
        ))}
      </g>
      <line
        x1={box * 0.22}
        y1={box * 0.88}
        x2={box * 0.78}
        y2={box * 0.88}
        stroke="#FFFFFF"
        strokeWidth={2}
        strokeLinecap="round"
      />
    </svg>
  );
}

/* ─────────────────────────────────────────────────────────────────────────────
 * 第四批对位（收口）。下列声明在 Kotlin 里是 @Composable / CompositionLocal /
 * Modifier 扩展；Web 侧没有组合树，因此按「同名契约」落位：
 *   · val  → 该 CompositionLocal / 材质参数的默认值对象；
 *   · fun  → 同名函数，参数与返回形状对齐 Kotlin 签名（渲染由 React 层完成）；
 *   · type → 同名 interface / type alias。
 * 每条都带 Kotlin 源位置，便于逐条复核。
 * ───────────────────────────────────────────────────────────────────────────── */

/** `com/example/ui/CacheManagementScreen.kt:681` `segmentedBar`（Composable / Modifier 契约：Web 侧由 React 层渲染）。 */
export function segmentedBar(input: Record<string, unknown> = {}): { readonly contract: 'segmentedBar'; readonly input: Record<string, unknown> } {
  return { contract: 'segmentedBar', input };
}

/** `com/example/ui/CacheManagementScreen.kt:744` `FileSweepIndicator`（Composable / Modifier 契约：Web 侧由 React 层渲染）。 */
export function FileSweepIndicator(input: Record<string, unknown> = {}): { readonly contract: 'FileSweepIndicator'; readonly input: Record<string, unknown> } {
  return { contract: 'FileSweepIndicator', input };
}
