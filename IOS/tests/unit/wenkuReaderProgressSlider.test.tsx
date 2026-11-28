/**
 * wenkuReaderProgressSlider.test.tsx —— 共享原语 `WenkuReaderProgressSlider` 的自测。
 *
 * 权威原文：`ui/wenku/WenkuMotion.kt` L493-525（Android 只读 `novel-reader@a9c3baa4`，
 * 经 `tests/helpers/androidReference()` 读取）：
 * ```kotlin
 * internal fun WenkuReaderProgressSlider(
 *     value, label, format, tint, onValueChange, onCommit,
 *     modifier, valueRange = 0f..1f, enabled = true, reverse = false
 * ) { Slider(value = value.coerceIn(valueRange), …, colors = SliderDefaults.colors(
 *         thumbColor = tint, activeTrackColor = tint, inactiveTrackColor = tint.copy(alpha = .20f)))
 *     // semantics { contentDescription = label; stateDescription = format(value) }
 * }
 * ```
 *
 * 覆盖面（每个 Kotlin 形参都有对应断言）：
 *   ① `value` / `valueRange` —— 钳制（上溢 / 下溢 / NaN / 自定义值域刻度换算）；
 *   ② `label` → `aria-label`、`format` → `aria-valuetext`（进的是**钳制后**的值）；
 *   ③ `enabled = false` —— 指针 / 输入 / 键盘三条路径全不响应，`input.disabled` 为真；
 *   ④ `onValueChange`（拖拽预览）与 `onCommit`（松手 / 取消 / 失焦）严格分离，
 *      非拖拽的输入（点轨道）即时提交；
 *   ⑤ 键盘方向键按值域跨度的 1% 步进并立即提交（Kotlin `onValueChangeFinished`）；
 *   ⑥ `tint` → `currentColor`（拇指/已完成实色、未完成 20% 由样式表 `color-mix` 承担）、
 *      `reverse` → `dir="rtl"`、`modifier` → className/style。
 */
import { act } from 'react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  WENKU_READER_SLIDER_INACTIVE_ALPHA,
  WENKU_READER_SLIDER_TICKS,
  WenkuReaderProgressSlider,
  clampSliderValue,
  sliderFraction,
  sliderValueAtFraction,
  type WenkuReaderProgressRange,
  type WenkuReaderProgressSliderProps,
} from '@ui/components/wenku/WenkuReaderProgressSlider';
import {
  WENKU_READER_SLIDER_DEFAULT_RANGE,
  WenkuReaderProgressSlider as WenkuReaderProgressSliderFromBarrel,
} from '@ui/components/wenku';
import { androidReference } from '../helpers/androidReference';

const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };

let host: HTMLDivElement;
let root: Root;

/** Kotlin `format = { "${(it * 100).roundToInt()}%" }`（本文件用的夹具格式化器）。 */
function percent(value: number): string {
  return `${String(Math.round(value * 100))}%`;
}

/**
 * `vi.fn()` 不带泛型会推导成 `Mock<Procedure | Constructable>`，赋给具体回调签名会报
 * TS2322；本仓既有用法（`comicChaptersRightColumnOrder.test.tsx:117`）同样是显式给签名。
 */
interface Harness {
  readonly props: WenkuReaderProgressSliderProps;
  readonly onValueChange: ReturnType<typeof vi.fn<(value: number) => void>>;
  readonly onCommit: ReturnType<typeof vi.fn<() => void>>;
  readonly format: ReturnType<typeof vi.fn<(value: number) => string>>;
}

type Overrides = Partial<Omit<WenkuReaderProgressSliderProps, 'data-testid'>>;

function render(overrides: Overrides = {}): Harness {
  const onValueChange = vi.fn<(value: number) => void>();
  const onCommit = vi.fn<() => void>();
  const format = vi.fn<(value: number) => string>(percent);
  const props: WenkuReaderProgressSliderProps = {
    value: 0.5,
    label: '本章进度',
    format,
    onValueChange,
    onCommit,
    ...overrides,
    'data-testid': 'slider',
  };
  act(() => {
    root.render(<WenkuReaderProgressSlider {...props} />);
  });
  return { props, onValueChange, onCommit, format };
}

function input(): HTMLInputElement {
  const node = host.querySelector<HTMLInputElement>('[data-testid="slider"] input');
  if (node === null) throw new Error('找不到进度滑杆 input');
  return node;
}

function track(): HTMLElement {
  const node = host.querySelector<HTMLElement>('[data-testid="slider"]');
  if (node === null) throw new Error('找不到进度滑杆容器');
  return node;
}

/** React 的 `onChange` 走原生 `input` 事件 + 值追踪器，必须用原型 setter 绕过去。 */
function setValue(target: HTMLInputElement, value: number): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  if (setter === undefined) throw new Error('拿不到 input.value 的原生 setter');
  setter.call(target, String(value));
  target.dispatchEvent(new Event('input', { bubbles: true }));
}

/**
 * jsdom 没有 `PointerEvent` 构造器（与 `comicChapterEdgeGestureWindowLeak.test.tsx` 同一做法）：
 * 拿 `MouseEvent` 兜住，再把 React 读得到的 `isPrimary` 定义上去。
 */
function pointer(
  target: HTMLElement,
  type: 'pointerdown' | 'pointerup' | 'pointercancel',
  isPrimary = true,
): void {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 });
  Object.defineProperty(event, 'isPrimary', { value: isPrimary });
  Object.defineProperty(event, 'pointerType', { value: 'mouse' });
  act(() => {
    target.dispatchEvent(event);
  });
}

function key(target: HTMLElement, name: string): void {
  act(() => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));
  });
}

/** React 17 起 `onBlur` 挂的是 `focusout`（冒泡）。 */
function blur(target: HTMLElement): void {
  act(() => {
    target.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  });
}

beforeEach(() => {
  flags.IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  host.remove();
  flags.IS_REACT_ACT_ENVIRONMENT = false;
});

describe('① `value` / `valueRange`：`value.coerceIn(valueRange)`（L509）', () => {
  it('上溢 / 下溢都被钳到值域两端，刻度与 ARIA 数值一致', () => {
    render({ value: 1.4 });
    expect(input().value).toBe(String(WENKU_READER_SLIDER_TICKS));
    expect(input().getAttribute('aria-valuenow')).toBe('1');
    expect(input().getAttribute('aria-valuetext')).toBe('100%');

    render({ value: -0.5 });
    expect(input().value).toBe('0');
    expect(input().getAttribute('aria-valuenow')).toBe('0');
    expect(input().getAttribute('aria-valuetext')).toBe('0%');
  });

  it('自定义值域：`{ start: 2, end: 4 }` 的 3 落在正中，ARIA 给出真实值域而不是刻度', () => {
    const range: WenkuReaderProgressRange = { start: 2, end: 4 };
    render({ value: 3, valueRange: range, format: vi.fn((v: number) => v.toFixed(1)) });
    expect(input().value).toBe('500');
    expect(input().getAttribute('aria-valuemin')).toBe('2');
    expect(input().getAttribute('aria-valuemax')).toBe('4');
    expect(input().getAttribute('aria-valuenow')).toBe('3');
    expect(input().getAttribute('aria-valuetext')).toBe('3.0');
    // 轨道位置按比例，与值域无关。
    expect(track().style.getPropertyValue('--rd-slider-position')).toBe('50%');
  });

  it('值域换算的纯函数：clamp / fraction / valueAt', () => {
    const range = WENKU_READER_SLIDER_DEFAULT_RANGE;
    expect(range).toEqual({ start: 0, end: 1 });
    expect(clampSliderValue(0.25, range)).toBe(0.25);
    expect(clampSliderValue(7, range)).toBe(1);
    expect(clampSliderValue(Number.NaN, range)).toBe(0);
    expect(sliderFraction(0.4, range)).toBeCloseTo(0.4, 10);
    expect(sliderFraction(9, range)).toBe(1);
    expect(sliderValueAtFraction(1.7, { start: 0, end: 10 })).toBe(10);
    expect(sliderValueAtFraction(0.25, { start: 0, end: 10 })).toBe(2.5);
    // 退化值域（span = 0）不产生 NaN。
    expect(sliderFraction(3, { start: 3, end: 3 })).toBe(0);
  });
});

describe('② 两个 ARIA 属性：`contentDescription = label` / `stateDescription = format(value)`', () => {
  it('`aria-label` 逐字等于 label，`aria-valuetext` 逐字等于 format(value)', () => {
    const harness = render({ value: 0.42, label: '本章进度' });
    expect(input().getAttribute('aria-label')).toBe('本章进度');
    expect(input().getAttribute('aria-valuetext')).toBe('42%');
    expect(harness.format).toHaveBeenCalledWith(0.42);
    // label 是成品串：组件不再二次 tr()。
    expect(track().textContent).toBe('');
  });

  it('format 收到的是**钳制后**的值（Kotlin 格式化的是原始入参，这里以可见位置为准）', () => {
    const harness = render({ value: 2.5 });
    expect(harness.format).toHaveBeenCalledWith(1);
    expect(input().getAttribute('aria-valuetext')).toBe('100%');
  });

  it('值与 format 随属性更新（受控组件）', () => {
    const harness = render({ value: 0.1 });
    expect(input().getAttribute('aria-valuetext')).toBe('10%');
    act(() => {
      root.render(
        <WenkuReaderProgressSlider
          value={0.9}
          label={harness.props.label}
          format={harness.props.format}
          onValueChange={harness.onValueChange}
          onCommit={harness.onCommit}
          data-testid="slider"
        />,
      );
    });
    expect(input().getAttribute('aria-valuetext')).toBe('90%');
    expect(input().value).toBe('900');
  });
});

describe('③ `enabled = false`：指针 / 输入 / 键盘全不响应（Kotlin `Slider(enabled = false)`）', () => {
  it('input 被禁用，三条输入路径都不发回调', () => {
    const harness = render({ enabled: false });
    expect(input().disabled).toBe(true);

    pointer(input(), 'pointerdown');
    act(() => {
      setValue(input(), 750);
    });
    key(input(), 'ArrowRight');
    pointer(input(), 'pointerup');

    expect(harness.onValueChange).not.toHaveBeenCalled();
    expect(harness.onCommit).not.toHaveBeenCalled();
  });

  it('`enabled` 省略时按 Kotlin 默认值 true 工作', () => {
    const harness = render();
    expect(input().disabled).toBe(false);
    pointer(input(), 'pointerdown');
    act(() => {
      setValue(input(), 250);
    });
    expect(harness.onValueChange).toHaveBeenCalledTimes(1);
  });
});

describe('④ 预览与提交分离（Kotlin `onValueChange` / `onValueChangeFinished` 的 KDoc）', () => {
  it('拖拽期间只发预览，松手才提交一次', () => {
    const harness = render({ value: 0.2 });
    pointer(input(), 'pointerdown');
    act(() => {
      setValue(input(), 750);
    });
    expect(harness.onValueChange).toHaveBeenCalledTimes(1);
    expect(harness.onValueChange).toHaveBeenLastCalledWith(0.75);
    expect(harness.onCommit).not.toHaveBeenCalled();

    act(() => {
      setValue(input(), 800);
    });
    expect(harness.onValueChange).toHaveBeenCalledTimes(2);
    expect(harness.onCommit).not.toHaveBeenCalled();

    pointer(input(), 'pointerup');
    expect(harness.onCommit).toHaveBeenCalledTimes(1);
  });

  it('非拖拽的输入（点轨道 / 程序化设值）先预览后立即提交', () => {
    const harness = render({ value: 0 });
    act(() => {
      setValue(input(), 500);
    });
    expect(harness.onValueChange).toHaveBeenLastCalledWith(0.5);
    expect(harness.onCommit).toHaveBeenCalledTimes(1);
  });

  it('pointercancel 提交并结束拖拽；之后的 pointerup 不再重复提交', () => {
    const harness = render();
    pointer(input(), 'pointerdown');
    act(() => {
      setValue(input(), 100);
    });
    pointer(input(), 'pointercancel');
    expect(harness.onCommit).toHaveBeenCalledTimes(1);
    pointer(input(), 'pointerup');
    expect(harness.onCommit).toHaveBeenCalledTimes(1);
  });

  it('拖拽中失焦提交；没有拖拽时的失焦不提交', () => {
    const harness = render();
    blur(input());
    expect(harness.onCommit).not.toHaveBeenCalled();

    pointer(input(), 'pointerdown');
    act(() => {
      setValue(input(), 300);
    });
    blur(input());
    expect(harness.onCommit).toHaveBeenCalledTimes(1);
  });

  it('次要指针（`isPrimary === false`）不开启拖拽 → 输入按「点轨道」即时提交', () => {
    const harness = render({ value: 0 });
    pointer(input(), 'pointerdown', false);
    act(() => {
      setValue(input(), 400);
    });
    expect(harness.onValueChange).toHaveBeenLastCalledWith(0.4);
    expect(harness.onCommit).toHaveBeenCalledTimes(1);
  });
});

describe('⑤ 键盘步进：跨度的 1%，改值后立即提交', () => {
  it('Right / Up 加一步，Left / Down 减一步，0..1 值域下步长 0.01', () => {
    const harness = render({ value: 0.5 });
    key(input(), 'ArrowRight');
    expect(harness.onValueChange).toHaveBeenLastCalledWith(0.51);
    expect(harness.onCommit).toHaveBeenCalledTimes(1);

    key(input(), 'ArrowUp');
    expect(harness.onValueChange).toHaveBeenLastCalledWith(0.51);

    key(input(), 'ArrowLeft');
    expect(harness.onValueChange).toHaveBeenLastCalledWith(0.49);

    key(input(), 'ArrowDown');
    expect(harness.onValueChange).toHaveBeenLastCalledWith(0.49);
    expect(harness.onCommit).toHaveBeenCalledTimes(4);
  });

  it('步长跟随值域跨度（0..10 → 0.1），并在两端钳制', () => {
    const harness = render({ value: 0, valueRange: { start: 0, end: 10 } });
    key(input(), 'ArrowRight');
    expect(harness.onValueChange).toHaveBeenLastCalledWith(0.1);

    const top = render({ value: 10, valueRange: { start: 0, end: 10 } });
    key(input(), 'ArrowRight');
    expect(top.onValueChange).toHaveBeenLastCalledWith(10);
  });

  it('其它按键不拦截、不提交', () => {
    const harness = render();
    key(input(), 'Tab');
    key(input(), 'Home');
    expect(harness.onValueChange).not.toHaveBeenCalled();
    expect(harness.onCommit).not.toHaveBeenCalled();
  });
});

describe('⑥ `tint` / `reverse` / `modifier` 的 DOM 投影', () => {
  it('tint → 容器 `color`（拇指与已完成轨道走 currentColor），未完成轨道 = 同色 20%', () => {
    render({ tint: 'var(--wenku-ink, #161613)' });
    expect(track().style.color).toBe('var(--wenku-ink, #161613)');

    // 未完成轨道的 20% 由 `reader.css` 的 `color-mix(currentColor 20%)` 承担，
    // 常量与 Kotlin `tint.copy(alpha = .20f)` 同值。
    expect(WENKU_READER_SLIDER_INACTIVE_ALPHA).toBe(0.2);
    const css = readFileSync(
      path.resolve(import.meta.dirname, '../../src/styles/reader.css'),
      'utf8',
    );
    expect(css).toContain('background: color-mix(in srgb, currentColor 20%, transparent);');
    expect(css).toContain('.rd-chapter-slider-active {');
    expect(css).toContain('background: currentColor;');
  });

  it('不给 tint 时不吃 `color`（沿用宿主的 currentColor，与 Kotlin 必传 tint 的等价默认）', () => {
    render();
    expect(track().style.color).toBe('');
  });

  it('`reverse` → `dir="rtl"`（Kotlin `LocalLayoutDirection.Rtl`）', () => {
    render({ reverse: true });
    expect(track().getAttribute('dir')).toBe('rtl');
    render();
    expect(track().getAttribute('dir')).toBe('ltr');
  });

  it('`modifier` → className / style 合并，且 style 覆盖默认变量', () => {
    render({ className: 'reader-online-slider', style: { height: '40px' } });
    expect(track().classList.contains('rd-chapter-slider')).toBe(true);
    expect(track().classList.contains('reader-online-slider')).toBe(true);
    expect(track().style.height).toBe('40px');
  });

  it('刻度分辨率：整个值域 1000 份（对外仍是浮点值）', () => {
    render({ value: 0.333 });
    expect(input().min).toBe('0');
    expect(input().max).toBe(String(WENKU_READER_SLIDER_TICKS));
    expect(input().step).toBe('1');
    expect(input().value).toBe('333');
  });
});

describe('⑦ Kotlin 原文锚点：形参表与共享出口', () => {
  it('Kotlin 原语仍是这十个形参 + 三个颜色实参', () => {
    const motion = readFileSync(
      androidReference('app/src/main/java/com/example/ui/wenku/WenkuMotion.kt'),
      'utf8',
    );
    const start = motion.indexOf('internal fun WenkuReaderProgressSlider(');
    expect(start).toBeGreaterThan(-1);
    const body = motion.slice(start, motion.indexOf('\n}\n', start)).replace(/\s+/g, '');
    expect(body).toContain('value:Float,');
    expect(body).toContain('label:String,');
    expect(body).toContain('format:(Float)->String,');
    expect(body).toContain('tint:Color,');
    expect(body).toContain('onValueChange:(Float)->Unit,');
    expect(body).toContain('onCommit:()->Unit,');
    expect(body).toContain('modifier:Modifier=Modifier,');
    expect(body).toContain('valueRange:ClosedFloatingPointRange<Float>=0f..1f,');
    expect(body).toContain('enabled:Boolean=true,');
    expect(body).toContain('reverse:Boolean=false');
    expect(body).toContain('contentDescription=label');
    expect(body).toContain('stateDescription=format(value)');
    expect(body).toContain('onValueChangeFinished=onCommit');
    expect(body).toContain('inactiveTrackColor=tint.copy(alpha=.20f)');
  });

  it('共享出口：桶文件与文件路径导出的是同一个组件', () => {
    expect(WenkuReaderProgressSliderFromBarrel).toBe(WenkuReaderProgressSlider);
  });
});
