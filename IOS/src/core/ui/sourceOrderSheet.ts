/**
 * `ui/source/SourceOrderSheet.kt`（Android 1.6.8，175 行）—— 书源排序面板的纯数据层。
 *
 * ```kotlin
 * private fun SourceSortMode.label(): String = when (this) {
 *     SourceSortMode.DEFAULT -> tr("默认排序")
 *     SourceSortMode.CUSTOM -> tr("自定义排序")
 *     SourceSortMode.SPEED -> tr("按加载速度")
 * }
 * private fun SourceSortMode.symbol(): WenkuSymbol = when (this) {
 *     SourceSortMode.DEFAULT -> WenkuSymbol.Contents
 *     SourceSortMode.CUSTOM -> WenkuSymbol.Filter
 *     SourceSortMode.SPEED -> WenkuSymbol.Speed
 * }
 *
 * internal fun SourceOrderEntry(mode: SourceSortMode, onClick: () -> Unit)   // L64-86
 * internal fun SourceOrderSheet(ordering, sources, onDismiss, onMode, onSave) // L89-175
 * ```
 *
 * 面板结构（三条硬约束）：
 *   ① 「默认排序」选中时**不展开任何附加行**（L127 `SourceSortMode.DEFAULT -> Unit`）；
 *   ② 「按加载速度」选中时给一行说明「按实际搜索的成功响应耗时排序，未测量的书源排在后面。」；
 *   ③ 「自定义排序」选中时给一个「调整顺序」按钮，点进去才是箭头列表（L131-136）。
 *
 * 箭头列表页：`LazyColumn` 的 item 是 `GlassCard(shape = RoundedCornerShape(14.dp),
 * tint = surfaceVariant@.48)`，行内 `padding(start = 10.dp)`，两个 `AppIconButton`
 * （上移 / 下移），`enabled = index > 0` / `index < visible.lastIndex`。
 *
 * 名字沿用 Kotlin 的大小写（`label` / `symbol` 是 Kotlin 里 `SourceSortMode` 的扩展函数，
 * 小写开头；`SourceOrderEntry` / `SourceOrderSheet` 是两个 composable）。
 */
import { tr } from '@core/i18n';
import type { SourceSortMode } from '@core/source/sourceOrdering';

/**
 * `SourceOrderSheet.kt:51-55` `private fun SourceSortMode.label()`。
 *
 * 注意 `DEFAULT` 的文案是「默认排序」，而 `Strings.kt` 里的「自定义排序」「按加载速度」
 * 是 1.6.8 新增的三条（见 `strings.ts` 的 1.6.8 段）。
 */
export function label(mode: SourceSortMode): string {
  switch (mode) {
    case 'DEFAULT': return tr('默认排序');
    case 'CUSTOM': return tr('自定义排序');
    case 'SPEED': return tr('按加载速度');
  }
}

/**
 * `SourceOrderSheet.kt:57-61` `private fun SourceSortMode.symbol(): WenkuSymbol`。
 *
 * `WenkuSymbol.Contents / Filter / Speed` 在 Web 侧对应 `@ui/components/wenku/WenkuIcon`
 * 的 `contents` / `filter` / `speed` 三个符号名（Kotlin 侧是 enum，Web 侧是字符串）。
 */
export function symbol(mode: SourceSortMode): 'contents' | 'filter' | 'speed' {
  switch (mode) {
    case 'DEFAULT': return 'contents';
    case 'CUSTOM': return 'filter';
    case 'SPEED': return 'speed';
  }
}

/** `SourceOrderSheet.kt:64-86` `SourceOrderEntry(mode, onClick)` 的入参。 */
export interface SourceOrderEntry {
  readonly mode: SourceSortMode;
  /** 行标题 `tr("书源排序")`（L77）。 */
  readonly title: string;
  /** 右侧当前模式的文案（`mode.label()`，L81）。 */
  readonly value: string;
  readonly onClick: () => void;
}

export function createSourceOrderEntry(mode: SourceSortMode, onClick: () => void): SourceOrderEntry {
  return { mode, title: tr('书源排序'), value: label(mode), onClick };
}

/**
 * `SourceOrderSheet.kt:121-136` 的 `AnimatedContent(ordering.mode)` 分支：
 * 选中模式下方展开哪一块内容。
 *
 * - `'none'`      —— `SourceSortMode.DEFAULT -> Unit`（L127）
 * - `'speedTip'`  —— 一行说明文案（L128-130）
 * - `'reorder'`   —— 「调整顺序」按钮（L131-134），`enabled = sources.size > 1`
 */
export type SourceOrderExtra = 'none' | 'speedTip' | 'reorder';

export function sourceOrderExtra(mode: SourceSortMode, sourceCount: number): SourceOrderExtra {
  if (mode === 'SPEED') return 'speedTip';
  if (mode === 'CUSTOM') return sourceCount > 1 ? 'reorder' : 'none';
  return 'none';
}

/** L128-130 `tr("按实际搜索的成功响应耗时排序，未测量的书源排在后面。")`。 */
export const SOURCE_ORDER_SPEED_TIP = '按实际搜索的成功响应耗时排序，未测量的书源排在后面。';

/** L141-142 `tr("用箭头移动书源，保存后立即生效。")`。 */
export const SOURCE_ORDER_REORDER_TIP = '用箭头移动书源，保存后立即生效。';

/** L138 / L131 `tr("调整顺序")`、L166 `tr("保存顺序")`、L170 `tr("取消")`。 */
export const SOURCE_ORDER_REORDER_TITLE = '调整顺序';
export const SOURCE_ORDER_SAVE_LABEL = '保存顺序';
export const SOURCE_ORDER_CANCEL_LABEL = '取消';

/**
 * `SourceOrderSheet.kt:139-140` 列表只渲染**名字还认得出来**的 id：
 *
 * ```kotlin
 * val names = sources.associate { it.id to it.name }
 * val visible = draft.filter(names::containsKey)
 * ```
 *
 * 这一步不能省：书源被删掉之后 `customIds` 里还留着它的 id，直接渲染会出现空行。
 */
export function visibleOrderIds(
  draft: readonly string[],
  sources: readonly { readonly id: string; readonly name: string }[],
): readonly string[] {
  const names = new Set(sources.map((source) => source.id));
  return draft.filter((id) => names.has(id));
}

/**
 * `SourceOrderSheet.kt:157-161` 的箭头移动：`add(index ± 1, removeAt(index))`。
 *
 * 注意 Kotlin 是**先 remove 再 add**（`MutableList.add(index, element)`），所以上移是
 * `add(index - 1, removeAt(index))`，下移是 `add(index + 1, removeAt(index))`。
 * 越界时 Kotlin 会抛 `IndexOutOfBoundsException`；调用点有 `enabled` 守卫，这里返回原样。
 */
export function moveSourceOrder(
  ids: readonly string[],
  index: number,
  direction: 'up' | 'down',
): readonly string[] {
  const target = direction === 'up' ? index - 1 : index + 1;
  if (index < 0 || index >= ids.length || target < 0 || target >= ids.length) return ids;
  const next = [...ids];
  const [moved] = next.splice(index, 1);
  if (moved === undefined) return ids;
  next.splice(target, 0, moved);
  return next;
}

/** `SourceOrderSheet.kt:89-95` `SourceOrderSheet(...)` 的入参。 */
export interface SourceOrderSheet {
  readonly ordering: { readonly mode: SourceSortMode };
  readonly sources: readonly { readonly id: string; readonly name: string }[];
  readonly onDismiss: () => void;
  readonly onMode: (mode: SourceSortMode) => void;
  readonly onSave: (ids: readonly string[]) => void;
}

/** `SourceOrderSheet.kt:101` 的面板标题 `tr("书源排序")`。 */
export const SOURCE_ORDER_SHEET_TITLE = '书源排序';

/** `SourceOrderSheet.kt:144` 箭头列表 `heightIn(max = 300.dp)` + `spacedBy(5.dp)`。 */
export const SOURCE_ORDER_LIST = {
  maxHeightDp: 300,
  spacingDp: 5,
  /** `RoundedCornerShape(14.dp)` + `surfaceVariant.copy(alpha = .48f)`。 */
  cornerDp: 14,
  tintAlpha: 0.48,
  /** `padding(start = 10.dp)`。 */
  paddingStartDp: 10,
} as const;
