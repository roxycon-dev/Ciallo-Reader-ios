import { getGlassQualitySnapshot } from '@ui/components/glassAppearanceRuntime';
import { createPaperPageTransitionController, type PaperPageTransitionController } from './paperPageTransition';
import type { RouteKey } from '@ui/state/appStore';

/**
 * `MainActivity.kt` 里用 `paperComposable(route, navController, revealContent = true)` 注册的路由。
 *
 * `PullOutHosts.kt:177-188`：
 * ```kotlin
 * composable(route = route, arguments = arguments) { entry ->
 *     if (revealContent) com.example.ui.wenku.WenkuPageEntrance(transition) { content(entry) }
 *     else content(entry)
 * }
 * ```
 * 也就是**只有这些路由**会拿到 `WenkuContentClock`（逐部件 `wenkuPagePart(order)` 错峰浮现）；
 * 其余路由直接渲染内容，不播入场时钟。
 *
 * 逐条取自 `MainActivity.kt`（行号见每项注释）。`LIBRARY_SEARCH_ROUTE`（:1529）与
 * `comic_chapters?…`（:1564）是带参数的，由 `revealsPaperContent()` 用前缀判定。
 */
export const PAPER_REVEAL_ROUTES: ReadonlySet<RouteKey> = new Set<RouteKey>([
  'onboarding',        // MainActivity.kt:678
  /* `MainActivity.kt:1255` 的 `paperComposable("settings")` 在 iOS 侧是 `main` 路由的一个 Tab
     （`RouteKey` 里没有独立的 'settings'），因此不在此表 —— 它走 `main` 的常规转场。 */
  'godRanking',        // MainActivity.kt:1316
  'comicChapters',     // MainActivity.kt:1564
  'cacheManagement',   // MainActivity.kt:2041
  'themePalette',      // MainActivity.kt:2045
  'cardAppearance',    // MainActivity.kt:2055
  'sourceManagement',  // MainActivity.kt:2066
  'deviceTransfer',    // MainActivity.kt:2080
  'networkToolbox',    // MainActivity.kt:2120
  'credentialVault',   // MainActivity.kt:2050（1.6.11 新增，revealContent = true）
]);

/** `libraySearch/…` 与 `comicChapters/…` 的带参形态也是 `revealContent = true`。 */
export function revealsPaperContent(route: RouteKey): boolean {
  return PAPER_REVEAL_ROUTES.has(route) || route.startsWith('librarySearch/') || route.startsWith('comicChapters/');
}


interface MountedPaper {
  route: string;
  controller: PaperPageTransitionController;
  closing: boolean;
}

let mounted: MountedPaper | null = null;
const presented = new Set<string>();

/** Plain detail-title taps on Android have a virtual origin and use the light surface spring. */
export function mountLibraryPaperRoute(route: string, surface: HTMLElement): () => void {
  const seen = presented.has(route);
  const controller = createPaperPageTransitionController(surface, {
    mode: 'surface', initialProgress: seen ? 1 : 0,
    ...(getGlassQualitySnapshot() === 'MINIMAL' ? { reducedMotion: true } : {}),
  });
  const entry: MountedPaper = { route, controller, closing: false };
  mounted = entry;
  if (!seen) void controller.open().then((result) => {
    if (result === 'finished' && mounted === entry) presented.add(route);
  });
  return () => {
    if (mounted === entry) mounted = null;
    controller.dispose();
  };
}

export function closeLibraryPaperRoute(route: string, commit: () => void): boolean {
  const entry = mounted;
  if (entry?.route !== route) return false;
  if (entry.closing) return true;
  entry.closing = true;
  const finish = (shouldCommit: boolean) => {
    if (mounted !== entry) return;
    entry.closing = false;
    if (shouldCommit) commit();
  };
  void entry.controller.close().then((result) => finish(result === 'finished'), () => finish(true));
  return true;
}

export function pruneLibraryPaperRoutes(routes: ReadonlySet<string>): void {
  for (const route of presented) if (!routes.has(route)) presented.delete(route);
}
