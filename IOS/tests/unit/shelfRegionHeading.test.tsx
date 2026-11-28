/**
 * `ui/HomeScreen.kt:2320-2343` 的 `ShelfRegionHeading` 对拍（Kotlin 原文 + 渲染结果）。
 *
 * 这是本轮从账本 `gap` 清零的最后一个声明：此前 iOS 两个板块头各写各的
 * （书架那段是 inline `GlassCard` + `WenkuSectionHeader`，收藏那段连玻璃卡和计数都没有），
 * 现在统一走 `@ui/components/shelf/ShelfRegionHeading`。
 *
 * 断言口径（都是「看着等价、实测不同」的坑）：
 *   • `contentPadding = PaddingValues(start = 12, top = 4, end = 8, bottom = 4)`
 *     → CSS 简写顺序是 top/right/bottom/left，写反就会左右内边距互换。
 *   • trailing 里 **count 在 actions 之前** —— 渲染顺序即视觉顺序。
 *   • count 的样式是 `labelMedium`（`Type.kt:125-131` = 13sp / Medium / 18sp / 0），
 *     不是 `labelSmall`（11sp），也不是旧的 12px。
 *   • 收藏板块的 count 在锁定态是「已锁定」整句，不是数字。
 *   • 收藏板块的 3D 切换只在「未锁定 + 收藏非空」时出现（`HomeScreen.kt:1739`）。
 */

import { readFileSync } from 'node:fs';

import { act } from 'react';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';

import { ShelfRegionHeading } from '@ui/components/shelf/ShelfRegionHeading';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(androidReference('app/src/main/java/com/example/ui/HomeScreen.kt'), 'utf8');
const COMPONENT_SRC = readFileSync('src/ui/components/shelf/ShelfRegionHeading.tsx', 'utf8');
const SHELF_CSS = readFileSync('src/styles/shelf.css', 'utf8');
const HOME_CSS = readFileSync('src/styles/home.css', 'utf8');
const HOME_PAGE_SRC = readFileSync('src/ui/pages/HomePage.tsx', 'utf8');

/* ───────────── jsdom 挂载 ───────────── */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mounted: { root: Root; host: HTMLDivElement }[] = [];

function mount(node: ReactNode): HTMLDivElement {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  act(() => {
    root.render(node);
  });
  return host;
}

afterEach(() => {
  for (const { root, host } of mounted.splice(0)) {
    act(() => root.unmount());
    host.remove();
  }
});

/* ───────────── Kotlin 原文 ───────────── */

describe('HomeScreen.kt:2320-2343：ShelfRegionHeading 的签名与玻璃卡参数', () => {
  it('五个参数顺序是 index / code / title / count / actions', () => {
    expect(KT).toContain('private fun ShelfRegionHeading(');
    expect(KT).toContain('    index: String,');
    expect(KT).toContain('    code: String,');
    expect(KT).toContain('    title: String,');
    expect(KT).toContain('    count: String,');
    expect(KT).toContain('    actions: @Composable () -> Unit,');
  });

  it('GlassCard：fillMaxWidth + 14dp 圆角 + surface@.88 + contentPadding 12/4/8/4', () => {
    expect(KT).toContain('    GlassCard(\r\n        Modifier.fillMaxWidth(),\r\n        shape = RoundedCornerShape(14.dp),');
    expect(KT).toContain('        tint = MaterialTheme.colorScheme.surface.copy(alpha = .88f),');
    expect(KT).toContain(
      '        contentPadding = PaddingValues(start = 12.dp, top = 4.dp, end = 8.dp, bottom = 4.dp),',
    );
  });

  it('count 用 labelMedium + onSurfaceVariant，且排在 actions() 之前', () => {
    expect(KT).toContain('        WenkuSectionHeader(index, code, title, trailing = {');
    expect(KT).toContain('                style = MaterialTheme.typography.labelMedium,');
    expect(KT).toContain('                color = MaterialTheme.colorScheme.onSurfaceVariant,');
    const countAt = KT.indexOf('            Text(\r\n                count,');
    const actionsAt = KT.indexOf('\r\n            actions()');
    expect(countAt).toBeGreaterThan(0);
    expect(actionsAt).toBeGreaterThan(countAt);
  });
});

describe('HomeScreen.kt:1180 / :1735：两个生产调用点', () => {
  it('书架板块：01 / PERSONAL COLLECTION / 我的书架 / str.books(sortedBooks.size)', () => {
    expect(KT).toContain(
      '                                            "01", "PERSONAL COLLECTION", str.t("我的书架"),',
    );
    expect(KT).toContain('                                            str.books(sortedBooks.size),');
    // actions 里只有 3D ↔ 列表切换（ShelfViewControl → WenkuTextButton + wenkuSymbol）
    expect(KT).toContain('                                            ShelfViewControl(use3dShelf) {');
  });

  it('收藏板块：02 / FAVOURITE COLLECTION / 我喜欢的，锁定态 count 是「已锁定」整句', () => {
    expect(KT).toContain(
      '                                        "02", "FAVOURITE COLLECTION", str.t("我喜欢的"),',
    );
    expect(KT).toContain(
      '                                        if (favoritesLocked) str.t("已锁定") else str.books(favSorted.size),',
    );
    // 3D 切换的三重前置：未锁定 + 收藏非空
    expect(KT).toContain('                                        if (!favoritesLocked && favoriteItems.isNotEmpty()) {');
  });
});

/* ───────────── iOS 实现 ───────────── */

describe('ShelfRegionHeading.tsx：实现与 Kotlin 逐值对齐', () => {
  it('圆角 14、内边距按 CSS 简写顺序 4px 8px 4px 12px', () => {
    expect(COMPONENT_SRC).toContain('radius={14}');
    expect(COMPONENT_SRC).toContain("style={{ padding: '4px 8px 4px 12px', ...props.style }}");
    // 顺序写反（12px 8px 4px 4px）就是左右互换 —— 显式反例
    expect(COMPONENT_SRC).not.toContain("padding: '12px 8px 4px 4px'");
    // Kotlin 的 `code` 参数在 TS 侧叫 `latin`（`WenkuSectionHeader` 的既有命名）
    expect(COMPONENT_SRC).toContain('latin={props.code}');
  });

  it('count 的样式是 labelMedium（13px / 500 / 18px / 0），不是旧的 12px', () => {
    expect(SHELF_CSS).toContain('.shelf-region-heading__count {');
    expect(SHELF_CSS).toContain('  font-size: 13px;');
    expect(SHELF_CSS).toContain('  font-weight: 500;');
    expect(SHELF_CSS).toContain('  line-height: 18px;');
    expect(SHELF_CSS).toContain('  color: var(--wenku-ink-secondary);');
    // 旧规则必须彻底消失（只查选择器，不查注释里的说明文字）
    expect(SHELF_CSS).not.toMatch(/^\.home-shelf-header__count\s*\{/m);
    expect(HOME_CSS).not.toMatch(/^\.home-shelf-header__count\s*\{/m);
  });

  it('HomePage 的两个板块头都走同一个组件（01 书架 / 02 收藏）', () => {
    expect(HOME_PAGE_SRC).toContain('index="01"');
    expect(HOME_PAGE_SRC).toContain('code="PERSONAL COLLECTION"');
    expect(HOME_PAGE_SRC).toContain('index="02"');
    expect(HOME_PAGE_SRC).toContain('code="FAVOURITE COLLECTION"');
    // 收藏的 count：锁定态整句「已锁定」
    expect(HOME_PAGE_SRC).toContain("count={favsLocked ? tr('已锁定') : rememberStrings().books(favSorted.length)}");
    // 收藏的 actions：未锁定 + 非空才给 3D 切换（用单行锚点，仓库里是 CRLF）
    expect(HOME_PAGE_SRC).toContain('!favsLocked && favoriteItems.length > 0 ? (');
  });
});

describe('ShelfRegionHeading 渲染结果', () => {
  it('玻璃卡 → 区块头 → count → actions，顺序与类名都对', () => {
    const host = mount(
      <ShelfRegionHeading
        index="01"
        code="PERSONAL COLLECTION"
        title="我的书架"
        count="12 本"
        actions={<button type="button">切换 3D</button>}
      />,
    );

    const card = host.querySelector<HTMLElement>('.shelf-region-heading');
    expect(card).not.toBeNull();
    expect(card?.style.padding).toMatch(/4px 8px 4px 12px|4px 8px/);

    const meta = host.querySelector('.wenku-section-header__meta');
    expect(meta?.textContent).toBe('01 / PERSONAL COLLECTION');

    const title = host.querySelector('.wenku-section-header__title');
    expect(title?.textContent).toBe('我的书架');

    const count = host.querySelector('.shelf-region-heading__count');
    expect(count?.textContent).toBe('12 本');

    // DOM 顺序：count 在 actions 之前
    const trailing = host.querySelector('.wenku-section-header__trailing');
    expect(trailing).not.toBeNull();
    const children = [...(trailing?.children ?? [])];
    expect(children[0]?.classList.contains('shelf-region-heading__count')).toBe(true);
    expect(children[1]?.tagName.toLowerCase()).toBe('button');
    expect(children[1]?.textContent).toBe('切换 3D');
  });

  it('没有 actions 时只渲染 count（收藏锁定态就是这样）', () => {
    const host = mount(
      <ShelfRegionHeading index="02" code="FAVOURITE COLLECTION" title="我喜欢的" count="已锁定" />,
    );
    const trailing = host.querySelector('.wenku-section-header__trailing');
    expect(trailing?.children).toHaveLength(1);
    expect(trailing?.textContent).toBe('已锁定');
  });
});
