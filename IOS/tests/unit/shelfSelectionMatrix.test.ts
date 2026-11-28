/**
 * 批量操作可用性矩阵 + 全选作用域 + 落点注册规则 —— `HomeScreen.kt` / `ShelfMultiSelect.kt`
 * 的逐条对拍（**读 Kotlin 原文**，不手抄数值）。
 *
 * 被测对象
 * ────────
 *   `src/ui/components/shelf/ShelfSelectionState.ts` 里的纯函数：
 *     · `shelfSelectableKeys`         ← HomeScreen.kt L817–821
 *     · `shelfAllSelected`            ← HomeScreen.kt L822–823
 *     · `shelfActionRow`              ← HomeScreen.kt L1986–2085（两套恒 4 项）
 *     · `shelfSelectionIsMixed` /
 *       `shelfOutOfScopeKeys`         ← ShelfMultiSelect.kt L67–79 `accepts`
 *     · `categoryDropTargetId`        ← HomeScreen.kt L1263 / L1279–1280
 *     · `favoriteCategoryDropTargetId`← HomeScreen.kt L1804–1813
 *     · `favShelfKeyOf`               ← FavoriteModels.kt L158 + ShelfSelectionHost.kt L158
 *
 * 为什么值得钉
 * ────────────
 * 「混选时静默启用 Kotlin 禁用的动作」是这个板块最容易回归的一类 bug，而它的形态
 * 非常安静：不报错、不闪一下，只是多出一个能点的「删除下载」。Kotlin 用**结构性**
 * 手段堵住它（`accepts` 闸门 + 单一 scope + `else emptyList()`），所以这里的每条断言
 * 都落在「结构」而不是「某个组合恰好没出问题」上。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  BOOK_ACTION_ORDER,
  FAV_ACTION_ORDER,
  ShelfSelectionScope,
  categoryDropTargetId,
  dropTargetOfCategory,
  dropTargetOfFavoriteCategory,
  favShelfKey,
  favShelfKeyOf,
  favoriteCategoryDropTargetId,
  shelfActionRow,
  shelfAllSelected,
  shelfOutOfScopeKeys,
  shelfSelectableKeys,
  shelfSelectionIsMixed,
  type ShelfActionAvailability,
} from '@ui/components/shelf/ShelfSelectionState';

import { androidReference } from '../helpers/androidReference';

/**
 * Kotlin 源文件是 CRLF；断言里写的是 `\n`，所以读进来先统一换行符 ——
 * 否则每一条 `toContain` 都会因为 `\r` 而假失败。
 */
function ktSource(relative: string): string {
  return readFileSync(androidReference(relative), 'utf8').replaceAll('\r\n', '\n');
}

const HOME = ktSource('app/src/main/java/com/example/ui/HomeScreen.kt');
const MULTI = ktSource('app/src/main/java/com/example/ui/shelf/ShelfMultiSelect.kt');
const HOST = ktSource('app/src/main/java/com/example/ui/shelf/ShelfSelectionHost.kt');

/** 取某个 `enabled = …` 断言的源码片段（用来证明整条布尔式，而不只是关键字）。 */
function has(source: string, fragment: string): boolean {
  return source.includes(fragment);
}

/* ───────────────────── ① 全选作用域 ───────────────────── */

describe('HomeScreen.kt L813–823：全选的作用域与「已全选」判据', () => {
  it('Kotlin 逐字：favScope 由 scope 决定，名单按板块二选一', () => {
    expect(HOME).toContain(
      'val favScope = shelfSelection.scope ==\n                        com.example.ui.shelf.ShelfSelectionScope.FAV',
    );
    expect(HOME).toContain('val selectableKeys = if (favScope) {');
    expect(HOME).toContain('favSorted.map { com.example.ui.shelf.favShelfKey(it.key) }');
    expect(HOME).toContain('sortedBooks.map { it.id.toString() }');
    // 「全选」按钮真的用这个名单（不是自己再算一份）
    expect(HOME).toContain('shelfSelection.selectAll(selectableKeys)');
  });

  it('shelfSelectableKeys：FAV 只给收藏 key，BOOK / 浏览态给书架 key（绝不合并）', () => {
    const bookKeys = ['1', '2'];
    const favKeys = [favShelfKeyOf('src', 'c1')];

    expect(shelfSelectableKeys(ShelfSelectionScope.FAV, bookKeys, favKeys)).toEqual(favKeys);
    expect(shelfSelectableKeys(ShelfSelectionScope.BOOK, bookKeys, favKeys)).toEqual(bookKeys);
    // 浏览态（scope == null）在 Kotlin 里 favScope = false ⇒ 书架分支
    expect(shelfSelectableKeys(null, bookKeys, favKeys)).toEqual(bookKeys);
    // 任何一支都只给**单边**的名单，绝不把两边拼起来
    expect(shelfSelectableKeys(ShelfSelectionScope.FAV, bookKeys, favKeys)).toHaveLength(
      favKeys.length,
    );
    expect(shelfSelectableKeys(ShelfSelectionScope.BOOK, bookKeys, favKeys)).toHaveLength(
      bookKeys.length,
    );
    // 每一支都只含**单边**的 key：与另一边的名单没有任何交集
    for (const scope of [null, ShelfSelectionScope.BOOK, ShelfSelectionScope.FAV]) {
      const keys = new Set(shelfSelectableKeys(scope, bookKeys, favKeys));
      const fromBoth = bookKeys.filter((k) => keys.has(k)).length;
      const fromFav = favKeys.filter((k) => keys.has(k)).length;
      expect(Math.min(fromBoth, fromFav)).toBe(0);
    }
  });

  it('Kotlin 逐字：空名单不算全选', () => {
    expect(HOME).toContain('val allSelected = selectableKeys.isNotEmpty() &&');
    expect(HOME).toContain('selectableKeys.all { it in shelfSelection.selected }');

    expect(shelfAllSelected([], new Set())).toBe(false);
    expect(shelfAllSelected([], new Set(['1']))).toBe(false);
    expect(shelfAllSelected(['1', '2'], new Set(['1']))).toBe(false);
    expect(shelfAllSelected(['1', '2'], new Set(['1', '2']))).toBe(true);
    // 多出来的 key 不影响「已全选」判据（Kotlin 用 all，不是 setEquals）
    expect(shelfAllSelected(['1'], new Set(['1', '2']))).toBe(true);
  });

  it('「全选」再点一次 = 退出多选（不是把名单清空留在多选态）', () => {
    expect(HOME).toContain('if (allSelected) {');
    expect(HOME).toContain('shelfSelection.exitSelection()');
    // iOS 侧的等价分支（HomePage.onToggleAll）
    const homePage = readFileSync('src/ui/pages/HomePage.tsx', 'utf8');
    expect(homePage).toContain('if (allSelected) {');
  });
});

/* ───────────────────── ② 操作可用性矩阵 ───────────────────── */

describe('HomeScreen.kt L1986–2085：批量操作可用性矩阵', () => {
  const bookKeys = ['1', '2', '3'];
  const favKeys = [favShelfKeyOf('s', 'a'), favShelfKeyOf('s', 'b')];

  it('Kotlin 原文：两个名单都是「按板块二选一」，且都受 selectionVisible 约束', () => {
    expect(HOME).toContain('val selectedBooks = if (selectionVisible && !favScope) {');
    expect(HOME).toContain('sortedBooks.filter { it.id.toString() in shelfSelection.selected }');
    expect(HOME).toContain('val selectedFavs = if (selectionVisible && favScope) favSorted.filter {');
    expect(HOME).toContain('com.example.ui.shelf.favShelfKey(it.key) in shelfSelection.selected');
    // 这两条 `else emptyList()` 就是「另一板块的名单强制为空」的落点。
    // 只数 `selectedBooks` / `selectedFavs` 这一对，不数同文件里别的 `else emptyList()`。
    const booksBlock = HOME.slice(
      HOME.indexOf('val selectedBooks = if (selectionVisible && !favScope) {'),
      HOME.indexOf('val selectedFavs = if (selectionVisible && favScope)'),
    );
    expect(booksBlock).toContain('} else emptyList()');
    const favBlock = HOME.slice(
      HOME.indexOf('val selectedFavs = if (selectionVisible && favScope)'),
      HOME.indexOf('// 收藏板块的 4 项**恒定存在**'),
    );
    expect(favBlock).toContain('} else emptyList()');
    // 反向保证：这两段里**没有**按 key 分桶的实现（那就是混选的实现方式）
    expect(booksBlock).not.toContain('splitShelfKeys');
    expect(favBlock).not.toContain('splitShelfKeys');
  });

  it('两行都是恒定 4 项、顺序固定（数量不随选中数跳变）', () => {
    expect(HOME).toContain('val favActions = listOf(');
    expect(HOME).toContain('actions = if (favScope) favActions else listOf(');
    expect(HOME).toContain('两边都是 4 项 ⇒ 数量恒定，切换时不会因数量变化而整体偏移。');

    expect(FAV_ACTION_ORDER).toEqual(['open', 'move', 'share', 'unfavorite']);
    expect(BOOK_ACTION_ORDER).toEqual(['move', 'share', 'deleteDownloads', 'more']);

    const fav = shelfActionRow({ scope: ShelfSelectionScope.FAV, selected: new Set(), bookKeys, favKeys });
    const book = shelfActionRow({ scope: ShelfSelectionScope.BOOK, selected: new Set(), bookKeys, favKeys });
    expect(fav.map((a) => a.id)).toEqual([...FAV_ACTION_ORDER]);
    expect(book.map((a) => a.id)).toEqual([...BOOK_ACTION_ORDER]);
    expect(fav).toHaveLength(4);
    expect(book).toHaveLength(4);
  });

  it('收藏行：打开 = 恰好 1 项 / 移动 恒真 / 分享 = 非空且未在准备 / 取消喜欢 恒真且 destructive', () => {
    expect(HOME).toContain('enabled = selectedFavs.size == 1,');
    expect(HOME).toContain('enabled = selectedFavs.isNotEmpty() && !preparingShare,');
    expect(HOME).toContain('destructive = true,');
    // 「移动」在 Kotlin 里是字面 true（不受选中数约束）
    expect(HOME).toContain('enabled = true,\n                                        onClick = { bulkCategoryTarget = 1 },');

    const pick = (n: number): Record<string, ShelfActionAvailability> => {
      const selected = new Set(favKeys.slice(0, n));
      const row = shelfActionRow({ scope: ShelfSelectionScope.FAV, selected, bookKeys, favKeys });
      return Object.fromEntries(row.map((a) => [a.id, a]));
    };

    expect(pick(0)['open']?.enabled).toBe(false);
    expect(pick(1)['open']?.enabled).toBe(true);
    expect(pick(2)['open']?.enabled).toBe(false);

    for (const n of [0, 1, 2]) {
      expect(pick(n)['move']?.enabled).toBe(true);
      expect(pick(n)['unfavorite']?.enabled).toBe(true);
      expect(pick(n)['unfavorite']?.destructive).toBe(true);
    }

    expect(pick(0)['share']?.enabled).toBe(false);
    expect(pick(1)['share']?.enabled).toBe(true);
    // 分享准备中：即使有选中也要禁用，文案换成「准备中…」
    const preparing = shelfActionRow({
      scope: ShelfSelectionScope.FAV,
      selected: new Set(favKeys),
      bookKeys,
      favKeys,
      preparingShare: true,
    });
    const share = preparing.find((a) => a.id === 'share');
    expect(share?.enabled).toBe(false);
    expect(share?.label).toBe('准备中…');
  });

  it('书架行：四项全部 = selectedBooks.isNotEmpty()，删除下载 destructive', () => {
    expect(HOME).toContain('enabled = selectedBooks.isNotEmpty(),');
    expect(HOME).toContain('enabled = selectedBooks.isNotEmpty() && !preparingShare,');

    const pick = (n: number, preparingShare = false): Record<string, ShelfActionAvailability> => {
      const selected = new Set(bookKeys.slice(0, n));
      const row = shelfActionRow({
        scope: ShelfSelectionScope.BOOK,
        selected,
        bookKeys,
        favKeys,
        preparingShare,
      });
      return Object.fromEntries(row.map((a) => [a.id, a]));
    };

    for (const id of ['move', 'share', 'deleteDownloads', 'more'] as const) {
      expect(pick(0)[id]?.enabled).toBe(false);
      expect(pick(1)[id]?.enabled).toBe(true);
    }
    expect(pick(3)['deleteDownloads']?.destructive).toBe(true);
    expect(pick(3)['move']?.destructive).toBe(false);
    expect(pick(2, true)['share']?.enabled).toBe(false);
    expect(pick(2, true)['move']?.enabled).toBe(true);
  });

  it('⚠️ 混选：另一板块的 key 绝不能让 Kotlin 禁用的动作变成可点', () => {
    /*
     * 这条是这张矩阵的核心。构造一份「scope = FAV，但名单里混进了书 key」的脏状态：
     * Kotlin 的 `selectedBooks` 在 favScope 时是 `else emptyList()` ⇒ 永远空表 ⇒
     * 「删除下载 / 更多 / 书架侧分享」永远不可达。若实现改成「按 key 前缀分桶」，
     * 这几个动作会立刻变成 enabled —— 这就是「混选静默启用动作」的真身。
     */
    const dirty = new Set<string>([favKeys[0] as string, '1', '2']);
    expect(shelfSelectionIsMixed(dirty)).toBe(true);
    expect(shelfOutOfScopeKeys(ShelfSelectionScope.FAV, dirty)).toEqual(['1', '2']);
    expect(shelfOutOfScopeKeys(ShelfSelectionScope.BOOK, new Set(bookKeys))).toEqual([]);
    expect(shelfOutOfScopeKeys(null, dirty)).toEqual([]);

    const favRow = shelfActionRow({ scope: ShelfSelectionScope.FAV, selected: dirty, bookKeys, favKeys });
    // 收藏行里不会出现书架动作
    expect(favRow.map((a) => a.id)).toEqual([...FAV_ACTION_ORDER]);
    expect(favRow.some((a) => a.id === 'deleteDownloads' || a.id === 'more')).toBe(false);
    // 而且书 key 也不会计入「打开」的 1 项判据
    expect(favRow.find((a) => a.id === 'open')?.enabled).toBe(true);

    // 反向：scope = BOOK 时混进 fav key，收藏动作一个都不出现
    const bookRow = shelfActionRow({ scope: ShelfSelectionScope.BOOK, selected: dirty, bookKeys, favKeys });
    expect(bookRow.map((a) => a.id)).toEqual([...BOOK_ACTION_ORDER]);
    expect(bookRow.some((a) => a.id === 'unfavorite' || a.id === 'open')).toBe(false);
    // fav key 不计入书架四项的可用判据
    const onlyFavs = shelfActionRow({
      scope: ShelfSelectionScope.BOOK,
      selected: new Set(favKeys),
      bookKeys,
      favKeys,
    });
    expect(onlyFavs.every((a) => a.enabled === false)).toBe(true);
  });

  it('名单干净时 shelfSelectionIsMixed 必须为 false（Kotlin 的结构性保证）', () => {
    expect(shelfSelectionIsMixed(new Set())).toBe(false);
    expect(shelfSelectionIsMixed(new Set(bookKeys))).toBe(false);
    expect(shelfSelectionIsMixed(new Set(favKeys))).toBe(false);
  });
});

/* ───────────────────── ③ 落点注册规则 ───────────────────── */

describe('HomeScreen.kt L1263 / L1279–1280：当前分类不注册为落点', () => {
  it('Kotlin 逐字：isCurrentCategory 时传裸 Modifier，dropHighlight 也随之为 false', () => {
    expect(HOME).toContain('val isCurrentCategory = cat.name == selectedCategory');
    expect(HOME).toContain(
      'modifier = if (isCurrentCategory) Modifier\n                                                    else shelfSelection.dropTargetModifier(dropId),',
    );
    expect(HOME).toContain('dropHighlight = !isCurrentCategory &&');
    expect(HOME).toContain('shelfSelection.hoverTarget == dropId,');
    // 那段复盘注释：注册了当前分类 ⇒ endDrag 以为命中了 target ⇒ 退出多选
    expect(HOME).toContain('⚠️ 当前所处的分类**不注册**为落点。');
    expect(HOME).toContain('不注册就是落在非放置区：保持选中 + 优雅回弹，正合预期。');
  });

  it('categoryDropTargetId：当前分类 → null（= 裸 Modifier），其余给 drop::cat::<name>', () => {
    expect(categoryDropTargetId('默认', '默认')).toBeNull();
    expect(categoryDropTargetId('旅行', '默认')).toBe(dropTargetOfCategory('旅行'));
    expect(dropTargetOfCategory('旅行')).toBe('drop::cat::旅行');
    // 名称里含前缀本身也不能被判成同一分类（严格相等，不是 startsWith）
    expect(categoryDropTargetId('默认2', '默认')).toBe('drop::cat::默认2');
  });

  it('Kotlin 逐字：宿主对「落到当前分类」必须回弹而不是退出多选', () => {
    expect(HOST).toContain('if (name != currentCategory) {');
    expect(HOST).toContain('// 当前分类自身 = 无效落点：也要优雅回弹，不能"啪"地消失');
    expect(HOST).toContain('state.beginReturnFlight(items)');
  });
});

describe('HomeScreen.kt L1804–1813：「我喜欢的」分类落点（不过滤当前分类）', () => {
  it('Kotlin 逐字：自建收藏分类无条件挂 dropTargetModifier；「全部」是伪分类不给落点', () => {
    expect(HOME).toContain('val favDropId = com.example.ui.shelf.dropTargetOfFavoriteCategory(name)');
    expect(HOME).toContain('modifier = shelfSelection.dropTargetModifier(favDropId),');
    expect(HOME).toContain('dropHighlight = shelfSelection.hoverTarget == favDropId,');
    expect(HOME).toContain('注意「全部」不是真分类，不能当落点，所以只给自建分类注册。');
    expect(HOME).toContain('if (!favoritesLocked && favCustomCategories.isNotEmpty()) {');
  });

  it('favoriteCategoryDropTargetId：与书架那排相反 —— 当前分类照样可当落点', () => {
    expect(favoriteCategoryDropTargetId('热血')).toBe(dropTargetOfFavoriteCategory('热血'));
    expect(favoriteCategoryDropTargetId('热血')).toBe('drop::favcat::热血');
    // 伪分类「全部」不给落点
    expect(favoriteCategoryDropTargetId('全部')).toBeNull();
    // 书架落点与收藏落点前缀互不前缀包含（不会互相误命中）
    expect(dropTargetOfCategory('热血').startsWith('drop::favcat::')).toBe(false);
    expect(dropTargetOfFavoriteCategory('热血').startsWith('drop::cat::')).toBe(false);
  });
});

/* ───────────────────── ④ key 形态与 accepts 闸门 ───────────────────── */

describe('ShelfMultiSelect.kt L64–79：key 形态与 accepts 闸门', () => {
  it('Kotlin 逐字：scopeOf / accepts 的三支', () => {
    expect(MULTI).toContain('if (isFavShelfKey(key)) ShelfSelectionScope.FAV else ShelfSelectionScope.BOOK');
    expect(MULTI).toContain('null -> true');
    expect(MULTI).toContain('ShelfSelectionScope.FAV -> isFavShelfKey(key)');
    expect(MULTI).toContain('ShelfSelectionScope.BOOK -> !isFavShelfKey(key)');
    // select() 的最后一道闸
    expect(MULTI).toContain('if (!accepts(key)) return');
    // selectAll() 按板块过滤后再并入
    expect(MULTI).toContain('val accepted = keys.filter { accepts(it) }');
    // 取消选中不加闸门
    expect(MULTI).toContain('// 取消选中不加闸门：无论如何都要能把自己已选的东西摘掉');
  });

  it('两种 key 形态：书架 = book.id 十进制，收藏 = fav::sourceId::comicId', () => {
    // ShelfSelectionHost.kt L151–159
    expect(HOST).toContain('const val SHELF_KEY_FAV_PREFIX = "fav::"');
    expect(HOST).toContain('fun favShelfKey(itemKey: String) = "$SHELF_KEY_FAV_PREFIX$itemKey"');
    expect(HOST).toContain('fun isFavShelfKey(key: String) = key.startsWith(SHELF_KEY_FAV_PREFIX)');
    // FavoriteModels.kt L158 `fun favoriteKey(sourceId, comicId) = "$sourceId::$comicId"`
    expect(favShelfKey('src::1')).toBe('fav::src::1');
    expect(favShelfKeyOf('ixdzs8', '12345')).toBe('fav::ixdzs8::12345');
  });

  it('⚠️ 撞号：书 id 与收藏 key 可能完全相同，前缀是唯一区分依据', () => {
    // 假设某本书 id = "12345"，某个收藏的 sourceId::comicId 也恰好是 "12345"
    expect(favShelfKeyOf('12345', '')).toBe('fav::12345::');
    expect(shelfSelectionIsMixed(new Set(['12345']))).toBe(false);
    expect(shelfSelectionIsMixed(new Set(['fav::12345::']))).toBe(false);
    // 两者混在一起就必须被识别为混选
    expect(shelfSelectionIsMixed(new Set(['12345', 'fav::12345::']))).toBe(true);
    // 收藏的 key 看成「前缀 + 业务主键」，所以 isFavShelfKey 只看开头
    expect(favShelfKey('12345').startsWith('fav::')).toBe(true);
    expect(has(MULTI, 'if (isFavShelfKey(key))')).toBe(true);
  });
});
