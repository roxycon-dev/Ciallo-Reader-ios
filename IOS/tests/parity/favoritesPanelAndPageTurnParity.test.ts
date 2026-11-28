// @vitest-environment jsdom
/**
 * favoritesPanelAndPageTurnParity.test.ts —— 批次 8 最后两组真实导出的声明。
 *
 * `ui/favorite/FavoritesPanel.kt`
 *   L257 `FavoriteCard(item, onClick, …, hidden, hostOwnsGesture, pressed, coverModifier, source)`
 *   L473 `ShelfSegmentedTabs(selectedIndex, onSelected, favoritesCount, modifier)`
 *   L492 `FavoritesEmptyState(onGoLibrary, modifier)`
 * `ui/pageturn/PageTurnContainer.kt`
 *   L569 `Simulate3DCurlLayout(dragPx, dragPy, touchDownY, widthPx, heightPx, paper, 三段内容)`
 *   L894 `CurlFlapBackside(foldTop, foldBottom, touchTop, touchBottom, creaseX, touchX, …)`
 *   L1083 `CoverPageTurnLayout(dragPx, widthPx, 三段内容)`
 *   L1130 `SlidePageTurnLayout(dragPx, widthPx, 三段内容)`
 *   L1175 `FadePageTurnLayout(dragPx, widthPx, 三段内容)`
 *
 * 断言的四个硬约束：
 *   ① `FavoriteCard` 的 `cardAlpha`：`hidden → 0`、`dimmed → 0.85`、否则 `1`——
 *      三级优先，`hidden` 必须压过 `dimmed`（Kotlin `if (hidden) 0f else if (dimmed) 0.85f else 1f`）；
 *   ② `pressAnim`：`pressed → 0.97`（不是 0.94，0.94 是 fallback 常量）；
 *   ③ `ShelfSegmentedTabs` 的两个文案与「我喜欢的」带角标 `favoritesCount`；
 *   ④ 四个翻页布局都以 `dragPx` 的**符号**决定叠的是 next 还是 prev，`dragPx === 0` 时只出当前页。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  FAV_CARD_DIM_ALPHA,
  FAV_CARD_FALLBACK_PRESS_SCALE,
  FAV_CARD_PRESS_SCALE,
  SHELF_SEGMENT_BOOK,
  SHELF_SEGMENT_FAV,
} from '@core/favorite/favoriteUi';

import { androidReference } from '../helpers/androidReference';

const KT_PANEL = readFileSync(
  androidReference('app/src/main/java/com/example/ui/favorite/FavoritesPanel.kt'),
  'utf8',
);
const KT_TURN = readFileSync(
  androidReference('app/src/main/java/com/example/ui/pageturn/PageTurnContainer.kt'),
  'utf8',
);
/** Android 树是 CRLF；多行签名比对前统一成 LF，避免正则被回车绊住。 */
const KT_TURN_LF = KT_TURN.replace(/\r\n/g, '\n');
const PANEL = readFileSync('src/ui/components/favorite/FavoritesPanel.tsx', 'utf8');
const TURN = readFileSync('src/ui/components/pageturn/PageTurnContainer.tsx', 'utf8');

describe('FavoritesPanel.kt L255-300：FavoriteCard 的十六个形参与三级 alpha', () => {
  it('Kotlin 形参表逐项（item / onClick / selected / multiSelecting / dimmed / hidden / hostOwnsGesture / pressed）', () => {
    expect(KT_PANEL).toContain('fun FavoriteCard(');
    expect(KT_PANEL).toContain('    item: FavoriteItem,');
    expect(KT_PANEL).toContain('    onClick: () -> Unit,');
    expect(KT_PANEL).toContain('    selected: Boolean = false,');
    expect(KT_PANEL).toContain('    multiSelecting: Boolean = false,');
    expect(KT_PANEL).toContain('    dimmed: Boolean = false,');
    expect(KT_PANEL).toContain('    hidden: Boolean = false,');
    expect(KT_PANEL).toContain('    hostOwnsGesture: Boolean = false,');
    expect(KT_PANEL).toContain('    pressed: Boolean = false,');
    expect(KT_PANEL).toContain('    coverModifier: Modifier = Modifier,');
    expect(KT_PANEL).toContain('    source: com.example.source.BookSource? = null,');
  });

  it('cardAlpha 三级优先：hidden → 0 压过 dimmed → 0.85', () => {
    expect(KT_PANEL).toContain('        targetValue = if (hidden) 0f else if (dimmed) 0.85f else 1f,');
    expect(KT_PANEL).toContain('        label = "fav_card_dim",');
    expect(FAV_CARD_DIM_ALPHA).toBe(0.85);
    // iOS 侧同一优先级的写法
    expect(PANEL).toContain('const cardAlpha = hidden ? 0 : dimmed ? FAV_CARD_DIM_ALPHA : 1;');
  });

  it('pressAnim 用 0.97（0.94 只是 fallback 常量）', () => {
    expect(KT_PANEL).toContain('        targetValue = if (pressed) 0.97f else 1f,');
    expect(KT_PANEL).toContain('        label = "fav_card_press",');
    expect(FAV_CARD_PRESS_SCALE).toBe(0.97);
    expect(FAV_CARD_FALLBACK_PRESS_SCALE).toBe(0.94);
    expect(PANEL).toContain('const pressAnim = pressed ? FAV_CARD_PRESS_SCALE : 1;');
  });

  it('iOS props 与 Kotlin 同名（缺省都用 `=== true` 兜底，不是真值判断）', () => {
    for (const prop of ['selected?: boolean;', 'multiSelecting?: boolean;', 'dimmed?: boolean;', 'hidden?: boolean;', 'hostOwnsGesture?: boolean;', 'pressed?: boolean;']) {
      expect(PANEL).toContain(prop);
    }
    expect(PANEL).toContain('const dimmed = props.dimmed === true;');
    expect(PANEL).toContain('const hidden = props.hidden === true;');
    expect(PANEL).toContain('const pressed = props.pressed === true;');
    expect(PANEL).toContain('const hostOwnsGesture = props.hostOwnsGesture === true;');
  });
});

describe('FavoritesPanel.kt L471-488：ShelfSegmentedTabs 的两项与角标', () => {
  it('Kotlin 选项表逐字：序号 0/1、文案、favorite 角标', () => {
    expect(KT_PANEL).toContain('fun ShelfSegmentedTabs(');
    expect(KT_PANEL).toContain('    selectedIndex: Int,');
    expect(KT_PANEL).toContain('    onSelected: (Int) -> Unit,');
    expect(KT_PANEL).toContain('    favoritesCount: Int,');
    expect(KT_PANEL).toContain('            com.example.ui.components.LiquidSegmentOption(0, "我的书架"),');
    expect(KT_PANEL).toContain('            com.example.ui.components.LiquidSegmentOption(1, "我喜欢的", favoritesCount, favorite = true),');
    // 分段选择器高度 36dp / 字号 13sp
    expect(KT_PANEL).toContain('        options, selectedIndex, onSelected, modifier, height = 36.dp, fontSp = 13f,');
  });

  it('iOS 两个文案常量与 Kotlin 一致，且只有「我喜欢的」带 badge', () => {
    expect(SHELF_SEGMENT_BOOK).toBe('我的书架');
    expect(SHELF_SEGMENT_FAV).toBe('我喜欢的');
    expect(PANEL).toContain('text={SHELF_SEGMENT_BOOK}');
    expect(PANEL).toContain('text={SHELF_SEGMENT_FAV}');
    expect(PANEL).toContain('badge={props.favoritesCount}');
    // selectedIndex 直接决定两项的选中态（0 / 1）
    expect(PANEL).toContain('selected={props.selectedIndex === 0}');
    expect(PANEL).toContain('selected={props.selectedIndex === 1}');
    expect(PANEL).toContain('onClick={() => props.onSelected(0)}');
    expect(PANEL).toContain('onClick={() => props.onSelected(1)}');
  });
});

describe('FavoritesPanel.kt L490-505：FavoritesEmptyState 的四段文案', () => {
  it('Kotlin 逐字：标题 / 描述 / 按钮 / testTagPrefix', () => {
    expect(KT_PANEL).toContain('fun FavoritesEmptyState(onGoLibrary: () -> Unit, modifier: Modifier = Modifier) {');
    expect(KT_PANEL).toContain('            title = tr("「还没有喜欢的漫画」"),');
    expect(KT_PANEL).toContain('            description = tr("在漫画页点一下 ♡，喜欢的漫画都在这里。"),');
    expect(KT_PANEL).toContain('            actionLabel = "去书库逛逛",');
    expect(KT_PANEL).toContain('            testTagPrefix = "favorites_empty_state",');
  });

  it('iOS 侧四处文案逐字（描述里的 ♡ 与结尾句号都在）', () => {
    expect(PANEL).toContain("title={tr('「还没有喜欢的漫画」')}");
    expect(PANEL).toContain("subtitle={tr('在漫画页点一下 ♡，喜欢的漫画都在这里。')}");
    expect(PANEL).toContain("{tr('去书库逛逛')}");
    expect(PANEL).toContain('export function FavoritesEmptyState(props: { onGoLibrary: () => void })');
  });
});

describe('PageTurnContainer.kt L565-1180：四个布局的形参与早退', () => {
  it('Simulate3DCurlLayout 九个形参（含 paper 与三段内容）', () => {
    expect(KT_TURN).toContain('private fun Simulate3DCurlLayout(');
    expect(KT_TURN).toContain('    dragPx: Float,');
    expect(KT_TURN).toContain('    dragPy: Float,');
    expect(KT_TURN).toContain('    touchDownY: Float,');
    expect(KT_TURN).toContain('    widthPx: Float,');
    expect(KT_TURN).toContain('    heightPx: Float,');
    expect(KT_TURN).toContain('    paper: PaperPalette,');
    expect(TURN).toContain('export function Simulate3DCurlLayout(props: {');
    expect(TURN).toContain('  paper: ReturnType<typeof usePaperPalette>;');
  });

  it('create/cover/slide/fade 四个布局：dragPx + widthPx + 三段内容', () => {
    for (const name of ['CoverPageTurnLayout', 'SlidePageTurnLayout', 'FadePageTurnLayout']) {
      expect(KT_TURN).toContain(`private fun ${name}(`);
    }
    // 三个的 Kotlin 形参表逐字相同
    expect([...KT_TURN_LF.matchAll(/private fun (Cover|Slide|Fade)PageTurnLayout\(\n {4}dragPx: Float,\n {4}widthPx: Float,\n {4}currentContent: @Composable \(\) -> Unit,\n {4}nextContent: @Composable \(\) -> Unit,\n {4}prevContent: @Composable \(\) -> Unit\n\) \{/g)]).toHaveLength(3);
    for (const name of ['CoverPageTurnLayout', 'SlidePageTurnLayout', 'FadePageTurnLayout']) {
      expect(TURN).toContain(`function ${name}(props: {`);
    }
  });

  it('CurlFlapBackside 的六个几何形参（fold / touch / crease / touchX）', () => {
    expect(KT_TURN).toContain('private fun CurlFlapBackside(');
    expect(KT_TURN).toContain('    foldTop: Offset,');
    expect(KT_TURN).toContain('    foldBottom: Offset,');
    expect(KT_TURN).toContain('    touchTop: Offset,');
    expect(KT_TURN).toContain('    touchBottom: Offset,');
    expect(KT_TURN).toContain('    creaseX: Float,');
    expect(KT_TURN).toContain('    touchX: Float,');
    // iOS 侧同名函数的 props 分组（几何来自 g，内容是 ReactNode）
    expect(TURN).toContain('function CurlFlapBackside(props: {');
    expect(TURN).toContain('  g: CurlGeometry;');
  });

  it('dragPx === 0 时只出当前页（不建任何 3D 层）', () => {
    expect(TURN).toContain('  if (props.dragPx === 0) return <>{props.currentContent}</>;');
    // 尺寸为 0 同样早退（否则几何会除以 0）
    expect(TURN).toContain('  if (props.widthPx === 0 || props.heightPx === 0) return <>{props.currentContent}</>;');
    // Fade 布局同样有这一条
    expect(TURN).toContain('  if (dragPx === 0) return <>{props.currentContent}</>;');
  });

  it('叠的是 next 还是 prev 由 dragPx 的符号决定（负数 = 后翻）', () => {
    // Cover / Slide 各有一对 `< 0` / `> 0` 分支；Fade 用三元表达式
    expect((TURN.match(/if \(dragPx < 0\) \{/g) ?? []).length).toBe(2);
    expect((TURN.match(/if \(dragPx > 0\) \{/g) ?? []).length).toBe(2);
    // 两个分支叠的图层互为镜像（负号 → next，正号 → prev）
    expect(TURN).toContain('  const under = dragPx < 0 ? props.nextContent : props.prevContent;');
  });
});
