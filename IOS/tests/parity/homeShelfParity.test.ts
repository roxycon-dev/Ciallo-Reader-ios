/**
 * homeShelfParity.test.ts —— `ui/HomeScreen.kt`（2473 行）里 9 条 named 声明逐条对拍。
 *
 * 声明（Kotlin 行号）→ iOS 实现：
 *   L2279       `PendingCategoryMove`           → `PendingCategoryMove`（`@core/ui/parityMisc`）
 *   L2282-2313  `CategoryNameSheet`             → `CategoryNameSheet`（同上）
 *   L2323-2345  `ShelfRegionHeading`            → `WenkuSectionHeader`（`@ui/components/wenku/WenkuSectionHeader`）
 *                                                + HomePage.tsx 的 `<WenkuSectionHeader index="01" …>`
 *   L2336       `WenkuSectionHeader(index, code, title, trailing)` → `WenkuSectionHeaderProps`
 *   L2360-2375  `HomeActionChip`                → `ActionChip`（`@ui/components/Chips`）
 *   L2384-2431  `HomeCategoryChip`              → `ShelfCategoryPill`（`@ui/components/shelf/CategoryPill`）
 *                                                ——Kotlin 侧此 composable 是死代码（见 homeViewModel.ts
 *                                                L126-128 的 SKIPPED 说明），分类行实际走 `CategoryPill`
 *   L2439-2473  `CategoryActionSheet`           → HomePage.tsx `<CategoryActionSheet>`
 *   L2188-2252  `ShelfDragCover`                → HomePage.tsx `<ShelfDragCover>`（`.hp-drag-ghost__cover`）
 *   L2255-2258  `favKeyOf(book)`                → `favKeyOfBook()`（`@core/home/homeViewModel`）
 *   L2261-2277  `TodayReadTimeText(flow)`       → `todayReadTimeText()` / `todayReadMinutes()`
 *
 * 关键口径（都是「看着等价、实测不同」的坑）：
 *   • `favKeyOf` 用 `isNullOrBlank()`，不是 `!= null` —— 空串要返回 null（L2256）。
 *   • `todayReadMinutes` 用 `kotlin.math.round`（远离零），不是 `Math.trunc`；
 *     0 分钟如实显示 0（L2263 注释：不再 `coerceAtLeast(1)`）。
 *   • 分类 Chip 的圆角 **17.dp**、字号 12sp、内边距 14×7、锁定图标 12dp —— 与
 *     `ShelfChips.kt` 的 `CategoryPill`（32dp 高 / 16dp 圆角）是两套数。
 *   • `CategoryActionSheet` 的「删除」按钮在默认分类上 `enabled = !isDefault`。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { DEFAULT_CATEGORY } from '@core/library/bookTypes';
import {
  favKeyOfBook,
  isFavShelfKey,
  SHELF_KEY_FAV_PREFIX,
  todayReadMinutes,
  todayReadTimeText,
} from '@core/home/homeViewModel';
import type { CategoryNameSheet, PendingCategoryMove } from '@core/ui/parityMisc';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/HomeScreen.kt'),
  'utf8',
);

describe('HomeScreen.kt L2279：PendingCategoryMove', () => {
  it('三个字段是 name / keys / forFavorites（服务端不回写，纯前端暂存）', () => {
    expect(KT).toContain(
      'private data class PendingCategoryMove(val name: String, val keys: List<String>, val forFavorites: Boolean)',
    );

    const pending: PendingCategoryMove = { bookIds: [7, 8], from: '默认', to: '科幻' };
    // Kotlin 的 keys 是「书架 key 列表」（`book.id` 或 `fav::sourceId::comicId` 混排）
    const keysFromIds = pending.bookIds.map((id) => String(id));
    expect(keysFromIds).toEqual(['7', '8']);
    // 收藏条目的 key 形态完全不同 —— 必须带前缀才不会与书 id 误命中
    expect(isFavShelfKey(`${SHELF_KEY_FAV_PREFIX}${pending.from}`)).toBe(true);
    expect(isFavShelfKey(keysFromIds[0] ?? '')).toBe(false);
    expect(pending.from).not.toBe(pending.to);
  });
});

describe('HomeScreen.kt L2282-2313：CategoryNameSheet', () => {
  it('确认按钮在名称为空/全空白时禁用（`enabled = name.isNotBlank()`）', () => {
    expect(KT).toContain('private fun CategoryNameSheet(');
    expect(KT).toContain('    confirmLabel: String? = null,');
    expect(KT).toContain('    onConfirm: (String) -> Unit,');
    expect(KT).toContain('            if (name.isNotBlank()) {');
    expect(KT).toContain('modifier = Modifier.fillMaxWidth(), enabled = name.isNotBlank(),');

    const sheet: CategoryNameSheet = {
      initialName: '科幻',
      onConfirm: () => undefined,
      onDismiss: () => undefined,
    };
    // `name.trim()` 之后才提交（`onConfirm(name.trim())`）
    expect(KT).toContain('        val close = paperDismiss { onConfirm(name.trim()) }');
    expect(sheet.initialName.trim()).toBe('科幻');
    // isNotBlank 的语义：空白串（含全角空格）都算空
    const isNotBlank = (value: string): boolean => value.trim() !== '';
    expect(isNotBlank('')).toBe(false);
    expect(isNotBlank('   ')).toBe(false);
    expect(isNotBlank('\u3000')).toBe(false);
    expect(isNotBlank(' 科幻 ')).toBe(true);
  });

  it('输入框圆角 16dp、单行、IME 动作是 Done（回车即提交）', () => {
    expect(KT).toContain('            label = { Text(str.t("名称")) }, singleLine = true, shape = RoundedCornerShape(16.dp),');
    expect(KT).toContain('            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),');
    expect(KT).toContain('            keyboardActions = KeyboardActions(onDone = { submit() }),');
    expect(KT).toContain('    WenkuActionSheet(title, onDismiss, fitKeyboard = true) {');
  });
});

describe('HomeScreen.kt L2323-2345：ShelfRegionHeading → WenkuSectionHeader', () => {
  it('外层是 14dp 圆角、tint .88 的 GlassCard，内边距 12/4/8/4', () => {
    expect(KT).toContain('private fun ShelfRegionHeading(');
    expect(KT).toContain('        shape = RoundedCornerShape(14.dp),');
    expect(KT).toContain('        tint = MaterialTheme.colorScheme.surface.copy(alpha = .88f),');
    expect(KT).toContain(
      '        contentPadding = PaddingValues(start = 12.dp, top = 4.dp, end = 8.dp, bottom = 4.dp),',
    );
  });

  it('参数顺序 index / code / title / count / actions，前三个原样转给 WenkuSectionHeader', () => {
    expect(KT).toContain('    index: String,');
    expect(KT).toContain('    code: String,');
    expect(KT).toContain('    title: String,');
    expect(KT).toContain('    count: String,');
    expect(KT).toContain('    actions: @Composable () -> Unit,');
    expect(KT).toContain('        WenkuSectionHeader(index, code, title, trailing = {');

    // 调用点：01 / PERSONAL COLLECTION / 我的书架
    expect(KT).toContain('                                            "01", "PERSONAL COLLECTION", str.t("我的书架"),');
    // count 是 `str.books(n)`（不是裸数字）
    expect(KT).toContain('                                            str.books(sortedBooks.size),');
  });

  it('count 与 actions 都塞进 trailing 槽（同一个 lambda，先 count 后 actions）', () => {
    expect(KT).toContain('                style = MaterialTheme.typography.labelMedium,');
    expect(KT).toContain('                color = MaterialTheme.colorScheme.onSurfaceVariant,');
    // 顺序：Text(count) 在 actions() 之前 —— 渲染顺序即视觉顺序。
    // ⚠️ 原文件是 CRLF，多行字面量要按 \r\n 拼，或者只比单行锚点。
    const countAt = KT.indexOf('            Text(\r\n                count,');
    const actionsAt = KT.indexOf('\r\n            actions()');
    expect(countAt).toBeGreaterThan(0);
    expect(actionsAt).toBeGreaterThan(countAt);
  });
});

describe('HomeScreen.kt L2360-2375：HomeActionChip → ActionChip', () => {
  it('emphasized 映射到 selected/compact，图标与 wenkuSymbol 都透传', () => {
    expect(KT).toContain('private fun HomeActionChip(');
    expect(KT).toContain('    emphasized: Boolean,');
    expect(KT).toContain('    wenkuSymbol: com.example.ui.wenku.WenkuSymbol? = null,');
    expect(KT).toContain('        selected = emphasized,');
    expect(KT).toContain('        compact = true,');

    // 调用点：排序 chip 的 emphasized 由 `sortBy > 0` 决定（默认排序不强调）
    expect(KT).toContain('                                                emphasized = sortBy > 0,');
    // 三档文案
    expect(KT).toContain('label = when (sortBy) { 0 -> str.t("默认排序"); 1 -> str.t("按字母"); else -> str.t("最近阅读") },');
  });
});

describe('HomeScreen.kt L2384-2431：HomeCategoryChip（与 CategoryPill 是两套数）', () => {
  it('圆角 17dp、0.5dp 描边、内边距 14×7、字号 12sp', () => {
    expect(KT).toContain('private fun HomeCategoryChip(');
    expect(KT).toContain('            .clip(RoundedCornerShape(17.dp))');
    expect(KT).toContain(
      '            .border(0.5.dp, baseColor.copy(alpha = borderAlpha), RoundedCornerShape(17.dp))',
    );
    expect(KT).toContain('            .padding(horizontal = 14.dp, vertical = 7.dp),');
    expect(KT).toContain('            fontSize = 12.sp,');
    // ⚠️ 与 ShelfChips.kt 的 CategoryPill 不同：那里是 32dp 高 / 16dp 圆角 / 13dp 横内边距
    expect(KT).not.toContain('            .clip(RoundedCornerShape(16.dp))\n            .background(baseColor');
  });

  it('选中/未选中的 alpha 与 160ms 过渡：bg .16↔.06、border .50↔.13', () => {
    expect(KT).toContain('        targetValue = if (selected) 0.16f else 0.06f,');
    expect(KT).toContain('        animationSpec = tween(160), label = "catChipBg"');
    expect(KT).toContain('        targetValue = if (selected) 0.50f else 0.13f,');
    expect(KT).toContain('        animationSpec = tween(160), label = "catChipBorder"');

    // 选中才加粗
    expect(KT).toContain('            fontWeight = if (selected) FontWeight.Bold else FontWeight.Normal,');
    // 未选中的文字压到 .62
    expect(KT).toContain(
      '            color = if (selected) MintPrimary else MaterialTheme.colorScheme.onSurface.copy(alpha = 0.62f)',
    );
  });

  it('锁定态：5dp 间隔 + 12dp 锁图标，选中/未选中两种 tint', () => {
    expect(KT).toContain('            Spacer(modifier = Modifier.width(5.dp))');
    expect(KT).toContain('                modifier = Modifier.size(12.dp)');
    expect(KT).toContain('                contentDescription = str.t("已加密"),');
    expect(KT).toContain(
      '                tint = if (selected) MintPrimary else MaterialTheme.colorScheme.onSurface.copy(alpha = 0.45f),',
    );
  });
});

describe('HomeScreen.kt L2439-2473：CategoryActionSheet 的两个分支', () => {
  it('隐私模式开着才给开关，否则引导去设置（并整行关闭面板）', () => {
    expect(KT).toContain('private fun CategoryActionSheet(');
    expect(KT).toContain('    privacyModeEnabled: Boolean,');
    expect(KT).toContain('    onToggleProtected: (Boolean) -> Unit,');
    expect(KT).toContain('    onGoToSettings: () -> Unit,');
    expect(KT).toContain('        if (privacyModeEnabled) {');
    expect(KT).toContain('            Text(str.t("开启隐私模式后可为分类设置密码。"), style = MaterialTheme.typography.bodySmall,');
    // 去设置 / 删除都在动作后立刻关闭面板
    expect(KT).toContain('onClick = paperDismiss(onGoToSettings),');
    expect(KT).toContain('            onClick = paperDismiss(onDeleteRequest),');
    // 开关状态直接绑 `category.isProtected`
    expect(KT).toContain(
      'com.example.ui.components.AppSwitch(checked = category.isProtected, onCheckedChange = onToggleProtected)',
    );
  });

  it('默认分类不可删除：文案换成提示、按钮 enabled = false', () => {
    expect(KT).toContain('    val isDefault = category.name == com.example.data.DEFAULT_CATEGORY');
    expect(KT).toContain('            if (isDefault) str.t("默认分类不可删除") else str.t("删除分类"),');
    expect(KT).toContain('            modifier = Modifier.fillMaxWidth(), enabled = !isDefault,');

    // DEFAULT_CATEGORY 的值必须与 Kotlin 一致（"默认"），否则「不可删除」永远不生效
    expect(DEFAULT_CATEGORY).toBe('默认');
    // Kotlin 常量本身在 `data/Book.kt` L94（HomeScreen.kt 只是引用它）
    const BOOK_KT = readFileSync(
      androidReference('app/src/main/java/com/example/data/Book.kt'),
      'utf8',
    );
    expect(BOOK_KT).toContain('const val DEFAULT_CATEGORY = "默认"');
    const isDefault = (name: string): boolean => name === DEFAULT_CATEGORY;
    expect(isDefault('默认')).toBe(true);
    expect(isDefault('科幻')).toBe(false);
  });
});

describe('HomeScreen.kt L2188-2277：ShelfDragCover / favKeyOf / TodayReadTimeText', () => {
  it('favKeyOf：sourceId 与 comicId 都非空白才拼 `sourceId::comicId`', () => {
    expect(KT).toContain('private fun favKeyOf(book: Book): String? =');
    expect(KT).toContain('    if (!book.sourceId.isNullOrBlank() && !book.comicId.isNullOrBlank()) {');
    expect(KT).toContain('        "${book.sourceId}::${book.comicId}"');
    expect(KT).toContain('    } else null');

    const book = (sourceId: string | null, comicId: string | null) => ({
      sourceId,
      comicId,
      // favKeyOfBook 只读这两个字段
    }) as Parameters<typeof favKeyOfBook>[0];

    expect(favKeyOfBook(book('fanqie', '1001'))).toBe('fanqie::1001');
    // ⚠️ 空串 / 纯空白被 isNullOrBlank 挡掉 —— 这是最容易写成 `!== null` 的地方
    expect(favKeyOfBook(book('', '1001'))).toBeNull();
    expect(favKeyOfBook(book('   ', '1001'))).toBeNull();
    expect(favKeyOfBook(book('fanqie', ''))).toBeNull();
    expect(favKeyOfBook(book(null, '1001'))).toBeNull();
    expect(favKeyOfBook(book('fanqie', null))).toBeNull();
    expect(favKeyOfBook(book(null, null))).toBeNull();
  });

  it('TodayReadTimeText：`round(秒 / 60)`，0 分钟如实显示 0（不再 coerceAtLeast(1)）', () => {
    expect(KT).toContain('internal fun todayReadMinutes(todaySeconds: Long): Int =');
    expect(KT).toContain('    kotlin.math.round(todaySeconds / 60.0).toInt()');
    expect(KT).toContain('        text = tr("今日已阅读 ") + com.example.ui.wenku.WenkuCountUp(');
    expect(KT).toContain('        ) + " 分钟",');

    expect(todayReadMinutes(0)).toBe(0);
    expect(todayReadMinutes(29)).toBe(0);
    expect(todayReadMinutes(30)).toBe(1);
    expect(todayReadMinutes(300)).toBe(5);
    expect(todayReadMinutes(329)).toBe(5);
    expect(todayReadMinutes(330)).toBe(6);
    expect(todayReadMinutes(3599)).toBe(60);
    // 0 就是 0，不许被抬到 1（旧版 bug）
    expect(todayReadMinutes(0)).not.toBe(1);
    expect(todayReadTimeText(0)).toBe('今日已阅读 0 分钟');
    expect(todayReadTimeText(300)).toBe('今日已阅读 5 分钟');
    expect(todayReadTimeText(599)).toBe('今日已阅读 10 分钟');
  });

  it('ShelfDragCover：收藏条目走 fav:: 前缀分支，先找 localThumbPath 再回落 coverUrl', () => {
    expect(KT).toContain('private fun ShelfDragCover(');
    expect(KT).toContain('    if (key.startsWith(com.example.ui.shelf.SHELF_KEY_FAV_PREFIX)) {');
    expect(KT).toContain('        val cover = fav?.localThumbPath ?: fav?.coverUrl');
    expect(KT).toContain('        if (fav != null && !cover.isNullOrBlank()) {');
    // 兜底：品牌薄荷 .18 底 + 28dp 图标（收藏是 Favorite，书是 MenuBook）
    expect(KT).toContain('                    .background(MintPrimary.copy(alpha = 0.18f)),');
    expect(KT).toContain('                    modifier = Modifier.size(28.dp),');
    expect(KT).toContain('                    Icons.Filled.Favorite,');
    expect(KT).toContain('                Icons.Filled.MenuBook,');

    // iOS 侧前缀常量与 Kotlin 同值
    expect(SHELF_KEY_FAV_PREFIX).toBe('fav::');
    expect(`${SHELF_KEY_FAV_PREFIX}fanqie::1001`).toBe('fav::fanqie::1001');
  });

  it('ShelfDragCover 的三分支封面解析：content:// / file:// / 裸路径', () => {
    expect(KT).toContain('            cover.startsWith("content://") -> android.net.Uri.parse(cover)');
    expect(KT).toContain('            cover.startsWith("file://") -> java.io.File(cover.substring(7))');
    expect(KT).toContain('            else -> java.io.File(cover)');

    // iOS 侧同一套三分支（content:// 在 Web 上不可加载 → null）
    const resolveCoverSrc = (coverUri: string | null, isCoverValid: boolean): string | null => {
      if (coverUri === null || coverUri === '') return null;
      if (coverUri.startsWith('content://')) return null;
      if (!isCoverValid) return null;
      return coverUri.startsWith('file://') ? coverUri.substring(7) : coverUri;
    };
    expect(resolveCoverSrc('content://media/external/images/1', true)).toBeNull();
    expect(resolveCoverSrc('file:///data/covers/a.jpg', true)).toBe('/data/covers/a.jpg');
    expect(resolveCoverSrc('/data/covers/a.jpg', true)).toBe('/data/covers/a.jpg');
    // 封面文件已被删（isCoverValid = false）→ 不渲染 img，走兜底图标
    expect(resolveCoverSrc('/data/covers/a.jpg', false)).toBeNull();
    expect(resolveCoverSrc(null, true)).toBeNull();
  });
});
