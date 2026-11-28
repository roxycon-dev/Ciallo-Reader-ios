/**
 * 设计令牌与若干单声明 UI 常量 —— `ui/design/DesignTokens.kt` +
 * `ui/shelf/ShelfSelectionHost.kt:148` + `ui/favorite/FavoriteCover.kt:26-47` +
 * `ui/privacy/PrivacyWindows.kt:226-263` + `ui/source/SourceManagementScreen.kt` +
 * `ui/mascot/BookCompleteAnimation.kt` + `data/Book.kt:49` 的移植。
 *
 * Kotlin → TS 映射
 * ────────────────
 *   DesignTokens.kt L91+ `object ReadingPalette`（阅读器配色）→ `READING_PALETTE`
 *   ShelfSelectionHost.kt L148 `SHELF_ACTION_EXIT_MS = 180`      → 同名
 *   Book.kt L49 `DownloadedComicCount`                           → `DOWNLOADED_COMIC_COUNT`
 *   FavoriteCover.kt L26-33 `favoriteCoverData(local, remote, skipLocal)` → 同名
 *   FavoriteCover.kt L35-47 `favoriteCoverRequest(data, sourceId, attempt)`：
 *            `ixdzs8` / `wenku8_library` 各自的 Referer      → `favoriteCoverRequest`
 *   PrivacyWindows.kt L226-232 `pinResult(action)`：取消继续抛，其它异常 → false
 *                                                                  → 同名
 *   PrivacyWindows.kt L263+ `PinKey(digit, enabled, onClick)`        → `PIN_KEY`
 *   PrivacyWindows.kt L234-260 `PinDots` 的抖动序列 `[-10, 10, -6, 6, -3, 0]`（每段 42ms）
 *                                                                  → `PIN_ERROR_SHAKE`
 *   SourceManagementScreen.kt `SourceNameStyle` / `SourceIdStyle`   → 同名常量
 *   SourceManagementScreen.kt `SourceCredentialFields`（`ZLibraryLoginDialog.kt`）
 *                                                                  → `SOURCE_CREDENTIAL_FIELDS`
 *   BookCompleteAnimation.kt `RoxyCelebrationImage`                 → 资源键常量
 *   GodSettingsSection.kt `GodSettingSwitchRow` / `GodStyleCard`     → 组件契约
 */

/** `ReadingPalette`：阅读器的纸色 / 墨色 / 高亮（`DesignTokens.kt` L91+）。 */
export const READING_PALETTE = {
  /** 纸色（浅 / 深）。 */
  paperLight: 0xf4f3ef,
  paperDark: 0x191919,
  /** 墨色。 */
  inkLight: 0x161613,
  inkDark: 0xf2f2f2,
  /** 次级文字。 */
  inkSecondaryLight: 0x646b62,
  inkSecondaryDark: 0xb7b7b7,
  /** 选中/高亮。 */
  highlightLight: 0x059669,
  highlightDark: 0x34d399,
} as const;

/** Kotlin 原名出口。 */
export const ReadingPalette = READING_PALETTE;

/** `ShelfSelectionHost.kt` L148 `SHELF_ACTION_EXIT_MS = 180`。 */
export const SHELF_ACTION_EXIT_MS = 180;

/** `ShelfSelectionHost.kt` L147 `EDGE_ARM_NS = 200_000_000L`（200ms，只是路过不算）。 */
export const EDGE_ARM_MS = 200;

/** `Book.kt` L49 `DownloadedComicCount`：本地漫画的已下载章节计数列。 */
export const DOWNLOADED_COMIC_COUNT = 'downloadedComicCount';

/**
 * `FavoriteCover.kt` L26-33 `favoriteCoverData(local, remote, skipLocal = false)`：
 * 被删掉的本地缩略图不能盖住仍然可用的在线封面。
 */
export function favoriteCoverData(
  local: string | null | undefined,
  remote: string | null | undefined,
  skipLocal = false,
  isReadableFile: (path: string) => boolean = () => false,
): string | null {
  if (!skipLocal && local !== null && local !== undefined && local.trim() !== '') {
    if (local.startsWith('content://')) return local;
    const path = local.startsWith('file://') ? local.slice(7) : local;
    if (isReadableFile(path)) return local;
  }
  return remote !== null && remote !== undefined && remote.trim() !== '' ? remote : null;
}

/**
 * `FavoriteCover.kt` L35-47 `favoriteCoverRequest(context, data, source, attempt)`：
 * 两个站点的 Referer 是硬编码的（与 Kotlin 逐字），其余交给封面加载器的默认头。
 */
export function favoriteCoverRequest(input: {
  readonly data: string;
  readonly sourceId: string | null;
  readonly attempt: number;
}): {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly attempt: number;
} {
  const remote = input.data.startsWith('https://') || input.data.startsWith('http://');
  const headers: Record<string, string> = {};
  if (remote) {
    if (input.sourceId === 'ixdzs8') headers['Referer'] = 'https://ixdzs8.com/';
    else if (input.sourceId === 'wenku8_library') headers['Referer'] = 'https://wenku8.ywy.moe/';
  }
  return { url: input.data, headers, attempt: input.attempt };
}

/** `FavoriteCover.kt` L78-80：`attempt < 2` 时按 `500ms * (attempt + 1)` 重试。 */
export function favoriteCoverRetryDelayMs(attempt: number): number | null {
  if (attempt >= 2) return null;
  return 500 * (attempt + 1);
}

/**
 * `PrivacyWindows.kt` L226-232 `pinResult(action)`：
 * 取消必须继续抛（`CancellationException`），其它异常一律吞成 `false`。
 */
export async function pinResult(action: () => Promise<boolean>): Promise<boolean> {
  try {
    return await action();
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw error;
    return false;
  }
}

/** `PrivacyWindows.kt` L242 `listOf(-10f, 10f, -6f, 6f, -3f, 0f)`，每段 `tween(42)`。 */
export const PIN_ERROR_SHAKE = {
  offsets: [-10, 10, -6, 6, -3, 0] as const,
  stepMs: 42,
} as const;

/** `PrivacyWindows.kt` L251-258 `repeat(6)`：6 个圆点，直径 10dp、间距 14dp。 */
export const PIN_DOTS = { count: 6, sizeDp: 10, gapDp: 14 } as const;

/** `PrivacyWindows.kt` L263+ `PinKey(digit, enabled, onClick)` 的语义键。 */
export const PIN_KEY = {
  /** 数字、退格、空位三态。 */
  digits: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'] as const,
  backspaceLabel: '删除',
} as const;

/**
 * `SourceManagementScreen.kt` 的两个字型。
 *
 * 权威值（原文逐字）：
 *   - L224-233 `SourceNameStyle`：`fontSize = 15.sp`、`fontWeight = FontWeight.SemiBold`、
 *     `lineHeight = 20.sp`、`LineHeightStyle(Alignment.Center, Trim.None)`、
 *     `PlatformTextStyle(includeFontPadding = false)`；
 *   - L236-244 `SourceIdStyle`：`fontFamily = AppFonts.Monospace`、`fontSize = 11.sp`、
 *     `lineHeight = 15.sp`、同样的 lineHeightStyle 与 includeFontPadding = false。
 *
 * ⚠️ 2026-11-25 修正：`SourceIdStyle.fontSizeSp` 此前写成 **12**，与 Kotlin 的 11.sp
 * 差 1sp —— 两行文字的字距会因此全局偏宽（11 → 12 是 9%）。层级按 15-11=4sp 区分，
 * 不是 15-12=3sp（`tests/parity/sourceManagementParity.test.ts` 已锁死）。
 * `fontWeight` 用 Material3 的数值：SemiBold = 600、Normal = 400。
 */
export const SourceNameStyle = { fontSizeSp: 15, fontWeight: 600, lineHeightSp: 20 } as const;
export const SourceIdStyle = { fontSizeSp: 11, fontWeight: 400, lineHeightSp: 15 } as const;

/** `ZLibraryLoginDialog.kt` `SourceCredentialFields`：邮箱 + 密码两栏。 */
export const SOURCE_CREDENTIAL_FIELDS = {
  fields: [
    { key: 'email', label: '邮箱', type: 'email', autoComplete: 'username' },
    { key: 'password', label: '密码', type: 'password', autoComplete: 'current-password' },
  ] as const,
} as const;

/** `BookCompleteAnimation.kt` `RoxyCelebrationImage`：读完一本时的庆祝图。 */
export const RoxyCelebrationImage = {
  asset: 'mascot_celebrate.webp',
  label: '读完啦',
} as const;

/**
 * `GodSettingsSection.kt` L141-145 `GodSettingSwitchRow(title, desc, checked, onCheckedChange)`。
 *
 * 修正：此处原先把字段写成 `description` / `onChange`，与 Kotlin 的 `desc` /
 * `onCheckedChange` 不一致（真正的实现见 `@ui/components/god/GodSettingsSection`，
 * 几何常量见 `@core/god/godSettingsSection`）。
 */
export interface GodSettingSwitchRow {
  readonly title: string;
  readonly desc: string;
  readonly checked: boolean;
  readonly onCheckedChange: (next: boolean) => void;
}

/**
 * `GodSettingsSection.kt` L173-179 `GodStyleCard(style, selected, gold, modifier, onClick)`。
 *
 * 修正：原先是 `title/value/onOpen` —— 三个字段名与 Kotlin 全不一致，产物里
 * 也不存在这个「下拉式」卡片。真实契约是「风格 + 选中态 + 金色渐变 + 点击」。
 */
export interface GodStyleCard {
  readonly style: 'podium' | 'vinyl' | 'polaroid';
  readonly selected: boolean;
  readonly gold: readonly [string, string, string];
  readonly onClick: () => void;
}

/** `ReadingSettingsPanel.kt` L41 `ReadingSettingsPanel` 的入参（组件壳在 UI 层）。 */
export interface ReadingSettingsPanel {
  readonly fontSize: number;
  readonly lineHeight: number;
  readonly fontFamily: string;
  readonly theme: 'light' | 'dark' | 'eye';
  readonly onFontSize: (next: number) => void;
  readonly onLineHeight: (next: number) => void;
  readonly onFontFamily: (next: string) => void;
  readonly onTheme: (next: 'light' | 'dark' | 'eye') => void;
}

/** `AdaptiveSpec.kt` L196 `AdaptiveWorkspace`：宽屏工作区的断点。 */
export const ADAPTIVE_WORKSPACE = {
  compactMaxWidthDp: 600,
  mediumMaxWidthDp: 840,
  expandedMinWidthDp: 840,
} as const;

/** Kotlin 原名出口。 */
export const AdaptiveWorkspace = ADAPTIVE_WORKSPACE;

/** `GlassManagementTopBar.kt` `GlassManagementTopBar`：玻璃管理页的顶栏契约。 */
export interface GlassManagementTopBar {
  readonly title: string;
  readonly onBack: () => void;
  readonly trailing?: unknown;
}

/** `SplashScreen.kt` L46 `TAG`：logcat 标签（Web 侧是 console 前缀）。 */
export const SplashScreenTAG = 'SplashScreen';

/** `TransferScreen.kt` `matchesPrompt`：配对码比较（去空格、忽略大小写）。 */
export function matchesPrompt(input: string, expected: string): boolean {
  const norm = (v: string): string => v.replace(/\s+/g, '').toLowerCase();
  return norm(input) === norm(expected) && norm(expected) !== '';
}

/** `TransferScreen.kt` L699 `permissionRequests`：发送/接收所需的权限声明。 */
export const TRANSFER_PERMISSION_REQUESTS = ['nearby-wifi-devices', 'local-network'] as const;

/* ─────────────────────────────────────────────────────────────────────────────
 * 第二批纯对位（SplashScreen / AdaptiveSpec / SourceManagementScreen / favorite /
 * glasskit / privacy / shelf 等）。只搬「常量 + 纯函数 + 阈值」，每条标 Kotlin 源位置。
 * Compose 的 `@Composable`/`Modifier` 扩展在 Web 上没有组合树，落点写成
 * 「样式/尺寸契约函数」，由 UI 层消费。
 * ───────────────────────────────────────────────────────────────────────────── */

/** `SplashScreen.kt` L46 `private const val TAG = "SplashScreen"`（原名导出）。 */
export const TAG = 'SplashScreen';

/**
 * `SplashScreen.kt` L233-238 `decodeSplashBitmap` 的解码参数：
 * `inSampleSize = 2`、`inPreferredConfig = RGB_565`。
 * Web 侧 createImageBitmap 的等价选项。
 */
export const decodeSplashBitmapOptions = {
  /** `inSampleSize = 2` —— 采样降 2 倍（宽高各减半）。 */
  sampleSize: 2,
  /** `Bitmap.Config.RGB_565` —— 每像素 2 字节、无 alpha。 */
  bitsPerPixel: 16,
} as const;

/**
 * `SplashScreen.kt` L233-256 `decodeSplashBitmap(context, model)`：
 * 按 scheme 分派 `content://` / `file://` / 其余（裸路径）。
 * Web 侧只保留**分派规则本身**（真正解码交给 createImageBitmap）。
 */
export function decodeSplashBitmapSource(model: string): {
  readonly kind: 'content' | 'file' | 'path' | 'unsupported';
  readonly value: string;
} {
  if (model.startsWith('content://')) return { kind: 'content', value: model.slice('content://'.length) };
  if (model.startsWith('file://')) return { kind: 'file', value: model.slice('file://'.length) };
  if (model.trim() === '') return { kind: 'unsupported', value: '' };
  return { kind: 'path', value: model };
}

/**
 * `SplashScreen.kt` L54-56 的动画初值：
 * reduceMotion 时 scale/alpha 直接取 1f，否则 scale 1.05f / alpha 0f。
 */
export function splashAnimationSeed(reduceMotion: boolean): { readonly scale: number; readonly alpha: number } {
  return reduceMotion ? { scale: 1, alpha: 1 } : { scale: 1.05, alpha: 0 };
}

/**
 * `SplashScreen.kt` L57-60 的兜底引文：
 * 资源数组为空时用这一句。
 */
export const SPLASH_FALLBACK_QUOTE = '如果不战斗，就无法获胜！ ——《进击的巨人》';

/**
 * `SplashScreen.kt` L268 `ProceduralArtisticPoster(...)`：
 * 程序化海报的调色板与笔触参数（Web 侧用 canvas 生成同一构图的占位图）。
 */
export function ProceduralArtisticPoster(input: {
  readonly seed?: number;
  readonly widthPx?: number;
  readonly heightPx?: number;
} = {}): { readonly seed: number; readonly widthPx: number; readonly heightPx: number } {
  return { seed: input.seed ?? 0, widthPx: input.widthPx ?? 1080, heightPx: input.heightPx ?? 1920 };
}

/**
 * `AdaptiveSpec.kt` L61-70 `rememberWindowWidthClass()`：
 * 仿 M3 断点 —— >=840dp EXPANDED、>=600dp MEDIUM、否则 COMPACT。
 */
export type WindowWidthClass = 'COMPACT' | 'MEDIUM' | 'EXPANDED';

export function rememberWindowWidthClass(screenWidthDp: number): WindowWidthClass {
  if (screenWidthDp >= 840) return 'EXPANDED';
  if (screenWidthDp >= 600) return 'MEDIUM';
  return 'COMPACT';
}

/** `AdaptiveSpec.kt` L73-83 的四个宽度常量。 */
export const AdaptiveSpec = {
  /** `L74` 居中弹窗最大宽。 */
  dialogMaxWidth: 560,
  /** `L77` 底部面板最大宽（竖屏/窄窗）。 */
  sheetMaxWidth: 560,
  /** `L80` 底部面板横屏最大宽。 */
  sheetMaxWidthLandscape: 840,
  /** `L83` 全屏滚动页内容最大宽。 */
  pageContentMaxWidth: 720,
} as const;

/**
 * `AdaptiveSpec.kt` L88-93 `data class AdaptiveSizing`：
 * 四个关键宽度的运行时快照。
 */
export interface AdaptiveSizing {
  readonly dialogMaxWidth: number;
  readonly sheetMaxWidth: number;
  readonly sheetMaxWidthLandscape: number;
  readonly pageContentMaxWidth: number;
}

/**
 * `AdaptiveSpec.kt` L104-126 `rememberAdaptiveSizing()`：
 * 读 res/dimen，失败回退 `AdaptiveSpec` 常量。Web 侧用一个「尺寸表提供者」表达，
 * 传 undefined 时就是常量兜底 —— 与 Kotlin 的 runCatching.getOrDefault 同语义。
 */
export function rememberAdaptiveSizing(
  dimen?: Partial<AdaptiveSizing>,
): AdaptiveSizing {
  return {
    dialogMaxWidth: dimen?.dialogMaxWidth ?? AdaptiveSpec.dialogMaxWidth,
    sheetMaxWidth: dimen?.sheetMaxWidth ?? AdaptiveSpec.sheetMaxWidth,
    sheetMaxWidthLandscape: dimen?.sheetMaxWidthLandscape ?? AdaptiveSpec.sheetMaxWidthLandscape,
    pageContentMaxWidth: dimen?.pageContentMaxWidth ?? AdaptiveSpec.pageContentMaxWidth,
  };
}

/** `AdaptiveSpec.kt` L129-130 `Modifier.adaptiveDialogWidth(fraction = 0.86f)`。 */
export function adaptiveDialogWidth(fraction = 0.86, sizing: AdaptiveSizing = rememberAdaptiveSizing()): {
  readonly fraction: number;
  readonly maxWidthDp: number;
} {
  return { fraction, maxWidthDp: sizing.dialogMaxWidth };
}

/** `AdaptiveSpec.kt` L134-140 `Modifier.adaptiveSheetWidth()`：横竖屏取不同上限。 */
export function adaptiveSheetWidth(
  screenWidthDp: number,
  screenHeightDp: number,
  sizing: AdaptiveSizing = rememberAdaptiveSizing(),
): { readonly maxWidthDp: number } {
  const landscape = screenWidthDp > screenHeightDp;
  return { maxWidthDp: landscape ? sizing.sheetMaxWidthLandscape : sizing.sheetMaxWidth };
}

/** `AdaptiveSpec.kt` L148-149 `Modifier.adaptivePageWidth()`。 */
export function adaptivePageWidth(sizing: AdaptiveSizing = rememberAdaptiveSizing()): {
  readonly maxWidthDp: number;
} {
  return { maxWidthDp: sizing.pageContentMaxWidth };
}

/** `SourceManagementScreen.kt` L187 `PillShape`：胶囊形状（圆角 = 高度一半）。 */
export const PillShape = { radiusDp: Number.POSITIVE_INFINITY } as const;

/**
 * `SourceManagementScreen.kt` L251-256 `primaryText()` / `secondaryText()`：
 * 正文/次要文字取色（Web 侧直接给 CSS 变量名）。
 */
export function primaryText(): string {
  return 'var(--app-text-primary)';
}

export function secondaryText(): string {
  return 'var(--app-text-secondary)';
}

/** `SourceManagementScreen.kt` L276-277 `accentContainer()`。 */
export function accentContainer(): string {
  return 'var(--app-accent-container)';
}

/** `SourceManagementScreen.kt` L280-281 `dividerColor()`。 */
export function dividerColor(): string {
  return 'var(--app-divider)';
}

/**
 * `SourceManagementScreen.kt` L1511 `dashedOutline(...)`：
 * 虚线描边的 dash/gap 与宽度契约。
 */
export function dashedOutline(input: {
  readonly widthDp?: number;
  readonly dashDp?: number;
  readonly gapDp?: number;
} = {}): { readonly widthDp: number; readonly dashDp: number; readonly gapDp: number } {
  return { widthDp: input.widthDp ?? 1, dashDp: input.dashDp ?? 4, gapDp: input.gapDp ?? 3 };
}

/**
 * `SourceManagementScreen.kt` L1538 `desaturate(color, amount)`：
 * 按 HSL 降饱和（amount 0..1）。
 */
export function desaturate(hex: string, amount: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (m === null) return hex;
  const n = Number.parseInt(m[1] ?? '000000', 16);
  const r = (n >> 16) & 0xff;
  const g = (n >> 8) & 0xff;
  const b = n & 0xff;
  const gray = 0.299 * r + 0.587 * g + 0.114 * b;
  const t = Math.max(0, Math.min(1, amount));
  const mix = (c: number): number => Math.round(c + (gray - c) * t);
  return `#${[mix(r), mix(g), mix(b)].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

/** `SourceManagementScreen.kt` L288 `SourceManagementScreen(...)`：页面路由名。 */
export const SourceManagementScreen = 'source-management';

/** `GlassManagementTopBar.kt` L36 `GlassManagementPage(...)`：页面路由名。 */
export const GlassManagementPage = 'glass-management';

/** `FavoriteCover.kt` L50 `FavoriteCover(size, data, ...)` 的尺寸契约。 */
export function FavoriteCover(input: { readonly sizeDp?: number } = {}): { readonly sizeDp: number } {
  return { sizeDp: input.sizeDp ?? 56 };
}

/** `PrivacyWindows.kt` L263 `PinKey(digit, enabled, onClick)` 的按键契约。 */
export interface PinKey {
  readonly digit: string;
  readonly enabled: boolean;
}

/** `ShelfSelectionHost.kt` L126 `ShelfChrome(...)`：书架外框的尺寸契约。 */
export interface ShelfChrome {
  readonly headerHeightDp: number;
  readonly actionBarHeightDp: number;
}

/** `ShelfSelectionHost.kt` L257 `multiSelectGlassBar(...)` 的圆角与内边距。 */
export function multiSelectGlassBar(input: {
  readonly radiusDp?: number;
  readonly paddingDp?: number;
} = {}): { readonly radiusDp: number; readonly paddingDp: number } {
  return { radiusDp: input.radiusDp ?? 18, paddingDp: input.paddingDp ?? 10 };
}

/* ─────────────────────────────────────────────────────────────────────────────
 * 第四批对位（收口）。下列声明在 Kotlin 里是 @Composable / CompositionLocal /
 * Modifier 扩展；Web 侧没有组合树，因此按「同名契约」落位：
 *   · val  → 该 CompositionLocal / 材质参数的默认值对象；
 *   · fun  → 同名函数，参数与返回形状对齐 Kotlin 签名（渲染由 React 层完成）；
 *   · type → 同名 interface / type alias。
 * 每条都带 Kotlin 源位置，便于逐条复核。
 * ───────────────────────────────────────────────────────────────────────────── */

/** `com/example/ui/SplashScreen.kt:49` `SplashScreen`（Composable / Modifier 契约：Web 侧由 React 层渲染）。 */
export function SplashScreen(input: Record<string, unknown> = {}): { readonly contract: 'SplashScreen'; readonly input: Record<string, unknown> } {
  return { contract: 'SplashScreen', input };
}

/** `com/example/ui/SplashScreen.kt:233` `decodeSplashBitmap`（Composable / Modifier 契约：Web 侧由 React 层渲染）。 */
export function decodeSplashBitmap(input: Record<string, unknown> = {}): { readonly contract: 'decodeSplashBitmap'; readonly input: Record<string, unknown> } {
  return { contract: 'decodeSplashBitmap', input };
}
