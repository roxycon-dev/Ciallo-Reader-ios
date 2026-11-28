/**
 * `ui/theme/Theme.kt` 的 React 侧：两个调色板、`LocalAppDarkTheme` 与 `MyApplicationTheme`。
 *
 * Kotlin 三段 → 本文件：
 *   L20      `val LocalAppDarkTheme = staticCompositionLocalOf { false }`  → `LocalAppDarkTheme`
 *   L36-42   `val BasePrimaryColors = listOf(Color(0xFF2563EB), …)`        → `BasePrimaryColors`
 *   L44-50   `val BaseSecondaryColors = listOf(Color(0xFF3B82F6), …)`      → `BaseSecondaryColors`
 *   L52-166  `@Composable fun MyApplicationTheme(darkTheme, colorPrimaryIndex,
 *            colorSecondaryIndex, content)`                               → `<MyApplicationTheme>`
 *
 * 为什么不是「不可移植」：`MyApplicationTheme` 的**可观察结果**只有三样 ——
 * ① `MaterialTheme(colorScheme, typography)` 的解析结果，② `LocalAppDarkTheme`，③ 关闭
 * Android 滚动容器的 overscroll glow（Web 上没有这个效果，见 `@core/ui-theme/theme` 的
 * 「NO WEB EQUIVALENT」）。前两样在这里原样给出：组件用
 * `@core/ui-theme/theme` 的 `resolveColorScheme`（同一份 Kotlin 参数语义：两个索引
 * `getOrElse { [2] }`、深浅两套 slot、`tertiary = primary`）算出主题，再通过
 * `LocalAppDarkTheme` / `LocalAppTheme` 两个 context 向下传。
 *
 * 参数默认值与 Kotlin 一致：
 *   · `darkTheme`        默认 `isSystemInDarkTheme()` → Web 侧读 `prefers-color-scheme`；
 *   · `colorPrimaryIndex` 默认 2（绿）；
 *   · `colorSecondaryIndex` 默认 2（绿）。
 * 越界 / `NaN` 索引一律落 2（`getOrElse` 语义，由 `resolveColorScheme` 保证）。
 */
import { createContext, useContext, type ReactElement, type ReactNode } from 'react';

import {
  BASE_PRIMARY_COLORS,
  BASE_SECONDARY_COLORS,
  DEFAULT_PRIMARY_INDEX,
  DEFAULT_SECONDARY_INDEX,
  type ResolvedTheme,
  resolveColorScheme,
} from '@core/ui-theme/theme';

export const LocalAppDarkTheme = createContext(false);

/** Kotlin `MaterialTheme(colorScheme, typography)` 的解析结果（`ResolvedTheme`）。 */
export const LocalAppTheme = createContext<ResolvedTheme | null>(null);

/** 读 `MyApplicationTheme` 解析出来的主题；不在它下面时抛错（而不是悄悄给一份默认色）。 */
export function useAppTheme(): ResolvedTheme {
  const theme = useContext(LocalAppTheme);
  if (theme === null) {
    throw new Error('useAppTheme() 必须在 <MyApplicationTheme> 内使用');
  }
  return theme;
}

/** Kotlin `isSystemInDarkTheme()`：Web 侧的等价信号是 `prefers-color-scheme`。 */
export function isSystemInDarkTheme(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

/** Kotlin L36-L42 `val BasePrimaryColors` —— 0 蓝 / 1 紫 / 2 绿 / 3 粉 / 4 橙。 */
export const BasePrimaryColors = BASE_PRIMARY_COLORS;

/** Kotlin L44-L50 `val BaseSecondaryColors` —— 同一组色相，压一档明度。 */
export const BaseSecondaryColors = BASE_SECONDARY_COLORS;

export interface MyApplicationThemeProps {
  /** Kotlin L55 `darkTheme: Boolean = isSystemInDarkTheme()`。 */
  readonly darkTheme?: boolean;
  /** Kotlin L56 `colorPrimaryIndex: Int = 2`。 */
  readonly colorPrimaryIndex?: number;
  /** Kotlin L57 `colorSecondaryIndex: Int = 2`。 */
  readonly colorSecondaryIndex?: number;
  /** Kotlin L58 `content: @Composable () -> Unit`。 */
  readonly children: ReactNode;
}

/**
 * Kotlin L52-L166 `MyApplicationTheme`。
 *
 * 与 Kotlin 的对应关系：
 *   · `animateColorAsState(…, tween(600, IosMotion.EaseOut))` → `ResolvedTheme.colorTransitionCss`
 *     （Web 侧由宿主把这条 transition 交给 CSS，见 `@core/ui-theme/theme`）；
 *   · `MaterialTheme(colorScheme = colorScheme, typography = Typography)` → `LocalAppTheme`
 *     里同时带 `colorScheme` 与 `typography`；
 *   · `CompositionLocalProvider(LocalAppDarkTheme provides darkTheme)` → 内层 Provider。
 */
export function MyApplicationTheme(props: MyApplicationThemeProps): ReactElement {
  const darkTheme = props.darkTheme ?? isSystemInDarkTheme();
  const theme = resolveColorScheme({
    darkTheme,
    // Kotlin L56/L57 的默认值就是 2；`NaN` / 越界仍由 `resolveAccent` 的 `getOrElse` 兜到 2。
    colorPrimaryIndex: props.colorPrimaryIndex ?? DEFAULT_PRIMARY_INDEX,
    colorSecondaryIndex: props.colorSecondaryIndex ?? DEFAULT_SECONDARY_INDEX,
  });
  return (
    <LocalAppDarkTheme.Provider value={darkTheme}>
      <LocalAppTheme.Provider value={theme}>{props.children}</LocalAppTheme.Provider>
    </LocalAppDarkTheme.Provider>
  );
}

export function AppDarkThemeProvider(props: { readonly dark: boolean; readonly children: ReactNode }) {
  return <LocalAppDarkTheme.Provider value={props.dark}>{props.children}</LocalAppDarkTheme.Provider>;
}
