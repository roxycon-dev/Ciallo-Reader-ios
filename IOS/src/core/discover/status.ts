/**
 * 状态归一化 —— `discover/DiscoverScreen.kt` L469-482 的 `serialLabel` /
 * `filterWorkStatus` / `workStatus`，以及 `discover/DiscoverPartition.kt:15`
 * 的 `SearchBook.discoverStatus` 扩展。
 *
 * Kotlin → TS 映射
 * ────────────────
 *   `DiscoverPartition.kt:15` `val SearchBook.discoverStatus get() = novelInfo?.status ?: comicInfo?.status`
 *                     → `discoverStatusOf(book)`
 *   L469-474 `internal fun serialLabel(status: String?): String`
 *                     → `serialLabel()`（**必须本地化**：Kotlin 每个分支都返回 `AppLocale.t(...)`）
 *   L475-478 `internal fun filterWorkStatus(works, status)`
 *                     → `filterWorkStatus()`（「全部」的比较用 `t("全部")`，不是裸中文）
 *   L479-482 `internal fun workStatus(work): String`
 *                     → `workStatusOf()`（跨变体优先级 完结 > 连载 > 停更 > 状态未知）
 *
 * 三条容易写错的地方（都按 Kotlin 原文）：
 *  1. `serialLabel` 的 `when` 分支里**中文原文要单独列出**：书源返回的是中文，
 *     而 `t("连载")` 在英文模式下是 "Ongoing" —— 只用 `t(...)` 当 key，
 *     英文模式下所有中文状态都会掉进 `else` 变成「状态未知」。
 *  2. **返回值是本地化后的文案**（Kotlin `AppLocale.t("连载")`），不是内部枚举。
 *  3. `workStatus` 的优先级是**先完结、再连载、再停更**，跨全部变体取并集；
 *     `filterWorkStatus` 只保留命中状态的那些变体（不整块丢弃 work）。
 */
import { tr } from '@core/i18n';
import type { SearchBook } from '@core/source/searchBook';

import type { DiscoverWork } from './models';

/*
 * `discoverStatusScope` 的唯一实现是 `./statusScope`（逐行对拍 `DiscoverStatusScope.kt`，
 * 由 `tests/parity/sourceAvatarAndStatusScopeParity.test.ts` 钉住）。本文件早先**复制**过
 * 一份，两份都缺 `tr()` 且随时间漂移；现在只做转发，调用方从哪个入口拿都是同一份实现。
 */
export { DiscoverStatusScope, discoverStatusScope } from './statusScope';
export type { DiscoverCatalogLike, DiscoverDimensionName } from './statusScope';

/** `DiscoverPartition.kt:15` `SearchBook.discoverStatus`。 */
export function discoverStatusOf(book: SearchBook): string | null {
  return book.novelInfo?.status ?? book.comicInfo?.status ?? null;
}

/** L469-474 `serialLabel(status)`：归一化成「连载 / 完结 / 停更 / 状态未知」（已本地化）。 */
export function serialLabel(status: string | null | undefined): string {
  const value = status?.trim().toLowerCase() ?? '';
  if (['ongoing', 'publishing', 'serial', '连载', '連載', '连载中', '連載中', '1'].includes(value)) {
    return tr('连载');
  }
  if (['completed', 'complete', 'finished', 'ended', '完结', '完結', '已完结', '已完結', '2'].includes(value)) {
    return tr('完结');
  }
  if (['hiatus', 'cancelled', '停更', '休刊', '暂停更新', '已暂停', '3', '4'].includes(value)) {
    return tr('停更');
  }
  return tr('状态未知');
}

/** `t("全部")` —— 状态筛选的「不筛选」哨兵值（Kotlin 全文都用本地化文案比较）。 */
export function allStatusesLabel(): string {
  return tr('全部');
}

/** L475-478 `filterWorkStatus(works, status)`。 */
export function filterWorkStatus(works: DiscoverWork[], status: string): DiscoverWork[] {
  if (status === allStatusesLabel()) return works;
  return works.flatMap((work) => {
    const variants = work.variants.filter((entry) => serialLabel(discoverStatusOf(entry.book)) === status);
    return variants.length > 0 ? [{ ...work, variants }] : [];
  });
}

/** L479-482 `workStatus(work)`：完结 > 连载 > 停更 > 状态未知。 */
export function workStatusOf(work: DiscoverWork): string {
  const statuses = new Set(work.variants.map((entry) => serialLabel(discoverStatusOf(entry.book))));
  return [tr('完结'), tr('连载'), tr('停更')].find((label) => statuses.has(label)) ?? tr('状态未知');
}
