/**
 * wenkuGlassSheetClip.test.tsx —— `WenkuSheetSurface` 的**裁剪与滚动结构**门禁。
 *
 * `wenkuGlassSheetTables` 已经把 sheet 的每个数字（28 / 22 / 14 / 10 / 8 / 12 / 32 / 3 /
 * .18 / .55 / .42 / .16 / 24 / 8 / 22 …）逐值钉住了。本文件补的是**数字之外的结构**：
 *
 *   `WenkuMenuHost.kt` L996-1024  `Column(modifier.drawWithCache { clipPath(path) { drawRect(panel); drawContent() } … })`
 *     ⇒ 整块面板（抓取条 + 正文）都被 28dp 圆角路径裁住，四个角一视同仁（`RoundRect(…, CornerRadius(radiusPx, radiusPx))`）。
 *         CSS 的 `border-radius` 只圆边框、**不裁子元素**，所以必须另外给 `overflow: hidden`；
 *         否则长正文/行底色会画到圆角外面，且 `.wenku-sheet` 的 CSS 只圆了上面两个角。
 *
 *   `WenkuActionSheet.kt` L36-38  `Column(fillMaxWidth, paneTitle, verticalScroll(rememberScrollState()), padding(22, 14))`
 *     ⇒ 正文是滚动容器；`WenkuSheetHost` L555 的 `maxHeightPx` 是它的高度上限。
 *         Web 端要真的滚，正文必须能在 flex 列里被压小（`min-height: 0`），否则
 *         `overflow-y: auto` 永远不触发，内容直接把面板撑出屏幕。
 */

import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  WENKU_SHEET_BOTTOM_INSET_PX,
  WENKU_SHEET_RADIUS_PX,
  WENKU_SHEET_SIDE_INSET_PX,
  WENKU_SHEET_TOP_CLEARANCE_PX,
  WenkuActionSheet,
  wenkuSheetMaxHeightCss,
  wenkuSheetWidthCss,
} from '@ui/components/wenku/WenkuActionSheet';

import { androidReference } from '../helpers/androidReference';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const KOTLIN_ROOT = 'app/src/main/java/com/example';
const MENU_HOST_KT = readFileSync(androidReference(`${KOTLIN_ROOT}/ui/wenku/WenkuMenuHost.kt`), 'utf8');
const ACTION_SHEET_KT = readFileSync(androidReference(`${KOTLIN_ROOT}/ui/wenku/WenkuActionSheet.kt`), 'utf8');

function squeeze(text: string): string {
  return text.replace(/\s+/g, ' ');
}

/* ═══════════════════════════════════════════════════════════════════════════════
 * ① Kotlin 原文的裁剪 / 滚动结构
 * ═══════════════════════════════════════════════════════════════════════════════ */

describe('WenkuSheetSurface 的裁剪（WenkuMenuHost.kt L996-1024）', () => {
  const surface = squeeze(MENU_HOST_KT.slice(MENU_HOST_KT.indexOf('private fun WenkuSheetSurface(')));

  it('四角同半径：`addRoundRect(RoundRect(0, 0, w, h, CornerRadius(radiusPx, radiusPx)))`', () => {
    expect(surface).toContain(
      'addRoundRect( RoundRect(0f, 0f, size.width, size.height, CornerRadius(radiusPx, radiusPx)) )',
    );
    expect(surface).toContain('val radiusPx = with(density) { WenkuTokens.SheetRadius.toPx() }');
    expect(WENKU_SHEET_RADIUS_PX).toBe(28);
  });

  it('`clipPath(path) { drawRect(panel); drawContent() }` ⇒ 面板 + 内容一起裁', () => {
    expect(surface).toContain('clipPath(path) {');
    expect(surface).toContain('drawRect(colors.panel, topLeft = Offset.Zero, size = size)');
    expect(surface).toContain('this@onDrawWithContent.drawContent()');
    // 描边画在 clip 之外（L1013-1017），所以 0.7dp 的线不会被裁掉一半
    expect(surface).toContain('drawPath( path, colors.outline.copy(alpha = if (colors.isDark) 0.55f else 0.42f), style = Stroke(hairlinePx) )');
  });

  it('正文是滚动容器（`WenkuActionSheet.kt` L38 `.verticalScroll(rememberScrollState())`）', () => {
    const sheet = squeeze(ACTION_SHEET_KT.slice(ACTION_SHEET_KT.indexOf('internal fun WenkuActionSheet(')));
    expect(sheet).toContain('.verticalScroll(rememberScrollState())');
    expect(sheet).toContain('.padding(horizontal = 22.dp, vertical = 14.dp)');
  });
});

/* ═══════════════════════════════════════════════════════════════════════════════
 * ② 渲染：面板真的把内容裁住，正文真的能滚
 * ═══════════════════════════════════════════════════════════════════════════════ */

describe('渲染：面板裁剪 + 正文滚动', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => {
      root.render(
        <WenkuActionSheet title="面板" onDismiss={() => {}}>
          <div>body</div>
        </WenkuActionSheet>,
      );
    });
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    host.remove();
  });

  it('`.wenku-sheet` = flex 列 + overflow hidden（等价 `clipPath`）', () => {
    const panel = host.querySelector('.wenku-sheet') as HTMLElement;
    expect(panel.style.display).toBe('flex');
    expect(panel.style.flexDirection).toBe('column');
    expect(panel.style.overflow).toBe('hidden');
    // 四角同半径：内联覆盖 CSS 的 `radius radius 0 0`
    expect(panel.style.borderRadius).toBe(`${String(WENKU_SHEET_RADIUS_PX)}px`);
    expect(panel.style.boxSizing).toBe('border-box');
  });

  it('`.wenku-sheet__body` 能在 maxHeight 里被压小并滚动', () => {
    const body = host.querySelector('.wenku-sheet__body') as HTMLElement;
    expect(body.style.overflowY).toBe('auto');
    expect(body.style.minHeight).toBe('0px');
    expect(body.style.flex).toContain('1 1');
  });

  it('抓取条不被压缩（`Spacer(12.dp) + Box(32×3)` 是固定高度）', () => {
    const grabber = host.querySelector('[data-testid="wenku-action-sheet-grabber"]') as HTMLElement;
    expect(grabber.style.flexShrink).toBe('0');
  });

  it('宽度 / 最大高 = `WenkuSheetHost` L553-555 的表达式', () => {
    // `val widthPx = min(cap.toPx(), max(0f, safe.width - 24.dp.toPx()))`
    expect(squeeze(MENU_HOST_KT)).toContain(
      'val widthPx = min(cap.toPx(), max(0f, safe.width - 24.dp.toPx()))',
    );
    // `val bottomEdge = … safe.bottom - 8.dp.toPx()` / `val maxHeightPx = max(0f, bottomEdge - safe.top - 22.dp.toPx())`
    expect(squeeze(MENU_HOST_KT)).toContain('val bottomEdge = if (anchorBounds != null) min(anchorBounds.bottom, safe.bottom) else safe.bottom - 8.dp.toPx()');
    expect(squeeze(MENU_HOST_KT)).toContain('val maxHeightPx = max(0f, bottomEdge - safe.top - 22.dp.toPx())');

    const panel = host.querySelector('.wenku-sheet') as HTMLElement;
    // jsdom 的 cssstyle 会重排 calc() 的加法顺序，所以只逐项检查分量（纯函数在
    // `wenkuGlassSheetTables` 里已逐字对拍过）。
    expect(panel.style.width).toContain(`${String(WENKU_SHEET_SIDE_INSET_PX)}px`);
    expect(panel.style.width).toContain(
      String(wenkuSheetWidthCss(window.innerWidth).match(/min\((\d+)px/)?.[1]),
    );
    expect(panel.style.maxHeight).toContain(
      String(WENKU_SHEET_BOTTOM_INSET_PX + WENKU_SHEET_TOP_CLEARANCE_PX),
    );
    // 上限 = (safe.bottom - 8) - safe.top - 22 ⇒ 合计保留 8 + 22
    expect(wenkuSheetMaxHeightCss()).toContain(
      String(WENKU_SHEET_BOTTOM_INSET_PX + WENKU_SHEET_TOP_CLEARANCE_PX),
    );
    expect(wenkuSheetWidthCss(1200)).toContain(String(WENKU_SHEET_SIDE_INSET_PX));
  });
});
