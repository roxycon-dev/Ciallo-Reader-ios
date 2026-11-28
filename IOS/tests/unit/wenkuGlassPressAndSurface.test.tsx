/**
 * wenkuGlassPressAndSurface.test.tsx —— `WenkuGlass.kt` 按下规格 + `WenkuGlassSurface` 参数的补充门禁。
 *
 * 现存的 `wenkuGlassPrimitives` / `wenkuGlassControls` 已经把「数字表」钉住了；本文件补的是
 * 那些**表格抓不到、但会真的掉帧/走形**的三件事：
 *
 *   ① 按下缩放的**来源**：`WenkuTextButton` 自己不写 `0.975f`，它把 `interactionSource`
 *      交给 `WenkuGlassSurface`，由 L125 `scaleX = 1f - .03f * p * strength`（`cardTweaks == null`
 *      ⇒ `strength = 1f`）算出 **0.97**。把 TextButton 写成 .975 会连带 119 个调用点一起偏，
 *      同时把共用的 `WENKU_GLASS_PRESS_SCALE` 拖下水（`WenkuGlassSurface` 本身也是 .97）。
 *      .975 的真正归属是 `WenkuPillButton`（L600）与 `WenkuContentPanel`（L692）。
 *   ② `WenkuGlassSurface` 的两档描边（L195 实时 .42 / L209 非实时 .38，暗色两支都 .55）、
 *      `highContrast ⇒ elevation 0`（L202）、`contentPadding` / `role` 的挂载条件。
 *   ③ 调用点 `modifier` 的落点与叠放次序：`WenkuGlass.kt` L224 的
 *      `modifier.then(clickModifier).then(motion).then(glassModifier)` 意味着调用点的
 *      `graphicsLayer` 在**内层**、按下缩放在外面，两者相乘；把 `props.style` 展开在
 *      `press.style` 之后会让按下形变整个失效（`WenkuExpandableSearch` 收起态就是这样）。
 *
 * 全部数值都从 Kotlin 原文里解析（`tests/helpers/androidReference()`），不写自证式字面量。
 */

import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  WENKU_GLASS_PRESS_SCALE,
  WENKU_ICON_BUTTON_PRESS_SCALE,
  WENKU_JELLY_TAP_PRESS_SCALE,
  WENKU_PILL_PRESS_SCALE,
  WENKU_PRESS_TRANSITION,
  WENKU_SETTLE_TRANSITION,
  WenkuExpandableSearch,
  WenkuGlass,
  WenkuSearchField,
  WenkuTextButton,
  wenkuTint,
} from '@ui/components/wenku/WenkuGlass';
import { WENKU_PANEL_PRESS_SCALE } from '@ui/components/wenku/WenkuContentPanel';

import { androidReference } from '../helpers/androidReference';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const KOTLIN_ROOT = 'app/src/main/java/com/example';
const GLASS_KT = readFileSync(androidReference(`${KOTLIN_ROOT}/ui/wenku/WenkuGlass.kt`), 'utf8');
const TOKENS_KT = readFileSync(androidReference(`${KOTLIN_ROOT}/ui/wenku/WenkuTokens.kt`), 'utf8');
const TYPE_KT = readFileSync(androidReference(`${KOTLIN_ROOT}/ui/theme/Type.kt`), 'utf8');

function squeeze(text: string): string {
  return text.replace(/\s+/g, ' ');
}

/** 取顶层 `fun <sig>(…) { … }` 的函数体（Kotlin 顶层 `}` 在行首）。 */
function kotlinFun(source: string, signature: string): string {
  const start = source.indexOf(signature);
  expect(start, `Kotlin 里找不到 ${signature}`).toBeGreaterThan(-1);
  const rest = source.slice(start);
  const end = rest.indexOf('\n}');
  return squeeze(end === -1 ? rest : rest.slice(0, end + 2));
}

/** 必中正则：抓不到就断言失败，避免「正则空了也绿」。 */
function must(re: RegExp, source: string, what: string): RegExpExecArray {
  const match = re.exec(source);
  expect(match, `Kotlin 里没解析出 ${what}`).not.toBeNull();
  return match as RegExpExecArray;
}

/** 把一个 `if (x) A else B` 里的浮点字面量转成 number。 */
function floatOf(raw: string | undefined): number {
  return Number(raw);
}

/* ═══════════════════════════════════════════════════════════════════════════════
 * ① 按下缩放：谁用 .97 / .975 / .985，全部从 Kotlin 反推
 * ═══════════════════════════════════════════════════════════════════════════════ */

describe('按下缩放的真实来源（WenkuGlass.kt L125 / L251 / L600 / L662 / L692）', () => {
  it('WenkuTextButton 的 0.97 = 1f - .03f * 1f（走 WenkuGlassSurface，不是 .975）', () => {
    const surface = kotlinFun(GLASS_KT, 'fun WenkuGlassSurface(');
    const step = must(
      /scaleX = 1f - \.(\d+)f \* p \* strength/,
      surface,
      'WenkuGlassSurface 的按下缩放步长',
    );
    // `cardTweaks == null` ⇒ `val strength = cardTweaks?.pressStrength ?: 1f`
    const strengthMatch = must(
      /val strength = cardTweaks\?\.pressStrength \?: ([\d.]+)f/,
      surface,
      'pressStrength 兜底',
    );
    const strength = floatOf(strengthMatch.at(1));
    expect(strength).toBe(1);

    const stepValue = Number(`0.${String(step.at(1))}`);
    const expected = Number((1 - stepValue * strength).toFixed(4));
    expect(expected).toBe(0.97);

    // TextButton 把 interactionSource 交给表面，自己不含 .975
    const textButton = kotlinFun(GLASS_KT, 'fun WenkuTextButton(');
    expect(textButton).toContain('interactionSource = interaction');
    expect(textButton).toContain('blur = 0.dp');
    expect(textButton).not.toContain('0.975f');

    expect(WENKU_GLASS_PRESS_SCALE).toBe(expected);
  });

  it('.975 只属于 pill / content panel，.985 只属于 jelly tap', () => {
    const pill = kotlinFun(GLASS_KT, 'fun WenkuPillButton(');
    const panel = kotlinFun(GLASS_KT, 'fun WenkuContentPanel(');
    const jelly = kotlinFun(GLASS_KT, 'fun WenkuJellyTapSurface(');

    const pillScale = floatOf(
      must(/targetValue = if \(pressed && enabled && !a11y\.reduceMotion\) ([\d.]+)f else 1f/, pill, 'pill 缩放').at(1),
    );
    const panelScale = floatOf(
      must(/onClick != null && !a11y\.reduceMotion\) ([\d.]+)f else 1f/, panel, 'panel 缩放').at(1),
    );
    const jellyScale = floatOf(
      must(/targetValue = if \(pressed && enabled && !a11y\.reduceMotion\) ([\d.]+)f else 1f/, jelly, 'jelly 缩放').at(1),
    );

    expect(pillScale).toBe(0.975);
    expect(panelScale).toBe(0.975);
    expect(jellyScale).toBe(0.985);

    expect(WENKU_PILL_PRESS_SCALE).toBe(pillScale);
    expect(WENKU_PANEL_PRESS_SCALE).toBe(panelScale);
    expect(WENKU_JELLY_TAP_PRESS_SCALE).toBe(jellyScale);
    // 三个不同的目标值不能互相借
    expect(WENKU_GLASS_PRESS_SCALE).not.toBe(WENKU_PILL_PRESS_SCALE);
  });

  it('WenkuIconButton 的 .97 是它自己的字面量（L251），与表面同值但不同来源', () => {
    const iconButton = kotlinFun(GLASS_KT, 'fun WenkuIconButton(');
    const iconScale = floatOf(
      must(
        /targetValue = if \(pressed && enabled && !a11y\.reduceMotion\) ([\d.]+)f else 1f/,
        iconButton,
        'icon 缩放',
      ).at(1),
    );
    expect(iconScale).toBe(0.97);
    expect(WENKU_ICON_BUTTON_PRESS_SCALE).toBe(iconScale);
    // 时长/曲线：contact 120ms ease → settle 420ms settle
    expect(squeeze(TOKENS_KT)).toContain('const val CONTACT_MS = 120');
    expect(squeeze(TOKENS_KT)).toContain('const val ENTER_MS = 420');
    expect(WENKU_PRESS_TRANSITION).toContain('120ms');
    expect(WENKU_SETTLE_TRANSITION).toContain('420ms');
  });
});

/* ═══════════════════════════════════════════════════════════════════════════════
 * ② WenkuGlassSurface：描边两档 / elevation / contentPadding / role
 * ═══════════════════════════════════════════════════════════════════════════════ */

/** jsdom 里 `CSS.supports('backdrop-filter', …)` 恒 false；这里临时假装内核支持。 */
function withBackdropSupport<T>(run: () => T): T {  const css = (globalThis as { CSS?: { supports?: (a: string, b: string) => boolean } }).CSS;
  const original = css?.supports;
  if (css !== undefined) css.supports = () => true;
  try {
    return run();
  } finally {
    if (css !== undefined && original !== undefined) css.supports = original;
  }
}

/**
 * jsdom 的 `cssstyle` 会把 `rgba(r, g, b, 1)` 规约成 `rgb(r, g, b)`。断言前先把期望值也过一遍
 * 同一个序列化器，避免「序列化差异」被当成实现漂移。
 */
function normalizeCssColor(css: string): string {
  const probe = document.createElement('div');
  probe.style.background = css;
  return probe.style.background;
}

describe('WenkuGlassSurface 参数（L88-232）', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    document.documentElement.removeAttribute('data-theme');
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    document.documentElement.removeAttribute('data-theme');
  });

  it('描边两档：实时 outline@.42 / 非实时 outline@.38，暗色两支都是 .55', () => {
    const surface = kotlinFun(GLASS_KT, 'fun WenkuGlassSurface(');
    // L195 `drawPath(outlinePath, colors.outline.copy(alpha = if (colors.isDark) 0.55f else 0.42f), …)`
    const realtime = must(
      /drawPath\(outlinePath, colors\.outline\.copy\(alpha = if \(colors\.isDark\) ([\d.]+)f else ([\d.]+)f\)/,
      surface,
      'onDrawFront 的描边 alpha',
    );
    // L209 `.border(0.7.dp, colors.outline.copy(alpha = if (colors.isDark) 0.55f else 0.38f), shape)`
    const fallback = must(
      /\.border\(([\d.]+)\.dp, colors\.outline\.copy\(alpha = if \(colors\.isDark\) ([\d.]+)f else ([\d.]+)f\), shape\)/,
      surface,
      '非实时档的 border',
    );

    const [realtimeDark, realtimeLight] = [floatOf(realtime.at(1)), floatOf(realtime.at(2))];
    const [fallbackDark, fallbackLight] = [floatOf(fallback.at(2)), floatOf(fallback.at(3))];
    expect(realtimeLight).toBe(0.42);
    expect(fallbackLight).toBe(0.38);
    expect(realtimeDark).toBe(0.55);
    expect(fallbackDark).toBe(0.55);

    // 实时档（内核支持 backdrop-filter，blur 默认 16）
    withBackdropSupport(() => {
      act(() => {
        root.render(<WenkuGlass testId="glass" />);
      });
      const node = container.querySelector('[data-testid="glass"]') as HTMLElement;
      expect(node.style.backdropFilter).toContain('16px');
      expect(node.style.borderColor).toBe(wenkuTint(0xffd9d5ca, realtimeLight));
    });

    act(() => {
      root.render(<WenkuGlass testId="glass" blur={0} />);
    });
    expect((container.querySelector('[data-testid="glass"]') as HTMLElement).style.borderColor).toBe(
      wenkuTint(0xffd9d5ca, fallbackLight),
    );

    // 暗色：两支同 .55
    document.documentElement.setAttribute('data-theme', 'dark');
    act(() => {
      root.render(<WenkuGlass testId="glass" blur={0} />);
    });
    expect((container.querySelector('[data-testid="glass"]') as HTMLElement).style.borderColor).toBe(
      wenkuTint(0xff3c3c3c, fallbackDark),
    );
  });

  it('高对比 ⇒ elevation 0（L202 `if (a11y.highContrast) 0.dp else 4.dp`），也有不透明 panel 底', () => {
    const surface = kotlinFun(GLASS_KT, 'fun WenkuGlassSurface(');
    must(
      /consistentShadow\( elevation = if \(a11y\.highContrast\) ([\d.]+)\.dp else ([\d.]+)\.dp,/,
      surface,
      'consistentShadow 的 elevation 分支',
    );
    const [zero, normal] = [
      floatOf(
        must(
          /consistentShadow\( elevation = if \(a11y\.highContrast\) ([\d.]+)\.dp else ([\d.]+)\.dp,/,
          surface,
          'elevation 高对比',
        ).at(1),
      ),
      floatOf(
        must(
          /consistentShadow\( elevation = if \(a11y\.highContrast\) ([\d.]+)\.dp else ([\d.]+)\.dp,/,
          surface,
          'elevation 常态',
        ).at(2),
      ),
    ];
    expect(zero).toBe(0);
    expect(normal).toBe(4);

    act(() => {
      root.render(<WenkuGlass testId="glass" blur={0} highContrast />);
    });
    const node = container.querySelector('[data-testid="glass"]') as HTMLElement;
    expect(node.style.boxShadow).toBe('none');
    // highContrast 分支底色是不透明 panel（L155）：jsdom 把 alpha=1 规约成 rgb()
    expect(node.style.background).toBe(normalizeCssColor(wenkuTint(0xfffdfcfa, 1)));

    act(() => {
      root.render(<WenkuGlass testId="glass" blur={0} />);
    });
    const elevated = container.querySelector('[data-testid="glass"]') as HTMLElement;
    expect(elevated.style.boxShadow).not.toBe('none');
  });

  it('flat（调用点覆写）真的关掉投影；实时档本来就没有投影（L186 shadow = WenkuNoShadow）', () => {
    const surface = kotlinFun(GLASS_KT, 'fun WenkuGlassSurface(');
    expect(surface).toContain('shadow = WenkuNoShadow');
    expect(surface).toContain('highlight = WenkuNoHighlight');

    act(() => {
      root.render(<WenkuGlass testId="glass" blur={0} flat />);
    });
    expect((container.querySelector('[data-testid="glass"]') as HTMLElement).style.boxShadow).toBe('none');

    withBackdropSupport(() => {
      act(() => {
        root.render(<WenkuGlass testId="glass" />);
      });
      expect((container.querySelector('[data-testid="glass"]') as HTMLElement).style.boxShadow).toBe('none');
    });
  });

  it('contentPadding / role 只在对应条件下落到 DOM（L95 / L98 / L212-222）', () => {
    const surface = kotlinFun(GLASS_KT, 'fun WenkuGlassSurface(');
    expect(surface).toContain('contentPadding: PaddingValues = PaddingValues(0.dp)');
    expect(surface).toContain('role: Role = Role.Button');
    // role 只在 onClick != null 时进 clickModifier
    expect(surface).toContain('val clickModifier = if (onClick != null)');

    act(() => {
      root.render(<WenkuGlass testId="glass" contentPadding={12} />);
    });
    const padded = container.querySelector('[data-testid="glass"]') as HTMLElement;
    expect(padded.style.padding).toBe('12px');
    // 不可点时没有 role / tabindex（Kotlin 不挂 clickModifier）
    expect(padded.getAttribute('role')).toBeNull();
    expect(padded.getAttribute('tabindex')).toBeNull();

    act(() => {
      root.render(<WenkuGlass testId="glass" onClick={() => {}} role="group" />);
    });
    const clickable = container.querySelector('[data-testid="glass"]') as HTMLElement;
    expect(clickable.getAttribute('role')).toBe('group');
    expect(clickable.getAttribute('tabindex')).toBe('0');
  });

  it('非实时档补 clip（L207 `.clip(shape)`），实时档不裁内容', () => {
    const surface = kotlinFun(GLASS_KT, 'fun WenkuGlassSurface(');
    expect(surface).toContain('.clip(shape)');

    act(() => {
      root.render(<WenkuGlass testId="glass" blur={0} />);
    });
    expect((container.querySelector('[data-testid="glass"]') as HTMLElement).style.overflow).toBe('hidden');

    withBackdropSupport(() => {
      act(() => {
        root.render(<WenkuGlass testId="glass" />);
      });
      expect((container.querySelector('[data-testid="glass"]') as HTMLElement).style.overflow).not.toBe('hidden');
    });
  });
});

/* ═══════════════════════════════════════════════════════════════════════════════
 * ③ 调用点 modifier 的落点 / 叠放次序
 * ═══════════════════════════════════════════════════════════════════════════════ */

describe('调用点 modifier 的落点与叠放次序（L224 / L458-461 / L516）', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it('WenkuSearchField：调用点 style 落在玻璃面上，不是内容行（L516 `modifier = modifier`）', () => {
    const field = kotlinFun(GLASS_KT, 'fun WenkuSearchField(');
    expect(field).toContain('modifier = modifier');
    expect(field).toContain('shape = RoundedCornerShape(24.dp)');

    act(() => {
      root.render(<WenkuSearchField value="" onValueChange={() => {}} hint="搜索" style={{ width: '123px' }} />);
    });
    const surface = container.querySelector('.wenku-glass') as HTMLElement;
    expect(surface).not.toBeNull();
    expect(surface.style.width).toBe('123px');
    const row = container.querySelector('.wenku-search-field__row') as HTMLElement;
    expect(row.style.width).toBe('');
  });

  it('WenkuExpandableSearch 收起态：compact 缩放与按下缩放相乘（L458-461 × L270）', () => {
    const search = kotlinFun(GLASS_KT, 'fun BoxScope.WenkuExpandableSearch(');
    must(/scaleX = 1f - \(5f \/ 24f\) \* compactFraction/, search, 'compact 缩放');
    const iconButton = kotlinFun(GLASS_KT, 'fun WenkuIconButton(');
    must(/\.graphicsLayer \{ scaleX = scale; scaleY = scale \}/, iconButton, 'icon 的 graphicsLayer');

    act(() => {
      root.render(
        <WenkuExpandableSearch
          expanded={false}
          motion={0}
          value=""
          onValueChange={() => {}}
          hint="搜索"
          onOpen={() => {}}
          onClose={() => {}}
          compactFraction={1}
        />,
      );
    });
    const button = container.querySelector('button.wenku-icon-button') as HTMLButtonElement;
    // 静止：只有 compact 缩放
    expect(button.style.transform).toBe(`scale(${String(Number((1 - 5 / 24).toFixed(4)))})`);

    act(() => {
      button.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    // 按下：调用点的 compact 缩放**保留**，并按 Kotlin 的叠放次序再乘 .97
    expect(button.style.transform).toContain(`scale(${String(Number((1 - 5 / 24).toFixed(4)))})`);
    expect(button.style.transform).toContain(`scale(${String(WENKU_ICON_BUTTON_PRESS_SCALE)})`);
    expect(button.style.transition).toBe(WENKU_PRESS_TRANSITION);

    act(() => {
      button.dispatchEvent(new Event('pointerup', { bubbles: true }));
    });
    expect(button.style.transform).toBe(`scale(${String(Number((1 - 5 / 24).toFixed(4)))})`);
    expect(button.style.transition).toBe(WENKU_SETTLE_TRANSITION);
  });

  it('WenkuTextButton 的调用点 style 不会吞掉按下形变', () => {
    act(() => {
      root.render(<WenkuTextButton text="导入" onClick={() => {}} style={{ flex: '1 1 0' }} />);
    });
    const button = container.querySelector('button.wenku-text-button') as HTMLButtonElement;
    // jsdom 把 `flex: '1 1 0'` 规约成 `1 1 0px`
    expect(button.style.flex).toContain('1 1');
    act(() => {
      button.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    expect(button.style.transform).toBe(`scale(${String(WENKU_GLASS_PRESS_SCALE)})`);
  });
});

/* ═══════════════════════════════════════════════════════════════════════════════
 * ④ 字号继承（`Text` 只覆盖 fontSize 的两个原语）
 * ═══════════════════════════════════════════════════════════════════════════════ */

describe('label 的行高 / 字距来自 Type.kt 的 bodyLarge', () => {
  it('bodyLarge = 16sp / 23sp / -0.1sp，两个按钮原语都照抄', () => {
    // 按「到下一个槽位为止」切片：`[\s\S]*?\)` 会在 `letterSpacing = (-0.1)` 的右括号处截断。
    const start = TYPE_KT.indexOf('bodyLarge = TextStyle(');
    const stop = TYPE_KT.indexOf('bodyMedium = TextStyle(');
    expect(start).toBeGreaterThan(-1);
    expect(stop).toBeGreaterThan(start);
    const bodyLarge = squeeze(TYPE_KT.slice(start, stop));
    const lineHeight = Number(/lineHeight = (-?[\d.]+)\.sp/.exec(bodyLarge)?.at(1));
    const letterSpacing = Number(/letterSpacing = \(?(-?[\d.]+)\)?\.sp/.exec(bodyLarge)?.at(1));
    expect(lineHeight).toBe(23);
    expect(letterSpacing).toBe(-0.1);

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => {
      root.render(<WenkuTextButton text="导入" onClick={() => {}} />);
    });
    const label = container.querySelector('.wenku-text-button__label') as HTMLElement;
    expect(label.style.lineHeight).toBe(`${String(lineHeight)}px`);
    expect(label.style.letterSpacing).toBe(`${String(letterSpacing)}px`);
    act(() => {
      root.unmount();
    });
    container.remove();
  });
});
