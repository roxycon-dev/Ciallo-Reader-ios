/**
 * godScoreExit.test.tsx —— E78 的分数**退场**动画（GodStarRating.kt L151-171）。
 *
 * 缺口原文（`docs/PARITY_EXCEPTIONS.md` E78）：
 *   `AnimatedContent` 的 `transitionSpec` 是**双向**的 ——
 *   `(slideInVertically(tween(260)) { -it } + fadeIn(tween(180))) togetherWith
 *    (slideOutVertically(tween(260)) { it } + fadeOut(tween(180)))`（reduce 档
 *   `fadeIn/fadeOut(tween(120))`），而 iOS 侧只保留了进场的单条 keyframe，退场被丢弃。
 *
 * 本文件钉住四件事：
 *   1. **双值同帧**：值变化时旧值与新值同时在 DOM 里（旧值绝对定位叠在同一格，
 *      `AnimatedContent` 的「保留上一帧直到退场结束」）；
 *   2. **只留一个离场值**：连点不叠三代，`leaving` 永远 ≤ 1；
 *   3. **退场按时长卸载**：非 reduce 260ms、reduce 120ms（逐值对齐 Kotlin）；
 *   4. **无障碍与命中区不重复**：旧值 `aria-hidden` + CSS `pointer-events: none`，
 *      且旧值不参与布局（`grid-area: 1 / 1`，不 reflow）。
 *
 * 动画数值本身（260/180/120、`translateY(-100%)` / `translateY(100%)`、
 * `cubic-bezier(0.4, 0, 0.2, 1)`）从 `src/styles/god.css` 反查断言，改常量不改 CSS 会红。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  GOD_SCORE_FADE_MS,
  GOD_SCORE_REDUCE_MS,
  GOD_SCORE_SLIDE_MS,
  GodStarRatingEditable,
} from '@ui/components/god/GodStarRatingEditable';

import { androidReference } from '../helpers/androidReference';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');
const KT = readFileSync(androidReference('app/src/main/java/com/example/god/GodStarRating.kt'), 'utf8');
const CSS = readFileSync(path.join(REPO_ROOT, 'src/styles/god.css'), 'utf8');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  vi.useRealTimers();
});

/** 当前分数区的两帧：`out`（退场中）与 `in`（当前值）。 */
function scoreFrames(): { out: HTMLElement[]; in: HTMLElement[]; host: HTMLElement | null } {
  const host = container.querySelector<HTMLElement>('.god-rate__score');
  const out = Array.from(container.querySelectorAll<HTMLElement>('.god-rate__score-value--out, .god-rate__score-value--out-quick'));
  const current = Array.from(
    container.querySelectorAll<HTMLElement>('.god-rate__score-value'),
  ).filter((el) => !out.includes(el));
  return { out, in: current, host };
}

function render(rating: number, reduceMotion = false): void {
  act(() => {
    root.render(
      <GodStarRatingEditable
        rating={rating}
        onRatingChange={() => undefined}
        reduceMotion={reduceMotion}
      />,
    );
  });
}

/* ── 0. Kotlin 原文（pinned 参考树） ── */

describe('GodStarRating.kt L152-162：双向 transitionSpec', () => {
  it('非 reduce：两帧各 260ms 位移 + 180ms 淡变，方向 -it / +it', () => {
    expect(KT).toContain('transitionSpec = {');
    expect(KT).toContain('slideInVertically(tween(260)) { -it }');
    expect(KT).toContain('slideOutVertically(tween(260)) { it }');
    expect(KT).toContain('fadeIn(tween(180))');
    expect(KT).toContain('fadeOut(tween(180))');
    // 与 Kotlin 同值（不是近似）
    expect(GOD_SCORE_SLIDE_MS).toBe(260);
    expect(GOD_SCORE_FADE_MS).toBe(180);
  });

  it('reduce：`fadeIn(tween(120)) togetherWith fadeOut(tween(120))`（无位移）', () => {
    expect(KT).toContain('fadeIn(tween(120)) togetherWith fadeOut(tween(120))');
    expect(GOD_SCORE_REDUCE_MS).toBe(120);
  });
});

/* ── 1. 双值同帧 + 退场卸载 ── */

describe('分数退场：旧值保留到 260ms 结束', () => {
  it('值变化 → 旧值与新值同时在 DOM，旧值 aria-hidden', () => {
    render(3);
    let frames = scoreFrames();
    expect(frames.out).toHaveLength(0);
    expect(frames.in).toHaveLength(1);
    expect(frames.in[0]?.textContent).toBe('3.0');

    render(3.5);
    frames = scoreFrames();
    expect(frames.in).toHaveLength(1);
    expect(frames.in[0]?.textContent).toBe('3.5');
    // 退场帧仍在，且被排除在朗读之外
    expect(frames.out).toHaveLength(1);
    expect(frames.out[0]?.textContent).toBe('3.0');
    expect(frames.out[0]?.getAttribute('aria-hidden')).toBe('true');
    // 新值仍可读（不做 aria-live 重复播报，但语义完整）
    expect(frames.in[0]?.getAttribute('aria-hidden')).toBeNull();
  });

  it('260ms 后旧值卸载（不是永久驻留）', () => {
    render(3);
    render(4);
    expect(scoreFrames().out).toHaveLength(1);

    act(() => {
      vi.advanceTimersByTime(GOD_SCORE_SLIDE_MS - 1);
    });
    expect(scoreFrames().out).toHaveLength(1);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(scoreFrames().out).toHaveLength(0);
    expect(scoreFrames().in[0]?.textContent).toBe('4.0');
  });

  it('首帧不播进场动画（AnimatedContent 初始内容不动画）', () => {
    render(3);
    const [only] = scoreFrames().in;
    expect(only?.className).toBe('god-rate__score-value');
  });

  it('后续变化才带 `--in`（进场）', () => {
    render(3);
    render(3.5);
    expect(scoreFrames().in[0]?.className).toBe('god-rate__score-value god-rate__score-value--in');
  });
});

/* ── 2. 连点：只保留一个离场值 ── */

describe('连点（rapid taps）不叠帧', () => {
  it('3 → 3.5 → 4 → 4.5 只有一帧退场，最新旧值胜出', () => {
    render(3);
    render(3.5);
    render(4);
    render(4.5);

    const frames = scoreFrames();
    expect(frames.out).toHaveLength(1);
    expect(frames.out[0]?.textContent).toBe('4.0');
    expect(frames.in).toHaveLength(1);
    expect(frames.in[0]?.textContent).toBe('4.5');
    // 总共只有两帧 DOM，不会越点越多
    expect(container.querySelectorAll('.god-rate__score-value').length).toBe(2);
  });

  it('连续变化后计时器重置：最后一次变化起算 260ms 才卸载', () => {
    render(3);
    render(3.5);
    act(() => {
      vi.advanceTimersByTime(200);
    });
    render(4); // 重新起算
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(scoreFrames().out).toHaveLength(1); // 200 < 260，仍在
    act(() => {
      vi.advanceTimersByTime(60);
    });
    expect(scoreFrames().out).toHaveLength(0);
  });
});

/* ── 3. prefers-reduced-motion / reduceMotion 档 ── */

describe('reduce 档：120ms 纯淡变、无位移', () => {
  it('类名切到 `--in-quick` / `--out-quick`，120ms 卸载', () => {
    render(3, true);
    render(3.5, true);

    const frames = scoreFrames();
    expect(frames.in[0]?.className).toBe('god-rate__score-value god-rate__score-value--in-quick');
    expect(frames.out[0]?.className).toBe('god-rate__score-value god-rate__score-value--out-quick');

    act(() => {
      vi.advanceTimersByTime(GOD_SCORE_REDUCE_MS - 1);
    });
    expect(scoreFrames().out).toHaveLength(1);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(scoreFrames().out).toHaveLength(0);
  });
});

/* ── 4. CSS：时长/方向/缓动/命中区/reduced-motion ── */

describe('god.css：分数动画规则与 Kotlin 同值', () => {
  it('两条位移关键帧方向相反（进 -100%、出 +100%）', () => {
    expect(CSS).toContain('@keyframes god-rate-score-slide-in');
    expect(CSS).toContain('@keyframes god-rate-score-slide-out');
    const slideIn = CSS.slice(CSS.indexOf('@keyframes god-rate-score-slide-in'));
    const slideOut = CSS.slice(CSS.indexOf('@keyframes god-rate-score-slide-out'));
    expect(slideIn.slice(0, 160)).toContain('translateY(-100%)');
    expect(slideOut.slice(0, 160)).toContain('translateY(100%)');
  });

  it('位移 260ms、淡变 180ms、reduce 120ms，缓动是 tween 默认的 FastOutSlowIn', () => {
    expect(CSS).toContain('god-rate-score-slide-in 260ms cubic-bezier(0.4, 0, 0.2, 1)');
    expect(CSS).toContain('god-rate-score-fade-in 180ms cubic-bezier(0.4, 0, 0.2, 1)');
    expect(CSS).toContain('god-rate-score-slide-out 260ms cubic-bezier(0.4, 0, 0.2, 1)');
    expect(CSS).toContain('god-rate-score-fade-out 180ms cubic-bezier(0.4, 0, 0.2, 1)');
    expect(CSS).toContain('god-rate-score-fade-in 120ms cubic-bezier(0.4, 0, 0.2, 1)');
    expect(CSS).toContain('god-rate-score-fade-out 120ms cubic-bezier(0.4, 0, 0.2, 1)');
    // 旧的弹簧近似曲线必须消失（那是 GodMotion 弹簧，不是 tween）
    expect(CSS).not.toContain('god-rate-score-in 260ms cubic-bezier(0.3, 1.05, 0.5, 1)');
  });

  it('两帧叠在同一格（不 reflow），旧帧不接收指针', () => {
    expect(CSS).toContain('display: inline-grid');
    expect(CSS).toContain('grid-area: 1 / 1;');
    const outRule = CSS.slice(CSS.indexOf('.god-rate__score-value--out {'));
    expect(outRule.slice(0, 200)).toContain('pointer-events: none;');
  });

  it('`prefers-reduced-motion: reduce` 降级为 120ms 纯淡变', () => {
    const media = CSS.slice(CSS.indexOf('@media (prefers-reduced-motion: reduce) {'));
    expect(media.slice(0, 300)).toContain('god-rate-score-fade-in 120ms');
    expect(media.slice(0, 300)).toContain('god-rate-score-fade-out 120ms');
  });

  it('旧的单条 `--quick` 规则已删除（避免与双帧规则并存）', () => {
    expect(CSS).not.toContain('.god-rate__score--quick');
  });
});
