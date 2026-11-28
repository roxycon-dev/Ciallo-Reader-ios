/**
 * ShelfRegionHeading.tsx — `ui/HomeScreen.kt:2320-2343` 的 React 版。
 *
 * Kotlin 原文（1.6.9 / a9c3baa454）：
 *
 * ```kotlin
 * @Composable
 * private fun ShelfRegionHeading(
 *     index: String, code: String, title: String, count: String,
 *     actions: @Composable () -> Unit,
 * ) {
 *     GlassCard(
 *         Modifier.fillMaxWidth(),
 *         shape = RoundedCornerShape(14.dp),
 *         tint = MaterialTheme.colorScheme.surface.copy(alpha = .88f),
 *         contentPadding = PaddingValues(start = 12.dp, top = 4.dp, end = 8.dp, bottom = 4.dp),
 *     ) {
 *         WenkuSectionHeader(index, code, title, trailing = {
 *             Text(count, style = MaterialTheme.typography.labelMedium,
 *                  color = MaterialTheme.colorScheme.onSurfaceVariant)
 *             actions()
 *         })
 *     }
 * }
 * ```
 *
 * Kotlin → TS 映射
 * ────────────────
 *   `GlassCard(shape = RoundedCornerShape(14.dp))`            → `<GlassCard radius={14}>`
 *   `contentPadding = PaddingValues(12, 4, 8, 4)`             → `style.padding = '4px 8px 4px 12px'`
 *                                                               （CSS 简写顺序 top/right/bottom/left）
 *   `tint = surface.copy(alpha = .88f)`                       → **无对应 prop**，见 E117
 *                                                               （`GlassCard` 的 tint 由 CardTweaks 派生）
 *   `Modifier.fillMaxWidth()`                                 → `.shelf-region-heading { width: 100% }`
 *   `WenkuSectionHeader(index, code, title, trailing)`         → `@ui/components/wenku/WenkuSectionHeader`
 *                                                               （Kotlin 参数名 `code` ↔ TS `latin`）
 *   `Text(count, labelMedium, onSurfaceVariant)`               → `.shelf-region-heading__count`
 *                                                               `Type.kt:125-131` = 13sp / Medium / 18sp / 0
 *   `actions()`                                                → `props.actions`
 *
 * 顺序不可调换：`Text(count)` 在 `actions()` **之前**（渲染顺序即视觉顺序，先计数后操作）。
 *
 * 两个生产调用点（都是 `HomeScreen.kt` 里的 `ShelfRegionHeading(...)`）：
 *   · `:1180` 书架板块 —— `"01" / "PERSONAL COLLECTION" / 我的书架 / str.books(sortedBooks.size)`
 *     actions = `ShelfViewControl`（3D ↔ 列表切换）
 *   · `:1735` 收藏板块 —— `"02" / "FAVOURITE COLLECTION" / 我喜欢的 /
 *     if (favoritesLocked) str.t("已锁定") else str.books(favSorted.size)`
 *     actions = 未锁定时才有的 `ShelfViewControl`
 */

import type { CSSProperties, ReactNode } from 'react';

import { GlassCard } from '../GlassCard';
import { WenkuSectionHeader } from '../wenku/WenkuSectionHeader';
import '../../../styles/shelf.css';

export interface ShelfRegionHeadingProps {
  /** Kotlin `index: String` —— 板块序号（`"01"` / `"02"`）。 */
  readonly index: string;
  /** Kotlin `code: String` —— 拉丁副标题（`PERSONAL COLLECTION`）。 */
  readonly code: string;
  /** Kotlin `title: String` —— 调用点已 `tr()` 过，组件内部不再包一层。 */
  readonly title: string;
  /** Kotlin `count: String` —— 已格式化好的计数（`str.books(n)` 或「已锁定」）。 */
  readonly count: string;
  /** Kotlin `actions: @Composable () -> Unit` —— 塞进 trailing 槽、排在 count 之后。 */
  readonly actions?: ReactNode;
  readonly className?: string;
  readonly style?: CSSProperties;
}

/**
 * 「玻璃卡 + 编号/拉丁副标题 + 标题 + 计数 + 操作」的书架板块头。
 * Kotlin 生产调用点见 `HomeScreen.kt:1180`（书架）与 `:1735`（收藏）。
 */
export function ShelfRegionHeading(props: ShelfRegionHeadingProps) {
  const classNames = ['shelf-region-heading'];
  if (props.className !== undefined && props.className !== '') classNames.push(props.className);

  return (
    <GlassCard
      radius={14}
      className={classNames.join(' ')}
      style={{ padding: '4px 8px 4px 12px', ...props.style }}
    >
      <WenkuSectionHeader
        index={props.index}
        latin={props.code}
        title={props.title}
        className="shelf-region-heading__header"
        trailing={
          <>
            <span className="shelf-region-heading__count">{props.count}</span>
            {props.actions}
          </>
        }
      />
    </GlassCard>
  );
}

export default ShelfRegionHeading;
