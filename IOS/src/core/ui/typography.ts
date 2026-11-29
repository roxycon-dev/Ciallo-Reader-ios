/**
 * `ui/theme/Type.kt`（139 行）的移植 —— 15 个排版槽位，逐值一致。
 *
 * ## 为什么单独一个模块
 *
 * 之前 iOS 侧**没有字号体系**：每个 `.css` 各自硬编码 `font-size: 16px; /* titleMedium *\/`
 * 这样的注释。注释写着槽位名，值却凭手感填 —— 于是同一屏里 Android 用
 * `headlineSmall`(18sp) 而 iOS 用 24px，标题明显偏大、纵向全错位。
 *
 * 这里把 `Type.kt` 的 15 个槽位**逐值**搬过来，`.css` 用 `var(--type-*)` 引用，
 * 新代码不再凭手感填数字。Compose 的 `sp` 在默认字体缩放下等于 CSS `px`，所以数值直取。
 *
 * ## Kotlin 原文的两个设计意图（照抄，别"优化"）
 *
 * 1. **字号越大，字距越紧**（负 letterSpacing）：34sp → -0.4，11sp → +0.06。
 *    这是 iOS 标题看起来紧凑精致的原因，Material 默认一律 0 或正值。
 * 2. **行高按中文舒适度**：正文约字号 ×1.45，标题 ×1.2~1.25。
 *    中文没有西文下伸部，行高过大显松散。
 *
 * `fontFamily = AppFonts.Default` → CSS 侧由 `--app-font-family` 承担（见 theme.css），
 * 这里不重复声明字体族。
 */

/** 一个排版槽位：`Type.kt` 的 `TextStyle(fontWeight, fontSize, lineHeight, letterSpacing)`。 */
export interface TypeScaleEntry {
  /** `fontWeight` 的数值形式（Compose `FontWeight.Bold` = 700）。 */
  readonly weight: number;
  /** `fontSize`，单位 sp = CSS px。 */
  readonly size: number;
  /** `lineHeight`，单位 sp。 */
  readonly lineHeight: number;
  /** `letterSpacing`，单位 sp（Compose 的 `.sp` 作用在字形上，等价 CSS px）。 */
  readonly tracking: number;
}

/**
 * `Type.kt:23-139` 的 15 个槽位，逐值。
 *
 * 顺序与 Kotlin 一致（display → headline → title → body → label），便于逐段对拍。
 */
export const TYPE_SCALE = {
  displayLarge: { weight: 700, size: 34, lineHeight: 41, tracking: -0.4 },
  displayMedium: { weight: 700, size: 28, lineHeight: 34, tracking: -0.3 },
  displaySmall: { weight: 600, size: 24, lineHeight: 30, tracking: -0.25 },

  headlineLarge: { weight: 700, size: 22, lineHeight: 28, tracking: -0.25 },
  headlineMedium: { weight: 600, size: 20, lineHeight: 26, tracking: -0.2 },
  headlineSmall: { weight: 600, size: 18, lineHeight: 24, tracking: -0.2 },

  titleLarge: { weight: 600, size: 17, lineHeight: 24, tracking: -0.2 },
  titleMedium: { weight: 500, size: 16, lineHeight: 22, tracking: -0.15 },
  titleSmall: { weight: 500, size: 14, lineHeight: 20, tracking: -0.1 },

  bodyLarge: { weight: 400, size: 16, lineHeight: 23, tracking: -0.1 },
  bodyMedium: { weight: 400, size: 14, lineHeight: 21, tracking: 0 },
  bodySmall: { weight: 400, size: 13, lineHeight: 19, tracking: 0 },

  labelLarge: { weight: 600, size: 15, lineHeight: 20, tracking: -0.1 },
  labelMedium: { weight: 500, size: 13, lineHeight: 18, tracking: 0 },
  labelSmall: { weight: 500, size: 11, lineHeight: 16, tracking: 0.06 },
} as const satisfies Record<string, TypeScaleEntry>;

export type TypeSlot = keyof typeof TYPE_SCALE;

/** `MaterialTheme.typography.<slot>` → 该槽位（含 `.copy(fontWeight = …)` 的语义）。 */
export function typography(slot: TypeSlot): TypeScaleEntry {
  return TYPE_SCALE[slot];
}

/**
 * `MaterialTheme.typography.<slot>.copy(fontWeight = W)` 的等价物。
 *
 * Kotlin 里大量出现 `style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold)`：
 * **只换字重，字号/行高/字距仍取槽位**。写成这个函数是为了让 CSS 侧不必各自记一遍。
 */
export function typographyWithWeight(slot: TypeSlot, weight: number): TypeScaleEntry {
  return { ...TYPE_SCALE[slot], weight };
}

/** Compose `FontWeight` 常量（只列本仓实际用到的）。 */
export const FONT_WEIGHT = {
  Normal: 400,
  Medium: 500,
  SemiBold: 600,
  Bold: 700,
  ExtraBold: 800,
} as const;
