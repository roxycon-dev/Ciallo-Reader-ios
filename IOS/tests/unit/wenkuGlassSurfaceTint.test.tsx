/**
 * wenkuGlassSurfaceTint.test.tsx —— `WenkuGlass.kt` L152-159 的 `when` 判据门禁。
 *
 * 为什么单独一个文件：`wenkuGlassPrimitives` / `wenkuGlassPressAndSurface` 已经把**数字**
 * 全部钉住了（16 / 28 / 0.97 / 0.42 / 0.38 …），但抓不到**判据**。而这里恰好藏着一个
 * 结构性错位：
 *
 *   val realtime = backdrop != null && a11y.blurEnabled && !a11y.highContrast && blur > 0.dp   // L152
 *   val surfaceTint = when {
 *       a11y.highContrast -> solid                  // panel@1
 *       tint != null -> tint
 *       a11y.blurEnabled -> panel@(.86 / .72)       // L157 —— 只看 blurEnabled
 *       else -> panel@.95                           // L158
 *   }
 *
 * `blur > 0.dp` 只出现在 `realtime` 里，**不在** `surfaceTint` 里。旧实现把「没有实时毛玻璃」
 * （`blur <= 0` 或内核不支持）当成了「`blurEnabled == false`」，于是同一行 Kotlin 在
 * `WenkuTextButton`（= `WenkuGlassSurface(blur = 0.dp)`，L359）上得 `panel@.72`、
 * 在 `WenkuGlass(blur = 0)` 上得 `panel@.95` —— 两个原语对同一段源码给出两种底色。
 *
 * 本文件补三件事：
 *   ① Kotlin 的 `when` 形状（`.95` 只认 `blurEnabled`，`blur` 不参与）；
 *   ② 两个原语的底色必须相等（亮 / 暗两档都验）；
 *   ③ `a11y.highContrast` 是**系统级**读取（`rememberWenkuAccessibility()`），不是调用点开关：
 *      `prefers-contrast: more` 生效时，表面 / 文本按钮 / 内容面板都要自己切到不透明档，
 *      且非实时档的 `consistentShadow(elevation = 0.dp)`（L202）要真的没有投影。
 */

import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  WenkuGlass,
  WenkuIconButton,
  WenkuTextButton,
  wenkuSurfaceTint,
  wenkuTint,
} from '@ui/components/wenku/WenkuGlass';
import { WenkuContentPanel } from '@ui/components/wenku/WenkuContentPanel';
import { WENKU_TOKENS } from '@core/wenku/tokens';

import { androidReference } from '../helpers/androidReference';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const KOTLIN_ROOT = 'app/src/main/java/com/example';
const GLASS_KT = readFileSync(androidReference(`${KOTLIN_ROOT}/ui/wenku/WenkuGlass.kt`), 'utf8');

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

function must(re: RegExp, source: string, what: string): RegExpExecArray {
  const match = re.exec(source);
  expect(match, `Kotlin 里没解析出 ${what}`).not.toBeNull();
  return match as RegExpExecArray;
}

/** 从 Kotlin 原文里解析 `surfaceTint` 的四个 alpha（亮 / 暗两档），供逐值对拍。 */
function kotlinSurfaceAlphas(): {
  readonly dark: number;
  readonly light: number;
  readonly opaque: number;
} {
  const surface = kotlinFun(GLASS_KT, 'fun WenkuGlassSurface(');
  const blurEnabled = must(
    /a11y\.blurEnabled -> colors\.panel\.copy\(alpha = if \(colors\.isDark\) ([\d.]+)f else ([\d.]+)f\)/,
    surface,
    'surfaceTint 的 blurEnabled 分支',
  );
  const opaque = must(
    /else -> colors\.panel\.copy\(alpha = ([\d.]+)f\)/,
    surface,
    'surfaceTint 的 .95 兜底',
  );
  return {
    dark: Number(blurEnabled.at(1)),
    light: Number(blurEnabled.at(2)),
    opaque: Number(opaque.at(1)),
  };
}

/* ═══════════════════════════════════════════════════════════════════════════════
 * ① Kotlin 的 `when` 形状
 * ═══════════════════════════════════════════════════════════════════════════════ */

describe('surfaceTint 的判据（WenkuGlass.kt L152-159）', () => {
  it('`blur > 0.dp` 只在 realtime 里；`surfaceTint` 只看 blurEnabled / tint / highContrast', () => {
    const surface = kotlinFun(GLASS_KT, 'fun WenkuGlassSurface(');
    expect(surface).toContain(
      'val realtime = backdrop != null && a11y.blurEnabled && !a11y.highContrast && blur > 0.dp',
    );
    // `when` 的整段里不得再出现 `blur`（`a11y.blurEnabled` 是本分支自己的判据名）
    const whenStart = surface.indexOf('val surfaceTint = when {');
    expect(whenStart).toBeGreaterThan(-1);
    const whenBody = surface.slice(whenStart, surface.indexOf('}', surface.indexOf('else ->', whenStart)));
    expect(whenBody).toContain('a11y.highContrast -> solid');
    expect(whenBody).toContain('tint != null -> tint');
    expect(whenBody).toContain('a11y.blurEnabled ->');
    expect(whenBody).toContain('else -> colors.panel.copy(alpha = 0.95f)');
    expect(whenBody).not.toMatch(/blur\s*(>|<=|<|>=)/);
    expect(whenBody).not.toContain('blurPx');

    // `solid` 就是 `colors.panel`（不透明），不是「.95 的那一档」
    expect(surface).toContain('val solid = colors.panel');

    const alphas = kotlinSurfaceAlphas();
    expect(alphas).toEqual({ dark: 0.86, light: 0.72, opaque: 0.95 });
  });
});

/* ═══════════════════════════════════════════════════════════════════════════════
 * ② 纯函数：四支逐值
 * ═══════════════════════════════════════════════════════════════════════════════ */

describe('wenkuSurfaceTint：`when` 的四支与优先级', () => {
  const alphas = kotlinSurfaceAlphas();

  it('highContrast → panel@1（压过 tint）', () => {
    expect(
      wenkuSurfaceTint({ dark: false, highContrast: true, blurEnabled: true, tint: 'rgba(1, 2, 3, 0.5)' }),
    ).toBe(wenkuTint(WENKU_TOKENS.panelLight, 1));
    expect(wenkuSurfaceTint({ dark: true, highContrast: true, blurEnabled: false })).toBe(
      wenkuTint(WENKU_TOKENS.panelDark, 1),
    );
  });

  it('tint 压过 blurEnabled，但不压 highContrast', () => {
    const tint = 'rgba(9, 9, 9, 0.5)';
    expect(wenkuSurfaceTint({ dark: false, highContrast: false, blurEnabled: true, tint })).toBe(tint);
    // tint 在 `when` 里排在 blurEnabled **之前** ⇒ 关掉模糊也不改 tint
    expect(wenkuSurfaceTint({ dark: false, highContrast: false, blurEnabled: false, tint })).toBe(tint);
  });

  it('blurEnabled 两档 = Kotlin 的 .86/.72 与 .95', () => {
    expect(wenkuSurfaceTint({ dark: false, highContrast: false, blurEnabled: true })).toBe(
      wenkuTint(WENKU_TOKENS.panelLight, alphas.light),
    );
    expect(wenkuSurfaceTint({ dark: true, highContrast: false, blurEnabled: true })).toBe(
      wenkuTint(WENKU_TOKENS.panelDark, alphas.dark),
    );
    expect(wenkuSurfaceTint({ dark: false, highContrast: false, blurEnabled: false })).toBe(
      wenkuTint(WENKU_TOKENS.panelLight, alphas.opaque),
    );
    expect(wenkuSurfaceTint({ dark: true, highContrast: false, blurEnabled: false })).toBe(
      wenkuTint(WENKU_TOKENS.panelDark, alphas.opaque),
    );
  });
});

/* ═══════════════════════════════════════════════════════════════════════════════
 * ③ 两个原语对同一行 Kotlin 必须给出同一个底色
 * ═══════════════════════════════════════════════════════════════════════════════ */

describe('渲染：`WenkuGlass(blur = 0)` 与 `WenkuTextButton` 的底色一致', () => {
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

  it('亮色：两者都是 panel@.72，不是 .95', () => {
    const alphas = kotlinSurfaceAlphas();
    act(() => {
      root.render(<WenkuGlass testId="glass" blur={0} />);
    });
    const surface = container.querySelector('[data-testid="glass"]') as HTMLElement;

    act(() => {
      root.render(
        <div>
          <WenkuGlass testId="glass" blur={0} />
          <WenkuTextButton text="导入" onClick={() => {}} testId="text" />
        </div>,
      );
    });
    const glass = container.querySelector('[data-testid="glass"]') as HTMLElement;
    const button = container.querySelector('[data-testid="text"]') as HTMLElement;
    expect(button.style.background).toBe(glass.style.background);
    expect(surface.className).toContain('wenku-glass');
    expect(glass.style.background).toContain(String(alphas.light));
    expect(glass.style.background).not.toContain(String(alphas.opaque));
  });

  it('暗色：两者都是 panel@.86', () => {
    document.documentElement.setAttribute('data-theme', 'dark');
    const alphas = kotlinSurfaceAlphas();
    act(() => {
      root.render(
        <div>
          <WenkuGlass testId="glass" blur={0} />
          <WenkuTextButton text="导入" onClick={() => {}} testId="text" />
        </div>,
      );
    });
    const glass = container.querySelector('[data-testid="glass"]') as HTMLElement;
    const button = container.querySelector('[data-testid="text"]') as HTMLElement;
    expect(button.style.background).toBe(glass.style.background);
    expect(glass.style.background).toContain(String(alphas.dark));
  });

  it('blurEnabled={false} ⇒ 两者一起退回 .95（L158），且都没有 backdrop-filter', () => {
    const alphas = kotlinSurfaceAlphas();
    act(() => {
      root.render(<WenkuGlass testId="glass" blur={16} blurEnabled={false} />);
    });
    const glass = container.querySelector('[data-testid="glass"]') as HTMLElement;
    expect(glass.style.background).toContain(String(alphas.opaque));
    expect(glass.style.backdropFilter).toBe('none');
    expect(glass.className).toContain('wenku-glass--solid');

    act(() => {
      root.render(<WenkuGlass testId="glass" blur={16} blurEnabled />);
    });
    const live = container.querySelector('[data-testid="glass"]') as HTMLElement;
    expect(live.style.backdropFilter).toBe('blur(16px)');
    expect(live.style.background).toContain(String(alphas.light));
  });

  it('tint 在 blurEnabled 之前：关掉模糊也仍用调用点的 tint', () => {
    act(() => {
      root.render(<WenkuGlass testId="glass" blur={0} tint="rgba(9, 9, 9, 0.5)" blurEnabled={false} />);
    });
    expect((container.querySelector('[data-testid="glass"]') as HTMLElement).style.background).toBe(
      'rgba(9, 9, 9, 0.5)',
    );
  });
});

/* ═══════════════════════════════════════════════════════════════════════════════
 * ④ `a11y.highContrast` 是系统级读取（`WenkuTokens.kt` L291-305 + L307-313）
 * ═══════════════════════════════════════════════════════════════════════════════ */

/** jsdom 的 `matchMedia` 可以整个替换；只让高对比那条命中。 */
function stubHighContrast(matches: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: matches && (query.includes('prefers-contrast: more') || query.includes('forced-colors: active')),
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  }));
}

describe('系统高对比：不传 prop 也要生效', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    document.documentElement.removeAttribute('data-theme');
    stubHighContrast(false);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    act(() => {
      root.unmount();
    });
    container.remove();
    document.documentElement.removeAttribute('data-theme');
  });

  it('`highContrast = readHighContrast(context)` 读的是系统设置，四个原语共享同一个值', () => {
    const tokens = readFileSync(androidReference(`${KOTLIN_ROOT}/ui/wenku/WenkuTokens.kt`), 'utf8');
    expect(squeeze(tokens)).toContain('val highContrast = remember(context) { readHighContrast(context) }');
    expect(squeeze(tokens)).toContain('blurEnabled = quality.realtimeGlass');
    // WenkuGlass.kt 的四个原语都从 `rememberWenkuAccessibility()` 取，不是入参
    const surface = kotlinFun(GLASS_KT, 'fun WenkuGlassSurface(');
    const icon = kotlinFun(GLASS_KT, 'fun WenkuIconButton(');
    const text = kotlinFun(GLASS_KT, 'fun WenkuTextButton(');
    const panel = kotlinFun(GLASS_KT, 'fun WenkuContentPanel(');
    for (const body of [surface, icon, text, panel]) {
      expect(body).toContain('rememberWenkuAccessibility()');
    }
  });

  it('表面：不透明 panel@1 + 无投影 + 无 backdrop', () => {
    stubHighContrast(true);
    act(() => {
      root.render(<WenkuGlass testId="glass" blur={16} />);
    });
    const node = container.querySelector('[data-testid="glass"]') as HTMLElement;
    expect(node.style.background).toContain('253');
    expect(node.style.boxShadow).toBe('none');
    expect(node.style.backdropFilter).toBe('none');
  });

  it('文本按钮：不透明 panel@1 + 没有 consistentShadow 的 4dp 投影（L202 elevation 0）', () => {
    const text = kotlinFun(GLASS_KT, 'fun WenkuTextButton(');
    expect(text).toContain('blur = 0.dp');
    must(
      /consistentShadow\( elevation = if \(a11y\.highContrast\) ([\d.]+)\.dp else ([\d.]+)\.dp,/,
      kotlinFun(GLASS_KT, 'fun WenkuGlassSurface('),
      'consistentShadow 的 elevation 分支',
    );

    act(() => {
      root.render(<WenkuTextButton text="导入" onClick={() => {}} testId="text" />);
    });
    const normal = container.querySelector('[data-testid="text"]') as HTMLElement;
    // 常态：不内联 boxShadow，交给 `.wenku-text-button` 的 4dp 两层阴影
    expect(normal.style.boxShadow).toBe('');

    /**
     * `highContrast` 的读取在 Kotlin 里也是 `remember(context) { … }` —— 一次挂载读一次。
     * 所以这里必须**先** stub 再挂载，不能复用同一棵树上已 memo 掉的那次读取。
     */
    stubHighContrast(true);
    const highHost = document.createElement('div');
    document.body.appendChild(highHost);
    const highRoot = createRoot(highHost);
    act(() => {
      highRoot.render(<WenkuTextButton text="导入" onClick={() => {}} testId="text" />);
    });
    const high = highHost.querySelector('[data-testid="text"]') as HTMLElement;
    expect(high.style.boxShadow).toBe('none');
    expect(high.style.background).toContain('253');
    act(() => {
      highRoot.unmount();
    });
    highHost.remove();
  });

  it('图标按钮：底色换成不透明 panel（L272），而不是 ink@.06', () => {
    stubHighContrast(true);
    act(() => {
      root.render(<WenkuIconButton symbol="Search" contentDescription="搜索" onClick={() => {}} testId="icon" />);
    });
    const button = container.querySelector('[data-testid="icon"]') as HTMLElement;
    expect(button.style.background).toContain('253, 252, 250');
  });

  it('内容面板：不透明 panel（L700），不再 0.82', () => {
    stubHighContrast(true);
    act(() => {
      root.render(<WenkuContentPanel testId="panel">body</WenkuContentPanel>);
    });
    const node = container.querySelector('[data-testid="panel"]') as HTMLElement;
    expect(node.style.background).toContain('253, 252, 250');
    expect(node.style.background).not.toContain('0.82');
  });

  it('显式 prop 仍能压过系统值（`highContrast={false}`）', () => {
    stubHighContrast(true);
    act(() => {
      root.render(<WenkuGlass testId="glass" blur={0} highContrast={false} />);
    });
    const node = container.querySelector('[data-testid="glass"]') as HTMLElement;
    expect(node.style.background).not.toContain(String(kotlinSurfaceAlphas().opaque));
    expect(node.style.background).toContain(String(kotlinSurfaceAlphas().light));
  });
});
