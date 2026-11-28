/**
 * paperPageWallpaperParity.test.ts —— `PullOutHosts.kt:178-196`（Android 1.6.8）的
 * `PaperPageWallpaper` / `LocalPaperPageWallpaper` / `PaperPageSurface`。
 *
 * 为什么值得单独钉：这三样解决的是「玻璃页横滑时透出上一层像素」——
 * `PullOutHosts.kt:181` 的注释原文就写着
 * 「Owns all destination pixels so a sliding glass page cannot reveal the previous route」。
 * 三层顺序（背景色 → 壁纸 `ContentScale.Crop` → `dim > 0` 的黑色遮罩 → 内容）
 * 一旦错位，半透明页面滑过时会短暂看到��的页背后的旧内容。
 *
 * 另外两条容易漏的语义：
 *   · `takeIf { showWallpaper }` —— 只有 `revealContent = true` 的目的地才铺壁纸；
 *   · `if (wallpaper.dim > 0f)` —— `dim` 为 0 或负数时**不画**遮罩层（不是画一个全透明层）。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  LocalPaperPageWallpaper,
  paperPageSurface,
  type PaperPageWallpaper,
} from '@ui/shared/pullOutHosts';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/components/PullOutHosts.kt'),
  'utf8',
);

const wallpaper: PaperPageWallpaper = { painter: 'https://example.org/bg.webp', dim: 0.24 };

describe('PullOutHosts.kt:178-179 —— PaperPageWallpaper / LocalPaperPageWallpaper', () => {
  it('L178 `data class PaperPageWallpaper(painter, dim)`；L179 `staticCompositionLocalOf { null }`', () => {
    expect(KT).toContain('internal data class PaperPageWallpaper(val painter: androidx.compose.ui.graphics.painter.Painter, val dim: Float)');
    expect(KT).toContain('internal val LocalPaperPageWallpaper = staticCompositionLocalOf<PaperPageWallpaper?> { null }');
  });

  it('CompositionLocal 默认值是 null，provide 会通知订阅者', () => {
    const local = new LocalPaperPageWallpaper();
    expect(local.value).toBeNull();

    const seen: (PaperPageWallpaper | null)[] = [];
    const off = local.subscribe((value) => seen.push(value));
    local.provide(wallpaper);
    expect(local.value).toEqual(wallpaper);
    expect(seen).toEqual([wallpaper]);
    // 同值不重复通知（CompositionLocal 的 equal-check）
    local.provide(wallpaper);
    expect(seen).toHaveLength(1);
    local.provide(null);
    expect(seen).toEqual([wallpaper, null]);
    off();
    local.provide(wallpaper);
    expect(seen).toHaveLength(2);
  });
});

describe('PullOutHosts.kt:183-196 —— PaperPageSurface 三层', () => {
  it('L184-195 原文：先铺 background，再 Crop 图，再按 dim > 0f 压黑', () => {
    expect(KT).toContain('private fun PaperPageSurface(showWallpaper: Boolean, content: @Composable () -> Unit) {');
    expect(KT).toContain('val wallpaper = LocalPaperPageWallpaper.current.takeIf { showWallpaper }');
    expect(KT).toContain('Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {');
    expect(KT).toContain('contentScale = androidx.compose.ui.layout.ContentScale.Crop)');
    expect(KT).toContain('if (wallpaper.dim > 0f) {');
    expect(KT).toContain('Box(Modifier.matchParentSize().background(Color.Black.copy(alpha = wallpaper.dim)))');
  });

  it('背景层永远是 colorScheme.background（即使不铺壁纸）', () => {
    const plain = paperPageSurface(null, true);
    expect(plain.background).toBe('colorScheme.background');
    expect(plain.wallpaper).toBeNull();
    expect(plain.scrimAlpha).toBe(0);
    expect(plain.contentScale).toBe('Crop');
  });

  it('`takeIf { showWallpaper }` —— revealContent = false 的目的地不铺壁纸', () => {
    const shown = paperPageSurface(wallpaper, true);
    expect(shown.wallpaper).toEqual(wallpaper);
    expect(shown.scrimAlpha).toBeCloseTo(0.24, 10);

    // showWallpaper = false → 壁纸与遮罩都不出现，但背景层仍在
    const hidden = paperPageSurface(wallpaper, false);
    expect(hidden.wallpaper).toBeNull();
    expect(hidden.scrimAlpha).toBe(0);
    expect(hidden.background).toBe('colorScheme.background');
  });

  it('`if (dim > 0f)` —— 0 与负数都不画遮罩（不是画一层全透明）', () => {
    expect(paperPageSurface({ painter: 'a.webp', dim: 0 }, true).scrimAlpha).toBe(0);
    expect(paperPageSurface({ painter: 'a.webp', dim: -0.5 }, true).scrimAlpha).toBe(0);
    expect(paperPageSurface({ painter: 'a.webp', dim: 1 }, true).scrimAlpha).toBe(1);
    expect(paperPageSurface({ painter: 'a.webp', dim: 0.001 }, true).scrimAlpha).toBeCloseTo(0.001, 10);
  });
});

describe('PullOutHosts.kt:196 —— paperComposable 把 revealContent 直接当 showWallpaper', () => {
  it('`PaperPageSurface(showWallpaper = revealContent)`，且只有 revealContent 才包 WenkuPageEntrance', () => {
    expect(KT).toContain('composable(route = route, arguments = arguments) { entry ->');
    expect(KT).toContain('PaperPageSurface(showWallpaper = revealContent) {');
    expect(KT).toContain('if (revealContent) com.example.ui.wenku.WenkuPageEntrance(transition) { content(entry) }');
    expect(KT).toContain('else content(entry)');
  });
});
