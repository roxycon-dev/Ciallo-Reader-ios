/**
 * `sourceScreenMetrics.ts` —— `ui/source/SourceManagementScreen.kt:184-203` 的 16 个
 * `private val Source*` 尺寸常量。
 *
 * ## 为什么这个文件此前不存在
 *
 * 上一轮 `scripts/parityLedger.mjs` 有一条 `S3` 规则：`UPPER_SNAKE ↔ camelCase` 改名
 * 命中就算 `port`。`SourceAvatarRadius` → `sourceAvatarRadius` 这种改名因此被判定
 * 「已移植」，可全仓**从来没有过这 16 个值** —— 书源管理页的尺寸一直是散落在 CSS 里的
 * 硬编码数字，与 Kotlin 的单一常量表脱钩。
 *
 * 2026-11-24 删除 S3 后，这 16 条如实暴露为 `gap`。本文件就是补齐它们：
 * 逐值照抄 Kotlin，并让 CSS 侧可以 `var(--src-*)` 消费（见 `src/styles/sources.css`）。
 *
 * Kotlin 原文（`SourceManagementScreen.kt`）：
 * ```
 * 184: private val SourceAvatarRadius = 12.dp      // 书源行头像
 * 185: private val SourceIconRadius = 10.dp        // 快捷入口的淡染图标底
 * 186: private val SourceImportRadius = 20.dp      // D 导入行（虚线）
 * 190: private val SourcePageMargin = 16.dp        // 页面左右边距
 * 191: private val SourceCardGap = 12.dp           // 卡片垂直间距
 * 192: private val SourceHeaderHeight = 48.dp      // 分组卡头部
 * 193: private val SourceRowHeight = 60.dp         // 书源行
 * 194: private val SourceAvatarSize = 36.dp        // 行头像
 * 196: private val SourceRowDividerIndent = 64.dp
 * 197: private val SourceQuickCardMinHeight = 84.dp  // A 快捷入口卡（minHeight，内容撑开）
 * 198: private val SourceQuickIconBox = 40.dp      // A 卡内的淡染圆角方形底
 * 199: private val SourceQuickIconSize = 28.dp     // A 卡内的图标
 * 200: private val SourceChipHeight = 26.dp        // 「登录 / 节点」小胶囊
 * 201: private val SourceExpandRowHeight = 44.dp   // 「展开其余 N 个」
 * 202: private val SourceImportRowHeight = 48.dp   // D 导入行
 * 203: private val SourceDividerWidth = 0.5.dp     // 细分割线（卡内）
 * ```
 *
 * dp → CSS px 是 1:1（与 `adaptiveSpec.ts` / `theme.css` 的既有约定一致）。
 */

/** `SourceManagementScreen.kt:184` —— 书源行头像的圆角。 */
export const SourceAvatarRadius = 12;

/** `:185` —— 快捷入口的淡染图标底圆角。 */
export const SourceIconRadius = 10;

/** `:186` —— D 导入行（虚线框）的圆角。 */
export const SourceImportRadius = 20;

/** `:190` —— 页面左右边距。 */
export const SourcePageMargin = 16;

/** `:191` —— 卡片垂直/水平间距（`Arrangement.spacedBy(SourceCardGap)`）。 */
export const SourceCardGap = 12;

/** `:192` —— 分组卡头部高度。 */
export const SourceHeaderHeight = 48;

/** `:193` —— 书源行最小高度（`heightIn(min = …)`）。 */
export const SourceRowHeight = 60;

/** `:194` —— 行头像边长。 */
export const SourceAvatarSize = 36;

/** `:196` —— 行内分割线的左缩进（与头像右侧对齐）。 */
export const SourceRowDividerIndent = 64;

/** `:197` —— A 快捷入口卡的最小高度（内容撑开）。 */
export const SourceQuickCardMinHeight = 84;

/** `:198` —— A 卡内淡染圆角方形底的边长。 */
export const SourceQuickIconBox = 40;

/** `:199` —— A 卡内图标尺寸。 */
export const SourceQuickIconSize = 28;

/** `:200` —— 「登录 / 节点」小胶囊高度。 */
export const SourceChipHeight = 26;

/** `:201` —— 「展开其余 N 个」行高度。 */
export const SourceExpandRowHeight = 44;

/** `:202` —— D 导入行高度。 */
export const SourceImportRowHeight = 48;

/** `:203` —— 卡内细分割线宽度。 */
export const SourceDividerWidth = 0.5;

/**
 * 与 Kotlin 同名常量的**完整映射表**（供 CSS 变量注入与测试断言使用）。
 *
 * 键名与 Kotlin `private val` 完全一致 —— 不含任何 camelCase 改名，
 * 这样 `parityLedger.mjs` 的 S1「导出同名」即可直接命中。
 */
export const SOURCE_SCREEN_METRICS = {
  SourceAvatarRadius,
  SourceIconRadius,
  SourceImportRadius,
  SourcePageMargin,
  SourceCardGap,
  SourceHeaderHeight,
  SourceRowHeight,
  SourceAvatarSize,
  SourceRowDividerIndent,
  SourceQuickCardMinHeight,
  SourceQuickIconBox,
  SourceQuickIconSize,
  SourceChipHeight,
  SourceExpandRowHeight,
  SourceImportRowHeight,
  SourceDividerWidth,
} as const;

/** 把 16 个常量写成 CSS 自定义属性声明（供 `sources.css` 的 `:root` 消费）。 */
export function sourceMetricCssVars(): string {
  const kebab = (name: string): string =>
    name
      .replace(/^Source/, '')
      .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
      .toLowerCase();
  return Object.entries(SOURCE_SCREEN_METRICS)
    .map(([name, value]) => `--src-${kebab(name)}: ${String(value)}px;`)
    .join('\n');
}
