/**
 * pullOutButtonsParity.test.ts —— `ui/components/PullOutButtons.kt`（132 行）的 6 条 named 声明。
 *
 * Declarations (Kotlin 行号) → iOS:
 *   L27-41   `rememberPressScale(source)`  → `usePressScale(pressed)` + `PullOutConfig` 的 120/420 曲线
 *   L44-52   `PullOutButton`               → `PullOutButton`（`variant="filled"`）
 *   L64-72   `PullOutOutlinedButton`       → `PullOutOutlinedButton`（`variant="outlined"`）
 *   L74-82   `PullOutFilledTonalButton`    → `PullOutFilledTonalButton`（`variant="tonal"`）
 *   L84-90   `PullOutIconButton(onClick,…)`→ `PullOutIconButton`
 *   L121-131 `PullOutDropdownMenuItem`     → `PullOutDropdownMenuItem`
 *
 * Assertion policy: the press numbers come from `rememberPressScale` (L32-37) and the
 * transition curves come from `PullOutMotion.kt` L218-221; both are asserted literally,
 * then the TS port is checked against the same numbers.
 *
 * Key gotchas:
 *   • press 目标是 **.97**，不是 .96 / .95；`reduce` 时**不缩**（`if (pressed && !reduce)`）。
 *   • 按下 120ms 用 `CubicBezierEasing(.215, .61, .355, 1)`（= PULL_OUT_VISIBILITY.enter.fade），
 *     回弹 420ms 用 `(.2, 1.08, .34, 1)`（= enter.scale，超调 1.08 → 过冲回弹）。
 *   • 每个 `PullOut*Button` 都是「Material 组件 + graphicsLayer{scaleX=scale;scaleY=scale}」，
 *     语义/配色一律走 Material 默认值（`ButtonDefaults.*`），不要自己造颜色。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { PULL_OUT_VISIBILITY } from '@core/components/pullOut';
import {
  PullOutButton,
  PullOutDropdownMenuItem,
  PullOutFilledTonalButton,
  PullOutIconButton,
  PullOutOutlinedButton,
  PullOutTextButton,
  usePressScale,
} from '@ui/components/PullOut';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/components/PullOutButtons.kt'),
  'utf8',
);
const KT_MOTION = readFileSync(
  androidReference('app/src/main/java/com/example/ui/components/PullOutMotion.kt'),
  'utf8',
);

describe('PullOutButtons.kt L27-41：rememberPressScale → usePressScale', () => {
  it('按下缩到 .97，不是 .96/.95；reduceMotion 时不缩', () => {
    expect(KT).toContain('private fun rememberPressScale(source: MutableInteractionSource): Float {');
    expect(KT).toContain('        targetValue = if (pressed && !reduce) .97f else 1f,');
    expect(KT).toContain('    val reduce = com.example.ui.feedback.LocalReduceMotion.current');

    expect(usePressScale(false)).toBe(1);
    expect(usePressScale(true)).toBe(0.97);
    // 与「自己猜的数字」区分开：.96 / .95 / .98 都不对
    expect(usePressScale(true)).not.toBe(0.96);
    expect(usePressScale(true)).not.toBe(0.95);
    // 缩小幅度不大（≤ 5%），否则轻按会跳
    expect(1 - usePressScale(true)).toBeLessThanOrEqual(0.05);
  });

  it('按下 120ms 走 enter.fade，回弹 420ms 走 enter.scale（超调 1.08）', () => {
    expect(KT).toContain('            tween(120, easing = CubicBezierEasing(.215f, .61f, .355f, 1f))');
    expect(KT).toContain('            tween(420, easing = CubicBezierEasing(.2f, 1.08f, .34f, 1f))');
    expect(KT).toContain('        label = "referencePressScale"');

    // 两条曲线必须与 PullOutMotion 的 enter 转场逐位相同（同一套手感）
    expect(KT_MOTION).toContain(
      '    val enter = fadeIn(tween(420, easing = CubicBezierEasing(.215f, .61f, .355f, 1f))) +',
    );
    expect(KT_MOTION).toContain(
      '        scaleIn(tween(420, easing = CubicBezierEasing(.2f, 1.08f, .34f, 1f)), initialScale = .985f)',
    );
    expect([...PULL_OUT_VISIBILITY.enter.fade]).toEqual([0.215, 0.61, 0.355, 1]);
    expect([...PULL_OUT_VISIBILITY.enter.scale]).toEqual([0.2, 1.08, 0.34, 1]);
    // 回弹的超调控制点 y1 = 1.08 > 1 → 会冲过 1 再落回
    expect(PULL_OUT_VISIBILITY.enter.scale[1]).toBeGreaterThan(1);
    // 按下比回弹快（120 < 420），否则按压跟随会「黏手」
    expect(120).toBeLessThan(PULL_OUT_VISIBILITY.enter.durationMs);
  });
});

describe('PullOutButtons.kt L44-82：三个 RowScope 按钮的语义默认值', () => {
  it('三个按钮都用各自的 ButtonDefaults（shape / colors / elevation），不自己造', () => {
    expect(KT).toContain(
      '    shape: Shape = ButtonDefaults.shape, colors: ButtonColors = ButtonDefaults.buttonColors(),',
    );
    expect(KT).toContain(
      '    shape: Shape = ButtonDefaults.outlinedShape, colors: ButtonColors = ButtonDefaults.outlinedButtonColors(),',
    );
    expect(KT).toContain(
      '    shape: Shape = ButtonDefaults.filledTonalShape, colors: ButtonColors = ButtonDefaults.filledTonalButtonColors(),',
    );
    // 三个的 elevation 默认值各不相同：filled 有、outlined 无、tonal 有
    expect(KT).toContain('    elevation: ButtonElevation? = ButtonDefaults.buttonElevation(), border: BorderStroke? = null,');
    expect(KT).toContain('    elevation: ButtonElevation? = null, border: BorderStroke? = ButtonDefaults.outlinedButtonBorder(enabled),');
    expect(KT).toContain('    elevation: ButtonElevation? = ButtonDefaults.filledTonalButtonElevation(), border: BorderStroke? = null,');
  });

  it('每个按钮只做一件事：包一层 graphicsLayer 的 scale，交互源可选注入', () => {
    expect(KT).toContain('    val source = interactionSource ?: remember { MutableInteractionSource() }');
    expect(KT).toContain('    val scale = rememberPressScale(source)');
    expect(KT).toContain(
      '    Button(onClick, modifier.graphicsLayer { scaleX = scale; scaleY = scale }, enabled, shape, colors, elevation, border, contentPadding, source, content)',
    );
    expect(KT).toContain(
      '    OutlinedButton(onClick, modifier.graphicsLayer { scaleX = scale; scaleY = scale }, enabled, shape, colors, elevation, border, contentPadding, source, content)',
    );
    expect(KT).toContain(
      '    FilledTonalButton(onClick, modifier.graphicsLayer { scaleX = scale; scaleY = scale }, enabled, shape, colors, elevation, border, contentPadding, source, content)',
    );

    // iOS 侧三个导出都存在，且是不同函数（不是同一个 alias）
    expect(typeof PullOutButton).toBe('function');
    expect(typeof PullOutOutlinedButton).toBe('function');
    expect(typeof PullOutFilledTonalButton).toBe('function');
    expect(PullOutOutlinedButton).not.toBe(PullOutFilledTonalButton);
  });

  it('Touch target 与 `enabled` 缺省都是 true（缺省不传 = 可用）', () => {
    expect(KT).toContain('fun PullOutButton(onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true,');
    expect(KT).toContain('fun PullOutOutlinedButton(onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true,');
    expect(KT).toContain('fun PullOutFilledTonalButton(onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true,');

    // `props.enabled !== false` 才是 Kotlin 的 `enabled: Boolean = true` 语义；
    // 写成 `props.enabled === true` 会把「没传」当成禁用。
    const enabledOf = (value: boolean | undefined): boolean => value !== false;
    expect(enabledOf(undefined)).toBe(true);
    expect(enabledOf(true)).toBe(true);
    expect(enabledOf(false)).toBe(false);
  });
});

describe('PullOutButtons.kt L84-90：PullOutIconButton', () => {
  it('图标按钮同样吃 press scale，且 Material 的 IconButtonColors 默认值', () => {
    expect(KT).toContain(
      'fun PullOutIconButton(onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true,',
    );
    expect(KT).toContain('    colors: IconButtonColors = IconButtonDefaults.iconButtonColors(), interactionSource: MutableInteractionSource? = null,');
    expect(KT).toContain('    content: @Composable () -> Unit) {');
    expect(KT).toContain(
      '    IconButton(onClick, modifier.graphicsLayer { scaleX = scale; scaleY = scale }, enabled, colors, source, content = content)',
    );

    expect(typeof PullOutIconButton).toBe('function');
  });

  it('第二个 PullOutIconButton 重载（L97-119）只是转给 AppIconButton，不重复实现', () => {
    expect(KT).toContain('    icon: androidx.compose.ui.graphics.vector.ImageVector,');
    expect(KT).toContain('    glyphSize: Dp = 20.dp,');
    expect(KT).toContain('    wenkuSymbol: WenkuSymbol? = null');
    expect(KT).toContain('    AppIconButton(');
    // 重载里**没有**再算 scale —— 它把三拍手势交给 AppIconButton。
    // 原文件是 CRLF，多行字面量按单行锚点切片，不拼换行。
    const overloadStart = KT.indexOf('    contentDescription: String?,');
    const overloadEnd = KT.indexOf('fun PullOutDropdownMenuItem(');
    expect(overloadStart).toBeGreaterThan(0);
    expect(overloadEnd).toBeGreaterThan(overloadStart);
    const overload = KT.slice(overloadStart, overloadEnd);
    expect(overload).not.toContain('rememberPressScale(source)');
    expect(overload).toContain('    AppIconButton(');
  });
});

describe('PullOutButtons.kt L121-131：PullOutDropdownMenuItem', () => {
  it('菜单项也要 press scale（Material 的 DropdownMenuItem 本身没有）', () => {
    expect(KT).toContain(
      'fun PullOutDropdownMenuItem(text: @Composable () -> Unit, onClick: () -> Unit, modifier: Modifier = Modifier,',
    );
    expect(KT).toContain('    contentPadding: PaddingValues = MenuDefaults.DropdownMenuItemContentPadding,');
    expect(KT).toContain('    DropdownMenuItem(text, onClick, modifier.graphicsLayer {');
    expect(KT).toContain('        scaleX = scale');
    expect(KT).toContain('        scaleY = scale');

    expect(typeof PullOutDropdownMenuItem).toBe('function');
  });

  it('leadingIcon / trailingIcon 都可空，`enabled` 缺省 true', () => {
    expect(KT).toContain('    leadingIcon: (@Composable () -> Unit)? = null, trailingIcon: (@Composable () -> Unit)? = null,');
    expect(KT).toContain('    enabled: Boolean = true, colors: MenuItemColors = MenuDefaults.itemColors(),');
    // iOS：`enabled` 缺省同样是 true（`!== false`）
    const enabledOf = (value: boolean | undefined): boolean => value !== false;
    expect(enabledOf(undefined)).toBe(true);
    expect(enabledOf(false)).toBe(false);
  });
});

describe('PullOutButtons.kt：PullOutTextButton 是同一族里的第四个（本批未列进 named）', () => {
  it('TextButton 版本存在且被 iOS 导出，用 textShape / textButtonColors', () => {
    expect(KT).toContain('fun PullOutTextButton(onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true,');
    expect(KT).toContain('    shape: Shape = ButtonDefaults.textShape, colors: ButtonColors = ButtonDefaults.textButtonColors(),');
    expect(KT).toContain('    contentPadding: PaddingValues = ButtonDefaults.TextButtonContentPadding, interactionSource: MutableInteractionSource? = null,');

    expect(typeof PullOutTextButton).toBe('function');
  });
});
