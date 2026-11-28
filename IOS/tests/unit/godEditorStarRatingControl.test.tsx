/**
 * godEditorStarRatingControl.test.tsx —— C 项：评分控件的半星粒度、点按 vs 拖动语义、
 * 无障碍标签。
 *
 * 逐条对着 `god/GodStarRating.kt`（经 `tests/helpers/androidReference()` 读取）：
 *
 *   | # | 问题 | Kotlin 锚点 | 语义 |
 *   |---|---|---|---|
 *   | C1 | 半星粒度 | `:52-58` `GOD_RATING_MIN = 0.5f` / `MAX = 5f` / `STEP = 0.5f`、`coerceRating()` = `round(this/0.5)*0.5` 再 `coerceIn(0.5, 5)`；`:138` `filled = (rating - (i-1)).coerceIn(0f, 1f)` | 每颗星可只填左半 ⇒ 视觉与取值都是 0.5 步进 |
 *   | C2 | 点按 | `:115-119` `detectTapGestures { offset -> commit(((offset.x / w) * 5f).coerceIn(MIN, MAX)) }` | 按下→抬起、位移未过 slop ⇒ 抬指一次性提交 |
 *   | C3 | 拖动 | `:121-134` `detectHorizontalDragGestures { change, _ -> commit(((change.position.x / w) * 5f)…) }` | **只有横向**越过 slop 才逐帧提交；纵向不消费（交给外层滚动），且抬起不再补一次「点按」 |
 *   | C4 | 无障碍 | `:85-104` `commit()` 的触觉去重；控件本身在 Compose 里是裸 Canvas（无 semantics），端口用 `role="slider"` + `aria-valuenow/valuetext` 表达同一个值 | 标签必须随值变化且走词表（`"评分" → "Rating"`，Strings.kt:2655） |
 *
 * 端口侧真实组件：`GodStarRatingEditable`（可编辑）、`GodStarsReadonly`（只读，榜单用）。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  clampRating,
  godRatingFromX,
  godSparkParticles,
  godStarFill,
  godStarIsHalfFilled,
  godStarScaleTarget,
} from '@core/god/godReaderBinding';
import { GOD_RATING_MAX, GOD_RATING_MIN, GOD_RATING_STEP } from '@core/god/godTypes';
import { AppLanguage, setAppLanguage } from '@core/i18n';
import {
  GodStarRatingEditable,
  GOD_RATE_TOUCH_SLOP_PX,
} from '@ui/components/god/GodStarRatingEditable';
import { GodStarsReadonly } from '@ui/components/god/GodRankingShared';

import { androidReference } from '../helpers/androidReference';

const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');
const CSS = readFileSync(path.join(REPO_ROOT, 'src/styles/god.css'), 'utf8');

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/god/GodStarRating.kt'),
  'utf8',
);

const STAR_SIZE = 34;
const STAR_GAP = 6;
/** 5 颗 34px + 4 道 6px 间隙 = 194px —— 换算分母（Kotlin 的 `size.width`）。 */
const ROW_WIDTH = STAR_SIZE * 5 + STAR_GAP * 4;

let container: HTMLDivElement;
let root: Root;

const captures = new Set<number>();

/** jsdom 没有布局引擎：手写行宽与指针捕获。 */
function installGeometry(): void {
  const rect = {
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: ROW_WIDTH,
    bottom: STAR_SIZE,
    width: ROW_WIDTH,
    height: STAR_SIZE,
    toJSON: () => ({}),
  } as DOMRect;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(rect);
  (Element.prototype as unknown as { setPointerCapture: (id: number) => void }).setPointerCapture =
    (id: number) => {
      captures.add(id);
    };
  (Element.prototype as unknown as { releasePointerCapture: (id: number) => void }).releasePointerCapture =
    (id: number) => {
      captures.delete(id);
    };
  (Element.prototype as unknown as { hasPointerCapture: (id: number) => boolean }).hasPointerCapture =
    (id: number) => captures.has(id);
}

function render(next: number, props: Record<string, unknown> = {}): void {
  act(() => {
    root.render(
      <GodStarRatingEditable
        rating={next}
        onRatingChange={(value) => {
          render(value, props);
        }}
        {...props}
      />,
    );
  });
}

function slider(): HTMLElement | null {
  return container.querySelector<HTMLElement>('[role="slider"]');
}

function pointer(type: string, clientX: number, clientY = 10, pointerId = 1): PointerEvent {
  return new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX,
    clientY,
    pointerId,
    pointerType: 'touch',
    isPrimary: true,
    button: 0,
  });
}

function gesture(steps: Array<[string, number, number?]>, pointerId = 1): void {
  act(() => {
    for (const [type, x, y] of steps) {
      slider()?.dispatchEvent(pointer(type, x, y ?? 10, pointerId));
    }
  });
}

/** 每次手势前清掉捕获状态（真实浏览器里 pointerup 也会释放）。 */
function resetCapture(): void {
  captures.clear();
}

beforeEach(() => {
  flags.IS_REACT_ACT_ENVIRONMENT = true;
  setAppLanguage(AppLanguage.ZH);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  installGeometry();
  resetCapture();
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  flags.IS_REACT_ACT_ENVIRONMENT = false;
  setAppLanguage(AppLanguage.ZH);
  vi.restoreAllMocks();
});

/* ══════════════ C1：半星粒度 ══════════════ */

describe('C1：0.5 步进（含半星的视觉与取值）', () => {
  it('Kotlin 原文的三个常量与取整公式', () => {
    expect(KT).toContain('const val GOD_RATING_MIN = 0.5f');
    expect(KT).toContain('const val GOD_RATING_MAX = 5f');
    expect(KT).toContain('const val GOD_RATING_STEP = 0.5f');
    expect(KT).toContain('((this / GOD_RATING_STEP).roundToInt() * GOD_RATING_STEP)');
    expect(KT).toContain('.coerceIn(GOD_RATING_MIN, GOD_RATING_MAX)');
    expect([GOD_RATING_MIN, GOD_RATING_MAX, GOD_RATING_STEP]).toEqual([0.5, 5, 0.5]);
  });

  it('任意输入都落到 0.5 的整数倍，且域是 [0.5, 5]（不允许 0 分）', () => {
    for (const raw of [-3, 0, 0.1, 0.24, 0.26, 0.49, 0.51, 1.2, 2.25, 2.75, 4.9, 5.4, 99]) {
      const value = clampRating(raw);
      expect(Number.isInteger(value * 2)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(0.5);
      expect(value).toBeLessThanOrEqual(5);
    }
    // 逐值对拍 Kotlin `roundToInt` 的 .5 上取整（Kotlin roundToInt 是 HALF_UP）
    expect(clampRating(2.25)).toBe(2.5);
    expect(clampRating(2.24)).toBe(2);
    expect(clampRating(0)).toBe(0.5);
  });

  it('第 i 颗星的填充比例 0..1，0 < filled < 1 即半星', () => {
    expect(KT).toContain('val filled = (rating - (i - 1)).coerceIn(0f, 1f)');
    expect(godStarFill(3.5, 4)).toBe(0.5);
    expect(godStarIsHalfFilled(3.5, 4)).toBe(true);
    expect(godStarFill(3.5, 3)).toBe(1);
    expect(godStarIsHalfFilled(3.5, 3)).toBe(false);
    expect(godStarFill(0.5, 1)).toBe(0.5);
    expect(godStarFill(0.5, 2)).toBe(0);
    // 点亮 / 未点亮的缩放目标（L185）
    expect(godStarScaleTarget(0.5)).toBe(1);
    expect(godStarScaleTarget(0)).toBe(0.82);
  });

  it('真实组件：评分 3.5 时第 4 颗星的金色被裁到一半', () => {
    render(3.5);
    const stars = Array.from(container.querySelectorAll('.god-rate-star'));
    expect(stars).toHaveLength(5);
    const clipWidths = stars.map((star) => {
      const rect = star.querySelector('clipPath rect');
      return rect === null ? null : Number(rect.getAttribute('width'));
    });
    // 前三颗整亮、第四颗半亮、第五颗不亮（无 clipPath）
    expect(clipWidths[0]).toBe(STAR_SIZE);
    expect(clipWidths[1]).toBe(STAR_SIZE);
    expect(clipWidths[2]).toBe(STAR_SIZE);
    expect(clipWidths[3]).toBe(STAR_SIZE / 2);
    expect(clipWidths[4]).toBeNull();
  });

  it('金屑只从**整星**上撒（`sparkKey = if (filled >= 1f) sparkKey else -1`）', async () => {
    expect(KT).toContain('sparkKey = if (filled >= 1f) sparkKey else -1');
    render(2.5);
    // 先让评分变化一次，sparkKey 才会自增
    gesture([
      ['pointerdown', 40],
      ['pointerup', 40],
    ]);
    // 纯函数侧：progress 越界不画
    expect(godSparkParticles(0, STAR_SIZE)).toEqual([]);
    expect(godSparkParticles(1, STAR_SIZE)).toEqual([]);
    expect(godSparkParticles(0.5, STAR_SIZE)).toHaveLength(6);
  });
});

/* ══════════════ C2：点按 ══════════════ */

describe('C2：点按 = 抬指一次性提交（x/width*5）', () => {
  it('Kotlin 原文：tap 与 drag 用同一换算，两处各写一遍', () => {
    expect(KT).toContain('commit(((offset.x / w) * 5f).coerceIn(GOD_RATING_MIN, GOD_RATING_MAX))');
    expect(KT).toContain('commit(((change.position.x / w) * 5f).coerceIn(GOD_RATING_MIN, GOD_RATING_MAX))');
    expect(KT).toContain('if (!enabled) return@pointerInput');
    expect(KT).toContain('if (w <= 0f) return@detectTapGestures');
  });

  it('换算函数：宽 194 时 0/半/满的落点', () => {
    // Kotlin `commit(((x / w) * 5f).coerceIn(GOD_RATING_MIN, GOD_RATING_MAX))`：
    // x=0 的原始值是 0，但**先被 coerceIn 抬到 0.5**（不允许 0 分）。
    expect(godRatingFromX(0, ROW_WIDTH)).toBe(GOD_RATING_MIN);
    expect(godRatingFromX(ROW_WIDTH / 2, ROW_WIDTH)).toBe(2.5);
    expect(godRatingFromX(ROW_WIDTH, ROW_WIDTH)).toBe(5);
    // 超出边界被 coerceIn 夹住
    expect(godRatingFromX(-50, ROW_WIDTH)).toBe(GOD_RATING_MIN);
    expect(godRatingFromX(ROW_WIDTH * 2, ROW_WIDTH)).toBe(GOD_RATING_MAX);
    // 宽度为 0 不提交（Kotlin `if (w <= 0f) return`）
    expect(godRatingFromX(10, 0)).toBeNull();
  });

  it('真实组件：点按 45% 处 → 2.25 取整到 2.5', () => {
    render(5);
    const x = ROW_WIDTH * 0.45; // 2.25
    gesture([
      ['pointerdown', x],
      ['pointerup', x],
    ]);
    expect(slider()?.getAttribute('aria-valuenow')).toBe('2.5');
    expect(slider()?.getAttribute('aria-valuetext')).toBe('评分 2.5');
  });

  it('真实组件：点最左端 → 0.5（不是 0）', () => {
    render(5);
    gesture([
      ['pointerdown', 1],
      ['pointerup', 1],
    ]);
    expect(slider()?.getAttribute('aria-valuenow')).toBe('0.5');
  });

  it('真实组件：微抖（< slop）仍算点按', () => {
    render(5);
    gesture([
      ['pointerdown', ROW_WIDTH * 0.6],
      ['pointermove', ROW_WIDTH * 0.6 + 2, 12],
      ['pointerup', ROW_WIDTH * 0.6 + 2, 12],
    ]);
    // 3.0 + 抖动 2px ≈ 3.05 → 3
    expect(slider()?.getAttribute('aria-valuenow')).toBe('3');
  });

  it('关闭时完全不响应（Kotlin `if (!enabled) return@pointerInput`）', () => {
    render(3, { enabled: false });
    gesture([
      ['pointerdown', ROW_WIDTH * 0.9],
      ['pointerup', ROW_WIDTH * 0.9],
    ]);
    expect(slider()?.getAttribute('aria-valuenow')).toBe('3');
    expect(slider()?.className).toContain('god-rate__row--disabled');
    expect(slider()?.getAttribute('tabindex')).toBe('-1');
  });
});

/* ══════════════ C3：拖动（横向才吃，纵向让位） ══════════════ */

describe('C3：拖动 = 横向逐帧提交；纵向手势整体让位', () => {
  it('横向拖动逐帧改分，抬起对齐最终位置', () => {
    render(1);
    gesture([
      ['pointerdown', 0],
      ['pointermove', ROW_WIDTH * 0.4, 10], // 2.0
      ['pointermove', ROW_WIDTH * 0.8, 10], // 4.0
      ['pointerup', ROW_WIDTH * 0.8, 10],
    ]);
    expect(slider()?.getAttribute('aria-valuenow')).toBe('4');
  });

  it('纵横分工写在 touch-action 上：纵向交给原生滚动（`pan-y`），不是 `none`', () => {
    // `.god-rate__row` 的 CSS 是 `touch-action: none`，那会连编辑窗的竖向滚动一起吃掉；
    // Kotlin 只消费横向拖拽，纵向位移原样让给 `verticalScroll` 的祖先。
    expect(CSS).toContain('.god-rate__row {');
    expect(CSS).toMatch(/\.god-rate__row \{[^}]*touch-action: none;/);
    render(3);
    expect(slider()?.style.touchAction).toBe('pan-y');
  });

  it('纵向手势不改评分（Kotlin 不消费纵向拖拽，留给外层滚动）', () => {
    render(2);
    gesture([
      ['pointerdown', ROW_WIDTH * 0.9, 10],
      ['pointermove', ROW_WIDTH * 0.9 + 2, 10 + GOD_RATE_TOUCH_SLOP_PX * 4],
      ['pointerup', ROW_WIDTH * 0.9 + 2, 10 + GOD_RATE_TOUCH_SLOP_PX * 4],
    ]);
    // 修复前：纵向滑面板会把评分拉满（且 touch-action:none 还吃掉滚动）
    expect(slider()?.getAttribute('aria-valuenow')).toBe('2');
  });

  it('被打断（pointercancel）不提交', () => {
    render(2);
    gesture([
      ['pointerdown', ROW_WIDTH * 0.9, 10],
      ['pointermove', ROW_WIDTH * 0.95, 10],
      ['pointercancel', ROW_WIDTH * 0.95, 10],
    ]);
    // pointermove 那一下已提交（横向），但 cancel 不再追加；这里断的是「没有额外一次」
    const afterCancel = slider()?.getAttribute('aria-valuenow');
    gesture([
      ['pointerdown', 4, 10],
      ['pointercancel', 4, 10],
    ]);
    expect(slider()?.getAttribute('aria-valuenow')).toBe(afterCancel);
    expect(afterCancel).toBe('5');
  });

  it('同一格重复经过只提交一次（`if (v == rating) return`）', () => {
    render(3);
    const changes: number[] = [];
    act(() => {
      root.render(
        <GodStarRatingEditable
          rating={3}
          onRatingChange={(value) => {
            changes.push(value);
            render(value);
          }}
        />,
      );
    });
    gesture([
      ['pointerdown', ROW_WIDTH * 0.6],
      ['pointermove', ROW_WIDTH * 0.61, 10],
      ['pointermove', ROW_WIDTH * 0.62, 10],
      ['pointerup', ROW_WIDTH * 0.62, 10],
    ]);
    // 3.0 → 3.05 → 3.1 全落在 3 → 一次都不提交
    expect(changes).toEqual([]);
  });
});

/* ══════════════ C4：无障碍标签 ══════════════ */

describe('C4：每个取值都有可读的标签（且走词表）', () => {
  it('slider 语义：label / valuemin / valuemax / valuenow / valuetext', () => {
    render(4.5);
    const el = slider();
    expect(el?.getAttribute('aria-label')).toBe('评分');
    expect(el?.getAttribute('aria-valuemin')).toBe('0.5');
    expect(el?.getAttribute('aria-valuemax')).toBe('5');
    expect(el?.getAttribute('aria-valuenow')).toBe('4.5');
    expect(el?.getAttribute('aria-valuetext')).toBe('评分 4.5');
    expect(el?.getAttribute('tabindex')).toBe('0');
  });

  it('半星与整星的标签逐值不同（不是同一个字符串）', () => {
    const labels: string[] = [];
    for (const value of [0.5, 1, 1.5, 2, 3.5, 4.5, 5]) {
      render(value);
      labels.push(slider()?.getAttribute('aria-valuetext') ?? '');
    }
    expect(labels).toEqual([
      '评分 0.5',
      '评分 1.0',
      '评分 1.5',
      '评分 2.0',
      '评分 3.5',
      '评分 4.5',
      '评分 5.0',
    ]);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it('英文界面读英文标签（`"评分" → "Rating"`，Strings.kt:2655）', () => {
    setAppLanguage(AppLanguage.EN);
    render(3.5);
    expect(slider()?.getAttribute('aria-label')).toBe('Rating');
    expect(slider()?.getAttribute('aria-valuetext')).toBe('Rating 3.5');
    // 只读星级同一条口径
    act(() => {
      root.render(<GodStarsReadonly rating={3.5} />);
    });
    expect(container.querySelector('.god-stars')?.getAttribute('aria-label')).toBe('Rating 3.5');
  });

  it('只读星级：一个可朗读的图形 + 一位小数', () => {
    act(() => {
      root.render(<GodStarsReadonly rating={4} />);
    });
    expect(container.querySelector('.god-stars')?.getAttribute('role')).toBe('img');
    expect(container.querySelector('.god-stars')?.getAttribute('aria-label')).toBe('评分 4.0');
    // 5 颗星都画了（半星用 clipPath 宽度表达）
    expect(container.querySelectorAll('.god-star')).toHaveLength(5);
  });

  it('键盘步进 = 0.5（无障碍等价路径）', () => {
    render(3);
    act(() => {
      slider()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    expect(slider()?.getAttribute('aria-valuenow')).toBe('3.5');
    act(() => {
      slider()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    });
    expect(slider()?.getAttribute('aria-valuenow')).toBe('3');
    // 到顶不再涨（coerceIn）
    render(5);
    act(() => {
      slider()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    expect(slider()?.getAttribute('aria-valuenow')).toBe('5');
  });
});
