/**
 * privacyGate.ts — 阅读器隐私闸门的**纯判定**（可单测，不碰 React / DOM）。
 *
 * 为什么单拎出来：
 *   闸门的判据必须与下面四处同源，任何一处「自己再算一遍」都会漂：
 *     · `PrivacyService.canAccessCategory`（`core/privacy/privacyService.ts:21`）
 *       —— 设置页 / 书架 / 统计页 / 漫画相邻卷都用它；
 *     · Android `MainViewModel.kt:365` `protectedCategoryNames =
 *       categories.filter { it.isProtected }.map { it.name }.toSet()`；
 *     · Android `HomeViewModel`/`HomeScreen.kt:334-343` `inaccessibleCategories`
 *       （= 受保护分类 − 本进程已解锁分类）；
 *     · Android `MainViewModel.unlockCategory` L1089-1094（先验 PIN，成功才加进
 *       `unlockedCategoryIds`）。
 *   本文件只负责「这条路由该不该拦」，判据本身由调用方注入
 *   （`canAccess` = `service.canAccessCategory`），因此不会出现第二份真值。
 *
 * 书解析口径必须与阅读器一致 —— `ReaderPage.tsx:3214-3217`：
 *     const book = books.find((item) => item.id === currentBookId) ?? books[0] ?? null;
 * 闸门若只按 `currentBookId` 精确匹配，`currentBookId === null`（冷启动 / 恢复 /
 * 深链不带 id）时就会拿到 `null` 而放行，而阅读器**照样渲染 `books[0]`**：
 * 第一本恰好在受保护分类里时，正文直接泄漏。`resolveReaderBook()` 就是那条式子。
 */

export interface GateBook {
  readonly id: number;
  readonly category: string;
}

export interface GateCategory {
  readonly id: number;
  readonly name: string;
  readonly isProtected: boolean;
}

export type ReaderGateDecision =
  /** 隐私状态还没读出来（`PrivacyService.getSnapshot().loaded === false`）。 */
  | { readonly kind: 'checking' }
  /** 书库还没就绪：既不能证明受保护，也不该提前放行。 */
  | { readonly kind: 'pending' }
  /** 放行（无书、分类行缺失、分类未受保护、隐私关闭、或本进程已解锁）。 */
  | { readonly kind: 'open' }
  /** 拦在 PIN 层。`categoryId` 用来在验证通过后发放一次性授权。 */
  | { readonly kind: 'locked'; readonly categoryId: number };

/**
 * `ReaderPage.tsx:3214-3217` 的书解析口径（逐字）：
 *   `books.find((item) => item.id === currentBookId) ?? books[0] ?? null`
 *
 * 已删除 / 不在书架上的 `currentBookId` 会回落到 `books[0]` —— 这正是过去闸门
 * 漏判的入口，所以两处必须用同一个函数，改一处就同时改另一处。
 */
export function resolveReaderBook(
  bookId: number | null,
  books: readonly GateBook[],
): GateBook | null {
  return books.find((item) => item.id === bookId) ?? books[0] ?? null;
}

/** 分类行按**名字**关联（`BookRow.category` 存的是名字，不是 id）。 */
export function categoryOfBook(
  book: GateBook | null,
  categories: readonly GateCategory[],
): GateCategory | null {
  if (book === null) return null;
  return categories.find((item) => item.name === book.category) ?? null;
}

/**
 * 路由闸门判定。顺序是刻意排的：
 *   1. `privacyLoaded === false` → `checking`（**绝不**先放行再说）；
 *   2. `libraryReady === false` → `pending`（同上，fail closed）；
 *   3. 书解析不出来 → `open`（阅读器自己会渲染「未找到书籍」空态，没有内容可泄）；
 *   4. 分类行缺失 → `open` —— 与 Android `protectedCategoryNames`
 *      同名语义（`isProtected` 是**分类行上的标记**，行都没了就证明不了受保护；
 *      Android 在删分类时会连带 `revokeCategoryAccess`）。
 *   5. 否则交给 `canAccess`（= `PrivacyService.canAccessCategory`）判。
 */
export function readerGateDecision(input: {
  readonly privacyLoaded: boolean;
  readonly libraryReady: boolean;
  readonly bookId: number | null;
  readonly books: readonly GateBook[];
  readonly categories: readonly GateCategory[];
  /** 注入 `(category) => service.canAccessCategory(category)`，不要在本地重算。 */
  readonly canAccess: (category: GateCategory) => boolean;
}): ReaderGateDecision {
  if (!input.privacyLoaded) return { kind: 'checking' };
  if (!input.libraryReady) return { kind: 'pending' };
  const book = resolveReaderBook(input.bookId, input.books);
  if (book === null) return { kind: 'open' };
  const category = categoryOfBook(book, input.categories);
  if (category === null) return { kind: 'open' };
  if (!category.isProtected) return { kind: 'open' };
  if (input.canAccess(category)) return { kind: 'open' };
  return { kind: 'locked', categoryId: category.id };
}
