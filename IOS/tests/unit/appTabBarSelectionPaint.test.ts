/**
 * 标准 iOS Dock 选中态「只画一样东西」：ink@7% 整高胶囊，没有 item 级不透明 raised 底。
 *
 * 依据（pinned Android 1.6.6 `AppBottomTabBar.kt`）：
 *   • `:143-168` 是 minimal / highContrast 降级分支，`:153` 的
 *     `if (index == selectedIndex) colors.raised else Color.Transparent`
 *     **只属于这条分支**，而且 `:168 return` 之后不再画普通 Dock。
 *   • 普通 Dock 的选中态由 `:336-355` 的独立覆盖层绘制：`:349`
 *     `colors.ink.copy(alpha = .07f + .045f * pressure)`，`:345-346` 几何
 *     `height = size.height - 8.dp`、`width = (slot - 8.dp) ≤ 52.dp`、`cornerRadius = height/2`。
 *   • 普通 Dock 的 `DockTab` 自身背景是透明的 —— 没有第二层 surface。
 *
 * 所以 iOS `.app-tabbar-item--selected` 只保留 `color`；不透明底必须留给
 * minimal / highContrast 降级分支（CSS 侧本来就没有该分支，故不新增样式）。
 * 点击目标、`aria-current`、图标/label 动效都不在这个规则里，本用例一并钉住。
 */

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { androidReference } from '../helpers/androidReference';

const CSS = readFileSync('src/styles/home.css', 'utf8').replace(/\r\n/g, '\n');
const KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/components/AppBottomTabBar.kt'),
  'utf8',
).replace(/\r\n/g, '\n');
const TSX = readFileSync('src/ui/components/AppBottomTabBar.tsx', 'utf8').replace(/\r\n/g, '\n');

/** 取某个顶层选择器的规则体；找不到直接抛，避免「正则没匹配到 = 通过」。 */
function ruleBody(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = CSS.match(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`));
  if (!match) throw new Error(`missing rule: ${selector}`);
  return match[1] ?? '';
}

describe('AppBottomTabBar.kt：raised 只属于降级分支', () => {
  it('raised 出现在 :153，且所在 fallback 分支在 :168 return', () => {
    const raisedAt = KT.indexOf('.background(if (index == selectedIndex) colors.raised else Color.Transparent)');
    const fallbackStart = KT.indexOf('LocalRenderQuality.current.minimal || a11y.highContrast');
    const fallbackReturn = KT.indexOf('\n        return\n', raisedAt);

    expect(raisedAt).toBeGreaterThan(0);
    expect(fallbackStart).toBeGreaterThan(0);
    expect(raisedAt).toBeGreaterThan(fallbackStart);
    // 降级分支在 raised 之后立刻 return，普通 Dock 的绘制层在其后
    expect(fallbackReturn).toBeGreaterThan(raisedAt);
    expect(KT.indexOf('drawRoundRect(', fallbackReturn)).toBeGreaterThan(fallbackReturn);
  });

  it('普通 Dock 只有 ink@7% 指示胶囊（:345-349），没有 raised', () => {
    expect(KT).toContain('val height = size.height - 8.dp.toPx()');
    expect(KT).toContain('val width = (slotWidth - 8.dp.toPx()).coerceAtMost(52.dp.toPx()).coerceAtLeast(1f)');
    expect(KT).toContain('color = colors.ink.copy(alpha = .07f + .045f * pressure),');
    expect(KT).toContain('cornerRadius = CornerRadius(height / 2f)');
    // 普通 Dock 分支里不应再出现 raised 背景
    const standard = KT.slice(KT.indexOf('drawRoundRect(', KT.indexOf('\n        return\n')));
    expect(standard).not.toContain('colors.raised');
  });
});

describe('home.css：选中项只有文字色，没有第二层普通 surface', () => {
  it('.app-tabbar-item--selected 不再声明 background / border-radius', () => {
    const body = ruleBody('.app-tabbar-item--selected');
    expect(body).toContain('color: var(--wenku-ink);');
    expect(body).not.toMatch(/(?:^|\n)\s*background\s*:/);
    expect(body).not.toMatch(/(?:^|\n)\s*background-color\s*:/);
    expect(body).not.toMatch(/(?:^|\n)\s*border-radius\s*:/);
  });

  it('暗色覆盖只换文字色，不会把 surface 加回来', () => {
    const body = ruleBody("[data-theme='dark'] .app-tabbar-item--selected");
    expect(body).toContain('color: var(--wenku-ink);');
    expect(body).not.toMatch(/(?:^|\n)\s*background(?:-color)?\s*:/);
  });

  it('.app-tabbar-indicator 仍是指示胶囊本体（ink@7% / 整高 / z1）', () => {
    const body = ruleBody('.app-tabbar-indicator');
    expect(body).toMatch(/background:\s*color-mix\(in srgb, var\(--wenku-ink\) 7%, transparent\)/);
    expect(body).toMatch(/top:\s*4px/);
    expect(body).toMatch(/bottom:\s*4px/);
    expect(body).toMatch(/border-radius:\s*999px/);
    expect(body).toMatch(/pointer-events:\s*none/);
    expect(body).toMatch(/z-index:\s*1/);
    expect(body).toContain('transition: left 400ms');
  });

  it('点击目标与动效没有被这条规则牵连', () => {
    const item = ruleBody('.app-tabbar-item');
    expect(item).toMatch(/height:\s*56px/);
    expect(item).toMatch(/padding:\s*5px 0 0/);
    expect(item).toMatch(/background:\s*transparent/);
    expect(ruleBody('.app-tabbar-item--selected .app-tabbar-icon')).toContain('transform: scale(1.1)');
  });

  it('生产 TSX 只有一个指示层，选中项仍是带 aria-current 的 button', () => {
    expect(TSX.match(/className="app-tabbar-indicator"/g)).toHaveLength(1);
    expect(TSX).toContain('app-tabbar-item app-tabbar-item--selected');
    expect(TSX).toContain("aria-current={selected ? 'page' : undefined}");
    expect(TSX).toContain('<button');
  });
});
