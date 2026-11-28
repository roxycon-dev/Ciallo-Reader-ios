/**
 * Kotlin → TS map
 * ──────────────
 * 权威源：`novel-reader/app/src/main/java/com/example/ui/OnboardingScreen.kt`（只读）。
 *
 *   L45-55  `private data class OnboardingPage(rawTitle, rawDescription, imageRes, rawLabel, code)`
 *             → `OnboardingPageDef`
 *             Kotlin 的 `title` / `description` / `label` 是 **getter**（`get() = tr(raw…)`），
 *             在**读取时**翻译 —— 顶层 `val` 在类加载期就构造好了，构造参数里调 `tr()`
 *             会把语言永久冻住。所以本模块只存 `raw*` 原文，渲染层逐次 `tr()`。
 *   L57-86  `private val onboardingPages = listOf(…)` 4 条 → `ONBOARDING_PAGES`
 *   L180-242 `OnboardingStory(page, index)`            → `onboardingStory(index)`
 *   L149-163 步骤点：`Row(spacedBy(5.dp))` + `Box(size(width.dp, 5.dp))`，
 *             `width = if (index == page) 22f else 7f` → `ONBOARDING_DOT_*`
 *
 * 纯度：`src/core/**` 不得 import React / DOM / Capacitor（ESLint `no-restricted-imports`），
 * 因此这里只有纯数据 + 纯函数；文案翻译由 UI 层在用的时候 `tr()`。
 *
 * ⚠️ 本文件是引导页文案的**唯一**权威副本。`src/core/components/cardDent.ts` 里另有一份
 * `ONBOARDING_PAGES`（5 页、第 4 页描述与第 5 页均为端口自造），那份不在本次修复范围内，
 * 已在报告中登记为跨文件偏差。
 */

/** `OnboardingScreen.kt` L45-55 `OnboardingPage`。 */
export interface OnboardingPageDef {
  /** `rawTitle` —— 未过 `tr()`，Kotlin L52 `val title get() = tr(rawTitle)`。 */
  readonly rawTitle: string;
  /** `rawDescription` —— 未过 `tr()`，Kotlin L53。 */
  readonly rawDescription: string;
  /**
   * `imageRes: Int`（`MascotSpriteSheet.*Drawable`）。Web 侧存 drawable 名，
   * 由 UI 层映射成 `public/mascot/*.webp`（`mascotAssetUrl`）。
   */
  readonly imageRes: string;
  /** `rawLabel` —— 未过 `tr()`，Kotlin L54（`WenkuSectionHeader` 的中文标题）。 */
  readonly rawLabel: string;
  /** `code` —— `WenkuSectionHeader` 的拉丁副标题，不翻译。 */
  readonly code: string;
}

/**
 * `OnboardingScreen.kt` L61 / L68 / L75 / L82 传入的 `MascotSpriteSheet` 常量：
 * `idleDrawable` / `moveDrawable` / `readingDrawable` / `happyDrawable`
 * （`MascotSpriteSheet.kt` L17-22：`moveDrawable = mascot_run`、`happyDrawable = mascot_celebrate`）。
 */
export const ONBOARDING_MASCOT_IDLE = 'mascot_idle';
export const ONBOARDING_MASCOT_MOVE = 'mascot_run';
export const ONBOARDING_MASCOT_READING = 'mascot_reading';
export const ONBOARDING_MASCOT_HAPPY = 'mascot_celebrate';

/**
 * `OnboardingScreen.kt` L57-86 —— **4 页**，逐字照抄（顺序即 Kotlin 顺序）。
 *
 * 页数由 Kotlin 原文决定；`tests/unit/onboardingKotlinParity.test.ts` 直接从
 * `OnboardingScreen.kt` 重新解析这张表并逐字段比对，所以任何文案/顺序漂移都会失败。
 * 冻结：Android 的顶层 `val` listOf 同样不可变。
 */
export const ONBOARDING_PAGES: readonly OnboardingPageDef[] = Object.freeze([
  Object.freeze({
    rawTitle: '欢迎来到 Ciallo Reader',
    rawDescription: '把喜欢的小说和漫画收进书架，按自己的节奏阅读。',
    imageRes: ONBOARDING_MASCOT_IDLE,
    rawLabel: '阅读空间',
    code: 'WELCOME',
  }),
  Object.freeze({
    rawTitle: '书库与自定义书源',
    rawDescription: '通过书库搜索在线作品，也可以导入自定义书源，或将本地文件加入书架。',
    imageRes: ONBOARDING_MASCOT_MOVE,
    rawLabel: '找书与导入',
    code: 'LIBRARY',
  }),
  Object.freeze({
    rawTitle: '按你的方式阅读',
    rawDescription: '选择仿真翻页或连续滚动，调整配色、夜间模式和护眼设置。',
    imageRes: ONBOARDING_MASCOT_READING,
    rawLabel: '阅读外观',
    code: 'READING',
  }),
  Object.freeze({
    rawTitle: '和 Roxy 一起阅读',
    rawDescription: '添加书签或整理书架时，Roxy 会用不同的动作回应你。',
    imageRes: ONBOARDING_MASCOT_HAPPY,
    rawLabel: '书架伙伴',
    code: 'ROXY',
  }),
]);

/** `OnboardingScreen.kt` L228 / L235 `"0${index + 1}"` —— 序号文案（含前导零）。 */
export function onboardingIndexLabel(index: number): string {
  return `0${String(index + 1)}`;
}

/**
 * `OnboardingScreen.kt` L153-163 步骤点几何：
 *   `animateFloatAsState(if (index == page) 22f else 7f)` → width；`size(w, 5.dp)`；
 *   `Row(horizontalArrangement = spacedBy(5.dp))`。
 * 单位是 dp == CSS px（默认字体缩放），所以这些常量直接写进 inline style。
 */
export const ONBOARDING_DOT_ACTIVE_WIDTH = 22;
export const ONBOARDING_DOT_INACTIVE_WIDTH = 7;
export const ONBOARDING_DOT_HEIGHT = 5;
export const ONBOARDING_DOT_GAP = 5;

/** `OnboardingScreen.kt` L165 `val last = page == onboardingPages.lastIndex`。 */
export function isLastOnboardingPage(index: number): boolean {
  return index >= ONBOARDING_PAGES.length - 1;
}

/** `OnboardingStory(page, index)` 的帧序列 + 夹紧到 `[0, pages-1]` 的索引。 */
export interface OnboardingStory {
  readonly pages: readonly OnboardingPageDef[];
  readonly index: number;
}

export function onboardingStory(index = 0): OnboardingStory {
  // Kotlin 的 `index: Int` 不可能是 NaN/Infinity；JS 侧必须显式挡住，
  // 否则 `Math.max(NaN, 0)` 仍是 NaN，页面索引会整块失效。
  const safe = Number.isFinite(index) ? Math.trunc(index) : 0;
  const clamped = Math.min(Math.max(safe, 0), ONBOARDING_PAGES.length - 1);
  return { pages: ONBOARDING_PAGES, index: clamped };
}

/** 取第 `index` 页（越界夹紧，绝不返回 undefined —— Kotlin 用 `onboardingPages[index]`）。 */
export function onboardingPageAt(index: number): OnboardingPageDef {
  return ONBOARDING_PAGES[onboardingStory(index).index] as OnboardingPageDef;
}
