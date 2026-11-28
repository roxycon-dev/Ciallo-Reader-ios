/**
 * wenkuGlassSheetTables.test.tsx —— `WenkuContentPanel` / `WenkuActionSheet` 的参数表门禁。
 *
 * 两个组件分别对应：
 *   `ui/wenku/WenkuGlass.kt` L679-712   `WenkuContentPanel`（4dp 圆角 / panel@.82 / .7dp outline@.42 /
 *                                       16dp 内边距 / .975 按压缩放）
 *   `ui/wenku/WenkuActionSheet.kt` L22-50 + `ui/wenku/WenkuMenuHost.kt` L379-1092
 *     · 面板几何：四角 28dp / `min(cap, safe.width - 24dp)` / `safe.bottom - 8dp` /
 *                 `maxHeight = bottomEdge - safe.top - 22dp`
 *     · 材质：panel 不透明底 + 0.7dp `outline@(dark .55 / light .42)`，**无投影**
 *     · 版式：22dp 横向 / 14dp 纵向内边距、10dp 间隔、内容列 8dp、标题 `titleLarge`（Type.kt 17/24/-0.2）
 *             + SemiBold、关闭键 `AppIconButton` 48dp 盒 / 22dp glyph / 禁用 .35
 *     · 遮罩：`WenkuTokens.Scrim` = black @ .16
 *     · 手势：拖动 ≥ 面板高 × .24 或 velocity.y > 550 关闭；回弹 tween(420, ease)
 *
 * 同样的原则：**先从 Kotlin 原文解析字面量**，再与 TS 常量 / 渲染出的 inline style 比对。
 */

import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  WENKU_PANEL_BACKGROUND_ALPHA,
  WENKU_PANEL_BORDER_ALPHA,
  WENKU_PANEL_BORDER_PX,
  WENKU_PANEL_DEFAULT_PADDING_PX,
  WENKU_PANEL_PRESS_SCALE,
  WENKU_PANEL_PRESS_MS,
  WENKU_PANEL_RADIUS_PX,
  WENKU_PANEL_SETTLE_MS,
  WenkuContentPanel,
} from '@ui/components/wenku/WenkuContentPanel';
import {
  WENKU_SHEET_BARRIER_ALPHA,
  WENKU_SHEET_BORDER_ALPHA_DARK,
  WENKU_SHEET_BORDER_ALPHA_LIGHT,
  WENKU_SHEET_BORDER_PX,
  WENKU_SHEET_BOTTOM_INSET_PX,
  WENKU_SHEET_BOTTOM_SPACER_PX,
  WENKU_SHEET_CLOSE_DISABLED_ALPHA,
  WENKU_SHEET_CLOSE_GLYPH_PX,
  WENKU_SHEET_CLOSE_SIZE_PX,
  WENKU_SHEET_CONTENT_SPACING_PX,
  WENKU_SHEET_DISMISS_FRACTION,
  WENKU_SHEET_DISMISS_VELOCITY,
  WENKU_SHEET_ENTER_MS,
  WENKU_SHEET_ENTER_TRANSITION,
  WENKU_SHEET_EXIT_MS,
  WENKU_SHEET_GRABBER_ALPHA,
  WENKU_SHEET_GRABBER_RADIUS_PX,
  WENKU_SHEET_GRABBER_TOP_PX,
  WENKU_SHEET_HANDLE_HEIGHT,
  WENKU_SHEET_HANDLE_WIDTH,
  WENKU_SHEET_NARROW_MAX_WIDTH_PX,
  WENKU_SHEET_PADDING_X_PX,
  WENKU_SHEET_PADDING_Y_PX,
  WENKU_SHEET_PLANE_EASING,
  WENKU_SHEET_RADIUS_PX,
  WENKU_SHEET_RESTORE_EASING,
  WENKU_SHEET_RESTORE_TRANSITION,
  WENKU_SHEET_SIDE_INSET_PX,
  WENKU_SHEET_SPACING_PX,
  WENKU_SHEET_TITLE_LETTER_SPACING_SP,
  WENKU_SHEET_TITLE_LINE_SP,
  WENKU_SHEET_TITLE_SP,
  WENKU_SHEET_TITLE_WEIGHT,
  WENKU_SHEET_TOP_CLEARANCE_PX,
  WENKU_SHEET_WIDE_MAX_WIDTH_PX,
  WenkuActionSheet,
  wenkuSheetMaxHeightCss,
  wenkuSheetTransition,
  wenkuSheetWidthCss,
} from '@ui/components/wenku/WenkuActionSheet';

import { androidReference } from '../helpers/androidReference';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const KOTLIN_ROOT = 'app/src/main/java/com/example';
const GLASS_KT = readFileSync(androidReference(`${KOTLIN_ROOT}/ui/wenku/WenkuGlass.kt`), 'utf8');
const TOKENS_KT = readFileSync(androidReference(`${KOTLIN_ROOT}/ui/wenku/WenkuTokens.kt`), 'utf8');
const MENU_HOST_KT = readFileSync(
  androidReference(`${KOTLIN_ROOT}/ui/wenku/WenkuMenuHost.kt`),
  'utf8',
);
const ACTION_SHEET_KT = readFileSync(
  androidReference(`${KOTLIN_ROOT}/ui/wenku/WenkuActionSheet.kt`),
  'utf8',
);
const TYPE_KT = readFileSync(androidReference(`${KOTLIN_ROOT}/ui/theme/Type.kt`), 'utf8');
const CUSTOM_BUTTONS_KT = readFileSync(
  androidReference(`${KOTLIN_ROOT}/ui/components/CustomButtons.kt`),
  'utf8',
);

function squeeze(text: string): string {
  return text.replace(/\s+/g, ' ');
}

function kotlinFun(source: string, signature: string): string {
  const start = source.indexOf(signature);
  expect(start, `Kotlin 里找不到 ${signature}`).toBeGreaterThan(-1);
  const rest = source.slice(start);
  const end = rest.indexOf('\n}');
  return squeeze(end === -1 ? rest : rest.slice(0, end + 2));
}

interface Row {
  readonly key: string;
  readonly origin: string;
  readonly kt: number | string;
  readonly ts: number | string;
}

describe('WenkuContentPanel 参数表（WenkuGlass.kt L679-712）', () => {
  const body = kotlinFun(GLASS_KT, 'fun WenkuContentPanel(');

  it('圆角 / 底色 alpha / 描边 / 内边距 / 按下缩放与时长', () => {
    const rows: Row[] = [
      {
        key: 'panel radius',
        origin: 'L699 `clip(WenkuTokens.shapes.Panel)` → WenkuTokens.kt L49 `PanelRadius = 4.dp`',
        kt: Number(/val PanelRadius: Dp = ([\d.]+)\.dp/.exec(TOKENS_KT)?.[1]),
        ts: WENKU_PANEL_RADIUS_PX,
      },
      {
        key: 'panel background alpha',
        origin: 'L700 `panel.copy(alpha = 0.82f)`',
        kt: Number(/colors\.panel\.copy\(alpha = ([\d.]+)f\)/.exec(body)?.[1]),
        ts: WENKU_PANEL_BACKGROUND_ALPHA,
      },
      {
        key: 'panel border width',
        origin: 'L701 `border(0.7.dp, …)`',
        kt: Number(/border\(([\d.]+)\.dp, colors\.outline/.exec(body)?.[1]),
        ts: WENKU_PANEL_BORDER_PX,
      },
      {
        key: 'panel border alpha',
        origin: 'L701 `outline.copy(alpha = 0.42f)`',
        kt: Number(/colors\.outline\.copy\(alpha = ([\d.]+)f\)/.exec(body)?.[1]),
        ts: WENKU_PANEL_BORDER_ALPHA,
      },
      {
        key: 'panel default padding',
        origin: 'L684 `contentPadding: PaddingValues = PaddingValues(16.dp)`',
        kt: Number(/contentPadding: PaddingValues = PaddingValues\(([\d.]+)\.dp\)/.exec(body)?.[1]),
        ts: WENKU_PANEL_DEFAULT_PADDING_PX,
      },
      {
        key: 'panel press scale',
        origin: 'L692 `targetValue = … 0.975f else 1f`',
        kt: Number(/onClick != null && !a11y\.reduceMotion\) ([\d.]+)f else 1f/.exec(body)?.[1]),
        ts: WENKU_PANEL_PRESS_SCALE,
      },
      {
        key: 'panel press ms',
        origin: 'L693 `if (pressed) WenkuMotion.contactSpec()` → CONTACT_MS 120',
        kt: Number(/const val CONTACT_MS = (\d+)/.exec(TOKENS_KT)?.[1]),
        ts: WENKU_PANEL_PRESS_MS,
      },
      {
        key: 'panel settle ms',
        origin: 'L693 `else WenkuMotion.settleSpec()` → ENTER_MS 420',
        kt: Number(/const val ENTER_MS = (\d+)/.exec(TOKENS_KT)?.[1]),
        ts: WENKU_PANEL_SETTLE_MS,
      },
    ];
    for (const row of rows) {
      if (Number.isNaN(row.kt as number)) throw new Error(`解析失败：${row.origin}`);
      expect(row.ts, `${row.key}（${row.origin}）`).toBe(row.kt);
    }
  });
});

describe('WenkuActionSheet 参数表（WenkuActionSheet.kt + WenkuMenuHost.kt）', () => {
  const surface = kotlinFun(MENU_HOST_KT, 'private fun WenkuSheetSurface(');
  const host = squeeze(MENU_HOST_KT.slice(MENU_HOST_KT.indexOf('fun WenkuSheetHost(')));
  const layout = squeeze(
    MENU_HOST_KT.slice(
      MENU_HOST_KT.indexOf('fun WenkuSheetHost('),
      MENU_HOST_KT.indexOf('fun WenkuStaggerPart('),
    ),
  );
  const sheet = kotlinFun(ACTION_SHEET_KT, 'internal fun WenkuActionSheet(');
  const iconButton = squeeze(
    CUSTOM_BUTTONS_KT.slice(
      CUSTOM_BUTTONS_KT.indexOf('fun AppIconButton('),
      CUSTOM_BUTTONS_KT.indexOf('fun AppButton('),
    ),
  );

  it('几何 / 材质 / 版式 / 手势，逐值对齐', () => {
    const rows: Row[] = [
      /* ── 几何：WenkuMenuHost.kt L546-563 ── */
      {
        key: 'sheet radius',
        origin: 'WenkuTokens.kt L56 `SheetRadius: Dp = 28.dp`（L988 取它作为圆角）',
        kt: Number(/val SheetRadius: Dp = ([\d.]+)\.dp/.exec(TOKENS_KT)?.[1]),
        ts: WENKU_SHEET_RADIUS_PX,
      },
      {
        key: 'sheet wide max width',
        origin: 'L389 / L549 `wideMaxWidth: Dp = 560.dp`',
        kt: Number(/wideMaxWidth: Dp = ([\d.]+)\.dp/.exec(host)?.[1]),
        ts: WENKU_SHEET_WIDE_MAX_WIDTH_PX,
      },
      {
        key: 'sheet narrow cap',
        origin: 'L551 `else -> 440.dp`',
        kt: Number(/else -> ([\d.]+)\.dp/.exec(layout)?.[1]),
        ts: WENKU_SHEET_NARROW_MAX_WIDTH_PX,
      },
      {
        key: 'sheet side inset',
        origin: 'L553 `safe.width - 24.dp.toPx()`',
        kt: Number(/safe\.width - ([\d.]+)\.dp\.toPx\(\)\)/.exec(layout)?.[1]),
        ts: WENKU_SHEET_SIDE_INSET_PX,
      },
      {
        key: 'sheet bottom inset',
        origin: 'L554 `safe.bottom - 8.dp.toPx()`',
        kt: Number(/safe\.bottom - ([\d.]+)\.dp\.toPx\(\)/.exec(layout)?.[1]),
        ts: WENKU_SHEET_BOTTOM_INSET_PX,
      },
      {
        key: 'sheet top clearance',
        origin: 'L555 `bottomEdge - safe.top - 22.dp.toPx()`',
        kt: Number(/bottomEdge - safe\.top - ([\d.]+)\.dp\.toPx\(\)/.exec(layout)?.[1]),
        ts: WENKU_SHEET_TOP_CLEARANCE_PX,
      },

      /* ── 材质：L979-1025 ── */
      {
        key: 'sheet border width',
        origin: 'L989 `0.7.dp.toPx()`（hairlinePx）+ L1006 `Stroke(hairlinePx)`',
        kt: Number(/hairlinePx = with\(density\) \{ ([\d.]+)\.dp\.toPx\(\) \}/.exec(surface)?.[1]),
        ts: WENKU_SHEET_BORDER_PX,
      },
      {
        key: 'sheet border alpha dark',
        origin: 'L1005 `if (colors.isDark) 0.55f`',
        kt: Number(/alpha = if \(colors\.isDark\) ([\d.]+)f else/.exec(surface)?.[1]),
        ts: WENKU_SHEET_BORDER_ALPHA_DARK,
      },
      {
        key: 'sheet border alpha light',
        origin: 'L1005 `else 0.42f`',
        kt: Number(/isDark\) 0\.55f else ([\d.]+)f\)/.exec(surface)?.[1]),
        ts: WENKU_SHEET_BORDER_ALPHA_LIGHT,
      },
      {
        key: 'sheet grabber top',
        origin: 'L1013 `Spacer(Modifier.height(12.dp))`',
        kt: Number(/if \(grabber\) \{ Spacer\(Modifier\.height\(([\d.]+)\.dp\)\)/.exec(surface)?.[1]),
        ts: WENKU_SHEET_GRABBER_TOP_PX,
      },
      {
        key: 'sheet grabber alpha',
        origin: 'L1019 `colors.ink.copy(alpha = 0.18f)`',
        kt: Number(/\.background\(colors\.ink\.copy\(alpha = ([\d.]+)f\)\)/.exec(surface)?.[1]),
        ts: WENKU_SHEET_GRABBER_ALPHA,
      },
      {
        key: 'sheet grabber radius',
        origin: 'L1018 `.clip(RoundedCornerShape(2.dp))`',
        kt: Number(/\.clip\(RoundedCornerShape\(([\d.]+)\.dp\)\)/.exec(surface)?.[1]),
        ts: WENKU_SHEET_GRABBER_RADIUS_PX,
      },
      {
        key: 'sheet bottom spacer',
        origin: 'L1023 `Spacer(Modifier.height(8.dp))`',
        kt: Number(/content\(\) Spacer\(Modifier\.height\(([\d.]+)\.dp\)\)/.exec(surface)?.[1]),
        ts: WENKU_SHEET_BOTTOM_SPACER_PX,
      },
      {
        key: 'sheet handle width',
        origin: 'WenkuTokens.kt L82 `SheetHandleWidth: Dp = 32.dp`',
        kt: Number(/val SheetHandleWidth: Dp = ([\d.]+)\.dp/.exec(TOKENS_KT)?.[1]),
        ts: WENKU_SHEET_HANDLE_WIDTH,
      },
      {
        key: 'sheet handle height',
        origin: 'WenkuTokens.kt L83 `SheetHandleHeight: Dp = 3.dp`',
        kt: Number(/val SheetHandleHeight: Dp = ([\d.]+)\.dp/.exec(TOKENS_KT)?.[1]),
        ts: WENKU_SHEET_HANDLE_HEIGHT,
      },
      {
        key: 'sheet barrier alpha',
        origin: 'WenkuTokens.kt L47 `Scrim = Color.Black.copy(alpha = 0.16f)`',
        kt: Number(/Scrim = Color\.Black\.copy\(alpha = ([\d.]+)f\)/.exec(TOKENS_KT)?.[1]),
        ts: WENKU_SHEET_BARRIER_ALPHA,
      },

      /* ── 版式：WenkuActionSheet.kt L36-47 ── */
      {
        key: 'sheet padding x',
        origin: 'L39 `padding(horizontal = 22.dp, vertical = 14.dp)`',
        kt: Number(/padding\(horizontal = ([\d.]+)\.dp, vertical/.exec(sheet)?.[1]),
        ts: WENKU_SHEET_PADDING_X_PX,
      },
      {
        key: 'sheet padding y',
        origin: 'L39 `padding(horizontal = 22.dp, vertical = 14.dp)`',
        kt: Number(/padding\(horizontal = 22\.dp, vertical = ([\d.]+)\.dp\)/.exec(sheet)?.[1]),
        ts: WENKU_SHEET_PADDING_Y_PX,
      },
      {
        key: 'sheet spacing',
        origin: 'L40 `Arrangement.spacedBy(10.dp)`',
        kt: Number(/verticalArrangement = Arrangement\.spacedBy\(([\d.]+)\.dp\)/.exec(sheet)?.[1]),
        ts: WENKU_SHEET_SPACING_PX,
      },
      {
        key: 'sheet content spacing',
        origin: 'L46 `verticalArrangement = Arrangement.spacedBy(8.dp)`',
        kt: Number(
          /wenkuPagePart\(1\), verticalArrangement = Arrangement\.spacedBy\(([\d.]+)\.dp\)/.exec(
            sheet,
          )?.[1],
        ),
        ts: WENKU_SHEET_CONTENT_SPACING_PX,
      },
      {
        key: 'sheet title size',
        origin: 'L43 `style = MaterialTheme.typography.titleLarge` → Type.kt L71-77 `titleLarge`',
        kt: Number(/titleLarge = TextStyle\([\s\S]*?fontSize = ([\d.]+)\.sp/.exec(TYPE_KT)?.[1]),
        ts: WENKU_SHEET_TITLE_SP,
      },
      {
        key: 'sheet title line height',
        origin: 'Type.kt L71-77 `titleLarge … lineHeight = 24.sp`',
        kt: Number(/titleLarge = TextStyle\([\s\S]*?lineHeight = ([\d.]+)\.sp/.exec(TYPE_KT)?.[1]),
        ts: WENKU_SHEET_TITLE_LINE_SP,
      },
      {
        key: 'sheet title letter spacing',
        origin: 'Type.kt L71-77 `titleLarge … letterSpacing = (-0.2).sp`',
        kt: Number(/titleLarge = TextStyle\([\s\S]*?letterSpacing = \(?(-?[\d.]+)\)?\.sp/.exec(TYPE_KT)?.[1]),
        ts: WENKU_SHEET_TITLE_LETTER_SPACING_SP,
      },
      {
        key: 'sheet title weight',
        origin: 'L43 `fontWeight = FontWeight.SemiBold`（= 600）',
        kt: sheet.includes('fontWeight = FontWeight.SemiBold') ? 600 : NaN,
        ts: WENKU_SHEET_TITLE_WEIGHT,
      },

      /* ── 关闭键：CustomButtons.kt L59-96 ── */
      {
        key: 'sheet close size',
        origin: 'CustomButtons.kt L69 `.size(48.dp)`',
        kt: Number(/\.size\(([\d.]+)\.dp\)/.exec(iconButton)?.[1]),
        ts: WENKU_SHEET_CLOSE_SIZE_PX,
      },
      {
        key: 'sheet close glyph',
        origin: 'CustomButtons.kt L70 `glyphSize: Dp = 22.dp`',
        kt: Number(/glyphSize: Dp = ([\d.]+)\.dp/.exec(iconButton)?.[1]),
        ts: WENKU_SHEET_CLOSE_GLYPH_PX,
      },
      {
        key: 'sheet close disabled alpha',
        origin: 'CustomButtons.kt L78 `tint.copy(alpha = .35f)`',
        kt: Number(`0.${/tint\.copy\(alpha = \.(\d+)f\)/.exec(iconButton)?.[1] ?? ''}`),
        ts: WENKU_SHEET_CLOSE_DISABLED_ALPHA,
      },

      /* ── 手势：WenkuMenuHost.kt L901-973 ── */
      {
        key: 'sheet dismiss velocity',
        origin: 'WenkuTokens.kt L84 `SheetDismissVelocity = 550f`',
        kt: Number(/const val SheetDismissVelocity = ([\d.]+)f/.exec(TOKENS_KT)?.[1]),
        ts: WENKU_SHEET_DISMISS_VELOCITY,
      },
      {
        key: 'sheet dismiss fraction',
        origin: 'WenkuTokens.kt L85 `SheetDismissFraction = 0.24f`',
        kt: Number(/const val SheetDismissFraction = ([\d.]+)f/.exec(TOKENS_KT)?.[1]),
        ts: WENKU_SHEET_DISMISS_FRACTION,
      },

      /* ── 动效时钟 ── */
      {
        key: 'sheet enter ms',
        origin: 'L431 `tween(durationMillis = WenkuMotion.ENTER_MS, LinearEasing)`',
        kt: Number(/const val ENTER_MS = (\d+)/.exec(TOKENS_KT)?.[1]),
        ts: WENKU_SHEET_ENTER_MS,
      },
      {
        key: 'sheet exit ms',
        origin: 'L437 `tween(durationMillis = WenkuMotion.EXIT_MS, LinearEasing)`',
        kt: Number(/const val EXIT_MS = (\d+)/.exec(TOKENS_KT)?.[1]),
        ts: WENKU_SHEET_EXIT_MS,
      },
    ];

    for (const row of rows) {
      if (Number.isNaN(row.kt as number)) throw new Error(`解析失败：${row.origin}`);
      expect(row.ts, `${row.key}（${row.origin}）`).toBe(row.kt);
    }
    expect(rows.length).toBeGreaterThanOrEqual(25);
    // sheet 表面只有 panel 填充 + 描边，没有 shadow（L999-1007 的 onDrawWithContent）
    expect(surface).not.toContain('consistentShadow');
    expect(surface).not.toContain('drawBackdrop');
  });

  it('两条缓动曲线来自 Kotlin（WenkuPlaneCurve / WenkuMotion.ease）', () => {
    const plane = /val WenkuPlaneCurve: Easing = CubicBezierEasing\(([^)]+)\)/.exec(
      squeeze(MENU_HOST_KT),
    );
    expect(plane, '找不到 WenkuPlaneCurve').not.toBeNull();
    const planeParts = (plane?.[1] ?? '').split(',').map((p) => p.trim().replace(/f$/, ''));
    expect(WENKU_SHEET_PLANE_EASING).toBe(`cubic-bezier(${planeParts.join(', ')})`);

    const ease = /val ease: Easing = CubicBezierEasing\(([^)]+)\)/.exec(squeeze(TOKENS_KT));
    const easeParts = (ease?.[1] ?? '').split(',').map((p) => p.trim().replace(/f$/, ''));
    expect(WENKU_SHEET_RESTORE_EASING).toBe(`cubic-bezier(${easeParts.join(', ')})`);

    // 入场 / 退场时钟用 plane 曲线，回弹用 ease（L956-971 与 L431 / L437）
    expect(WENKU_SHEET_ENTER_TRANSITION).toBe(
      `transform ${String(WENKU_SHEET_ENTER_MS)}ms ${WENKU_SHEET_PLANE_EASING}`,
    );
    expect(WENKU_SHEET_RESTORE_TRANSITION).toBe(
      `transform ${String(WENKU_SHEET_ENTER_MS)}ms ${WENKU_SHEET_RESTORE_EASING}`,
    );
    expect(wenkuSheetTransition('enter')).toBe(WENKU_SHEET_ENTER_TRANSITION);
    expect(wenkuSheetTransition('restore')).toBe(WENKU_SHEET_RESTORE_TRANSITION);
    expect(wenkuSheetTransition('drag')).toBe('transform 0ms linear');
  });

  it('宽度 / 最大高：Kotlin 的 min(cap, safe.w - 24) 与 bottomEdge - safe.top - 22', () => {
    // ≥ 600dp 走 560 档；< 600dp 走 440 档（L548-552）
    expect(wenkuSheetWidthCss(1024)).toBe('min(560px, calc(100vw - 24px))');
    expect(wenkuSheetWidthCss(600)).toBe('min(560px, calc(100vw - 24px))');
    expect(wenkuSheetWidthCss(599)).toBe('min(440px, calc(100vw - 24px))');
    expect(wenkuSheetWidthCss(375)).toBe('min(440px, calc(100vw - 24px))');
    // −8（bottom inset）−22（top clearance）= 30
    const reserve = WENKU_SHEET_TOP_CLEARANCE_PX + WENKU_SHEET_BOTTOM_INSET_PX;
    expect(reserve).toBe(30);
    expect(wenkuSheetMaxHeightCss()).toBe(
      'calc(100vh - var(--safe-top, 0px) - var(--safe-bottom, 0px) - 30px)',
    );
  });
});

/* ═══════════════════════════════════════════════════════════════════════════════
 * 渲染：几何真的落在 DOM 上
 * ═══════════════════════════════════════════════════════════════════════════════ */

describe('渲染层：面板与底部 sheet 的几何', () => {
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

  it('WenkuContentPanel：按下 .975，松手回到 settle 曲线', () => {
    act(() => {
      root.render(
        <WenkuContentPanel onClick={() => {}}>
          <span>body</span>
        </WenkuContentPanel>,
      );
    });
    const panel = container.querySelector('[data-wenku-content-panel]') as HTMLElement;
    expect(panel.style.transform).toBe('none');
    act(() => {
      panel.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    expect(panel.style.transform).toBe(`scale(${String(WENKU_PANEL_PRESS_SCALE)})`);
    expect(panel.style.transition).toContain(`${String(WENKU_PANEL_PRESS_MS)}ms`);
    expect(panel.style.transition).toContain('cubic-bezier(0.215, 0.61, 0.355, 1)');
    act(() => {
      panel.dispatchEvent(new Event('pointerup', { bubbles: true }));
    });
    expect(panel.style.transform).toBe('none');
    expect(panel.style.transition).toContain(`${String(WENKU_PANEL_SETTLE_MS)}ms`);
    expect(panel.style.transition).toContain('cubic-bezier(0.2, 1.08, 0.34, 1)');
  });

  it('WenkuActionSheet：四角 28px / 0.7px 描边 / 22-14 内边距 / 8px 内容间距', () => {
    act(() => {
      root.render(
        <WenkuActionSheet title="更多操作" onDismiss={() => {}} testId="sheet">
          <button type="button">标记为已读完</button>
        </WenkuActionSheet>,
      );
    });
    const panel = container.querySelector('.wenku-sheet') as HTMLElement;
    expect(panel).not.toBeNull();
    // 四角同半径（CSS 侧原先只圆上两角）
    expect(panel.style.borderRadius).toBe(`${String(WENKU_SHEET_RADIUS_PX)}px`);
    expect(panel.style.border).toContain(`${String(WENKU_SHEET_BORDER_PX)}px solid`);
    expect(panel.style.boxShadow).toBe('none');
    // jsdom 的 cssstyle 会把 `calc(100vw - 24px)` 规约成 `-24px + 100vw`，这里按片段断言
    // （纯函数的精确字符串已在「宽度 / 最大高」用例里对过）
    expect(panel.style.width).toContain(`${String(WENKU_SHEET_WIDE_MAX_WIDTH_PX)}px`);
    expect(panel.style.width).toContain('100vw');
    expect(panel.style.width).toContain(`${String(WENKU_SHEET_SIDE_INSET_PX)}px`);

    const body = container.querySelector('.wenku-sheet__body') as HTMLElement;
    expect(body.style.paddingLeft).toBe(`${String(WENKU_SHEET_PADDING_X_PX)}px`);
    expect(body.style.paddingRight).toBe(`${String(WENKU_SHEET_PADDING_X_PX)}px`);
    expect(body.style.paddingTop).toBe(`${String(WENKU_SHEET_PADDING_Y_PX)}px`);
    expect(body.style.paddingBottom).toBe(`${String(WENKU_SHEET_PADDING_Y_PX)}px`);
    expect(body.style.gap).toBe(`${String(WENKU_SHEET_SPACING_PX)}px`);

    const content = container.querySelector('.wenku-sheet__content') as HTMLElement;
    expect(content.style.gap).toBe(`${String(WENKU_SHEET_CONTENT_SPACING_PX)}px`);
  });

  it('WenkuActionSheet：标题 titleLarge（Type.kt 17/24/-0.2）+ SemiBold + 无衬线', () => {
    act(() => {
      root.render(<WenkuActionSheet title="面板" onDismiss={() => {}} />);
    });
    const title = container.querySelector('.wenku-sheet__title') as HTMLElement;
    expect(title.style.fontSize).toBe(`${String(WENKU_SHEET_TITLE_SP)}px`);
    expect(title.style.lineHeight).toBe(`${String(WENKU_SHEET_TITLE_LINE_SP)}px`);
    expect(title.style.letterSpacing).toBe(`${String(WENKU_SHEET_TITLE_LETTER_SPACING_SP)}px`);
    expect(title.style.fontWeight).toBe(String(WENKU_SHEET_TITLE_WEIGHT));
    // AppFonts.Default = Noto Sans SC（Type.kt 每个槽位都写了 fontFamily = AppFonts.Default）
    expect(title.style.fontFamily).toBe('var(--font-sans)');
  });

  it('WenkuActionSheet：关闭键 48 盒 / 22 glyph；dismissEnabled=false 时 .35 + disabled', () => {
    act(() => {
      root.render(<WenkuActionSheet title="面板" onDismiss={() => {}} />);
    });
    const close = container.querySelector('[data-testid="wenku-action-sheet-close"]') as HTMLElement;
    expect(close.style.width).toBe(`${String(WENKU_SHEET_CLOSE_SIZE_PX)}px`);
    expect(close.style.height).toBe(`${String(WENKU_SHEET_CLOSE_SIZE_PX)}px`);
    const glyph = close.querySelector('svg.wenku-icon') as SVGElement;
    expect(glyph.style.width).toBe(`${String(WENKU_SHEET_CLOSE_GLYPH_PX)}px`);

    act(() => {
      root.render(<WenkuActionSheet title="面板" onDismiss={() => {}} dismissEnabled={false} />);
    });
    const locked = container.querySelector('[data-testid="wenku-action-sheet-close"]') as HTMLButtonElement;
    expect(locked.disabled).toBe(true);
    expect(locked.style.color).toContain(String(WENKU_SHEET_CLOSE_DISABLED_ALPHA));
  });

  it('WenkuActionSheet：遮罩 = black@.16，入场 420ms / 退场 320ms', () => {
    act(() => {
      root.render(<WenkuActionSheet title="面板" onDismiss={() => {}} />);
    });
    const scrim = container.querySelector('[data-testid="wenku-action-sheet-scrim"]') as HTMLElement;
    expect(scrim.style.background).toBe(`rgba(0, 0, 0, ${String(WENKU_SHEET_BARRIER_ALPHA)})`);
    const panel = container.querySelector('.wenku-sheet') as HTMLElement;
    expect(panel.style.transition).toBe(WENKU_SHEET_ENTER_TRANSITION);
    expect(container.querySelector('.wenku-sheet-layer')?.getAttribute('data-wenku-sheet-phase')).toBe('enter');
  });

  it('WenkuActionSheet：拖动 < 面板高 × .24 ⇒ 回弹 0 并换 restore 曲线；> 阈值 ⇒ 收起', () => {
    // jsdom 里 getBoundingClientRect().height 恒为 0，这里改成 400 让阈值可算（400 × .24 = 96）
    const original = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function rect(this: HTMLElement) {
      return {
        x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 400,
        width: 375, height: 400, toJSON: () => ({}),
      } as DOMRect;
    };
    /** jsdom 的事件 `timeStamp` 不可写：手动钉死，才能构造「慢拖」与「快甩」两档速度。 */
    const pointer = (type: string, clientY: number, stamp: number): Event => {
      const event = new MouseEvent(type, { bubbles: true, clientY });
      Object.defineProperty(event, 'timeStamp', { value: stamp });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      return event;
    };
    try {
      const dismissed: number[] = [];
      act(() => {
        root.render(
          <WenkuActionSheet
            title="面板"
            onDismiss={() => {
              dismissed.push(1);
            }}
          />,
        );
      });
      const grabber = container.querySelector('[data-testid="wenku-action-sheet-grabber"]') as HTMLElement;
      const layer = container.querySelector('.wenku-sheet-layer') as HTMLElement;

      // ① 慢拖 40px（< 96）：100px/s < 550 ⇒ 回弹
      act(() => {
        grabber.dispatchEvent(pointer('pointerdown', 100, 1000));
        grabber.dispatchEvent(pointer('pointermove', 140, 1400));
        grabber.dispatchEvent(pointer('pointerup', 140, 1400));
      });
      expect(layer.style.getPropertyValue('--wenku-sheet-drag')).toBe('0px');
      expect(layer.getAttribute('data-wenku-sheet-phase')).toBe('restore');
      expect(dismissed).toHaveLength(0);

      // ② 快甩 40px（> 550px/s）⇒ 收起；退场 320ms 后才回调
      act(() => {
        grabber.dispatchEvent(pointer('pointerdown', 100, 2000));
        grabber.dispatchEvent(pointer('pointermove', 140, 2020));
        grabber.dispatchEvent(pointer('pointerup', 140, 2020));
      });
      expect(layer.getAttribute('data-wenku-sheet-phase')).toBe('exit');
      expect(layer.getAttribute('data-wenku-open')).toBe('false');
    } finally {
      HTMLElement.prototype.getBoundingClientRect = original;
    }
  });
});
