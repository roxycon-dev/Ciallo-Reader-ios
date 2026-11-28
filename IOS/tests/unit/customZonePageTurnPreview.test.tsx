/**
 * customZonePageTurnPreview.test.tsx —— E74：自定义触控区分区翻页的**预演**位移。
 *
 * 权威源（只读）
 * ─────────────────────────────────────────────────────────────────────────────
 *   `ui/pageturn/PageTurnContainer.kt` L182-196
 *     ```kotlin
 *     var zoneTurnJob by remember { mutableStateOf<Job?>(null) }
 *     val animatedZoneModifier = … .touchZoneGestures(…, { action ->
 *         if (action == NEXT || action == PREVIOUS) {
 *             zoneTurnJob?.cancel()
 *             zoneTurnJob = coroutineScope.launch {
 *                 try {
 *                     dragOffset.animateTo(if (NEXT) -zoneWidth else zoneWidth, tween(turnDurationMs))
 *                     if (NEXT) latestOnNextPage() else latestOnPrevPage()
 *                 } finally { withContext(NonCancellable) { dragOffset.snapTo(0f); dragOffsetY.snapTo(0f) } }
 *             }
 *         } else touchBinding.onAction(action)
 *     }, …, nativePageDrag = true, …)
 *     ```
 *   `ui/pageturn/PageCurlReaderContainer.kt` L197-209 / L219-224
 *     `TouchAction.NEXT -> tapTurn(true)` / `PREVIOUS -> tapTurn(false)` —— 先播卷页再提交。
 *
 * 为什么要锁
 * ──────────
 * 分区命中 `PAGE` 时，Android 会先把纸面**推走一整屏**再提交翻页。复核结论与
 * `docs/PARITY_EXCEPTIONS.md` 的 E74 登记文案**不同**，这里只锁实测到的事实：
 *
 *   · `PageTurnContainer`（COVER / SLIDE / FADE）**此前就有**这段预演 ——
 *     改前真实挂载即可看到半程位移、提交发生在动画之后。本文件把这条既有行为
 *     **钉住**（防回归），不声称它是本次新增。
 *   · `PageCurlReaderContainer`（SIMULATE）**此前完全没有**预演：分区点按直接
 *     `tapTurn` → 立刻 `onNextPage()`。本文件锁的是本次补上的那条。
 *   · 本容器真实存在的偏差：取消旧预演时漏复位（到边界纸面停在屏幕外）、与原生
 *     点按共用 token（会把原生点击推进「即时翻页」分支）、未接 reduce-motion、
 *     在飞的预演会与新的拖动互踩 `drag`。
 *
 * 断言口径：
 *   ① 提交发生在动画**之后**：中途 `onNextPage` 尚未被调用，且 `drag` 已经在动；
 *   ② 方向：`NEXT` 往负、`PREVIOUS` 往正（与 `dragOffset` 符号语义一致）；
 *   ③ 播完只提交**一次**，且 `drag` 复位（Kotlin 的 `finally { snapTo(0f) ×2 }`）——
 *      宿主到边界不换页时也不能把纸面停在屏幕外；
 *   ④ 连点两次只翻**一页**（L187 取消旧协程、旧协程不提交）。
 * 另锁「正常拖动没被破坏」与「减少动态效果下只提交、不播位移」。
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { createTouchZone, type TouchZone } from '@core/reader/touchZones';
import { setMediaQuerySource } from '@core/glass/mediaQuerySource';
import { PageTurnContainer } from '@ui/components/pageturn/PageTurnContainer';
import { PageCurlReaderContainer } from '@ui/components/pageturn/PageCurlReaderContainer';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
});

const WIDTH = 300;
const HEIGHT = 600;
/** COVER / FADE / SLIDE 的 `turnDurationMs`（`WENKU_MOTION.coverTurnMs`）。 */
const COVER_TURN_MS = 340;

const originalRaf = globalThis.requestAnimationFrame;
const originalCaf = globalThis.cancelAnimationFrame;
const originalRect = HTMLElement.prototype.getBoundingClientRect;

let virtualNow = 0;
/** 手工驱动的 rAF 队列：**不让** `animateNumber` 自动跑完，才能观察「提交前」。 */
let rafQueue: FrameRequestCallback[] = [];
const cancelledFrames = new Set<number>();
let frameSeq = 0;

beforeEach(() => {
  document.body.innerHTML = '';
  virtualNow = 0;
  rafQueue = [];
  frameSeq = 0;
  cancelledFrames.clear();
  vi.spyOn(performance, 'now').mockImplementation(() => virtualNow);
  globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
    frameSeq += 1;
    rafQueue.push((t) => {
      if (!cancelledFrames.has(frameSeq)) cb(t);
    });
    return frameSeq;
  }) as typeof requestAnimationFrame;
  globalThis.cancelAnimationFrame = ((id: number) => {
    cancelledFrames.add(id);
  }) as typeof cancelAnimationFrame;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    },
  );
  // jsdom 没有布局：容器固定 300×600、原点在 (0,0)。
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get: () => WIDTH,
  });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get: () => HEIGHT,
  });
  HTMLElement.prototype.getBoundingClientRect = function rect(): DOMRect {
    return {
      left: 0,
      top: 0,
      right: WIDTH,
      bottom: HEIGHT,
      width: WIDTH,
      height: HEIGHT,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect;
  };
  setMediaQuerySource(null);
});

afterEach(() => {
  for (const key of ['clientWidth', 'clientHeight'] as const) {
    delete (HTMLElement.prototype as unknown as Record<string, unknown>)[key];
  }
  HTMLElement.prototype.getBoundingClientRect = originalRect;
  document.body.innerHTML = '';
  setMediaQuerySource(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  globalThis.requestAnimationFrame = originalRaf;
  globalThis.cancelAnimationFrame = originalCaf;
});

/** 推进 `count` 帧，每帧 `stepMs`；返回实际跑掉的帧数。 */
async function advanceFrames(stepMs: number, count = 24): Promise<number> {
  let ran = 0;
  for (let i = 0; i < count; i++) {
    const batch = rafQueue;
    rafQueue = [];
    if (batch.length === 0) break;
    virtualNow += stepMs;
    await act(async () => {
      for (const cb of batch) cb(virtualNow);
    });
    ran += 1;
  }
  return ran;
}

/** 刷掉 `setFrame` 引发的异步渲染。 */
async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
  });
}

function pointerEvent(type: string, x: number, y: number, id = 1): PointerEvent {
  const event = new MouseEvent(type, {
    clientX: x,
    clientY: y,
    bubbles: true,
    cancelable: true,
    button: 0,
  });
  Object.defineProperty(event, 'pointerId', { value: id });
  Object.defineProperty(event, 'pointerType', { value: 'touch' });
  Object.defineProperty(event, 'buttons', { value: type === 'pointerup' ? 0 : 1 });
  return event as unknown as PointerEvent;
}

async function tap(container: HTMLElement, x: number, y = HEIGHT / 2): Promise<void> {
  await act(async () => {
    container.dispatchEvent(pointerEvent('pointerdown', x, y));
  });
  await act(async () => {
    window.dispatchEvent(pointerEvent('pointerup', x, y));
  });
}

/** 取当前帧里 COVER / SLIDE 层写出的横向位移（无位移 ⇒ 空数组）。 */
function translateXOf(host: HTMLElement, selector: string): number[] {
  const html = host.querySelector(selector)?.innerHTML ?? '';
  return (html.match(/translateX\((-?[\d.]+)px\)/g) ?? []).map((m) =>
    Number(m.slice('translateX('.length, -'px)'.length)),
  );
}

const ZONE_NEXT: readonly TouchZone[] = [
  createTouchZone('all', { left: 0, top: 0, right: 1, bottom: 1, tap: 'NEXT', swipe: 'PAGE' }),
];
const ZONE_PREV: readonly TouchZone[] = [
  createTouchZone('all', { left: 0, top: 0, right: 1, bottom: 1, tap: 'PREVIOUS', swipe: 'PAGE' }),
];

interface TurnHarness {
  readonly host: HTMLElement;
  readonly root: Root;
  readonly next: ReturnType<typeof vi.fn<() => void>>;
  readonly prev: ReturnType<typeof vi.fn<() => void>>;
  readonly element: HTMLElement;
}

async function mountPageTurn(zones: readonly TouchZone[]): Promise<TurnHarness> {
  const next = vi.fn<() => void>();
  const prev = vi.fn<() => void>();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(
      <PageTurnContainer
        pageTurnMode={1 /* COVER */}
        currentContent={<div>current</div>}
        nextContent={<div>next</div>}
        prevContent={<div>prev</div>}
        onNextPage={next}
        onPrevPage={prev}
        onClickCenter={() => {}}
        onClickLeft={prev}
        onClickRight={next}
        touchZones={zones}
      />,
    );
  });
  const element = host.firstElementChild;
  if (!(element instanceof HTMLElement)) throw new Error('容器未渲染');
  return { host, root, next, prev, element };
}

async function unmount(harness: TurnHarness): Promise<void> {
  await act(async () => {
    harness.root.unmount();
  });
  harness.host.remove();
}

/* ══════════════════════════════════════════════════════════════════════════════
   ① PageTurnContainer（COVER / SLIDE / FADE）—— Kotlin L182-196
   ══════════════════════════════════════════════════════════════════════════════ */

describe('E74 分区翻页预演 · PageTurnContainer（Kotlin L185-196）', () => {
  const CONTENT = '.page-turn-container__content';

  it('提交在动画之后：中途纸面已推开一整屏的一半、onNextPage 还没调', async () => {
    const h = await mountPageTurn(ZONE_NEXT);
    await tap(h.element, WIDTH / 2);

    // 半程：170ms / 340ms ⇒ 位移约 -150px（线性中位），尚未提交。
    await advanceFrames(COVER_TURN_MS / 2, 1);
    await settle();
    expect(h.next).toHaveBeenCalledTimes(0);
    const midX = translateXOf(h.host, CONTENT);
    // COVER 的 current 层 = translateX(drag)；中途必须真的动了。
    expect(midX.length).toBeGreaterThan(0);
    expect(Math.min(...midX)).toBeLessThan(0);
    expect(Math.abs(Math.min(...midX))).toBeGreaterThan(WIDTH * 0.25);

    // 播完：提交一次，且拖轴复位（`finally { snapTo(0f) ×2 }`）。
    await advanceFrames(COVER_TURN_MS, 8);
    await settle();
    expect(h.next).toHaveBeenCalledTimes(1);
    expect(h.prev).toHaveBeenCalledTimes(0);
    // 复位后 drag = 0 ⇒ COVER 层不再输出任何 translateX。
    expect(translateXOf(h.host, CONTENT)).toEqual([]);

    await unmount(h);
  });

  it('方向：PREVIOUS 往正（+w）推，NEXT 往负（-w）推', async () => {
    const h = await mountPageTurn(ZONE_PREV);
    await tap(h.element, WIDTH / 2);
    await advanceFrames(COVER_TURN_MS / 2, 1);
    await settle();
    const prevMid = translateXOf(h.host, CONTENT);
    expect(prevMid.length).toBeGreaterThan(0);
    expect(Math.max(...prevMid)).toBeGreaterThan(0);
    expect(h.prev).toHaveBeenCalledTimes(0);

    await advanceFrames(COVER_TURN_MS, 8);
    await settle();
    expect(h.prev).toHaveBeenCalledTimes(1);
    expect(h.next).toHaveBeenCalledTimes(0);
    await unmount(h);

    // 同一档位、反方向：符号必须反过来。
    const h2 = await mountPageTurn(ZONE_NEXT);
    await tap(h2.element, WIDTH / 2);
    await advanceFrames(COVER_TURN_MS / 2, 1);
    await settle();
    const nextMid = translateXOf(h2.host, CONTENT);
    expect(Math.min(...nextMid)).toBeLessThan(0);
    await unmount(h2);
  });

  it('宿主到边界不换页：仍然复位，纸面不留在屏幕外', async () => {
    const h = await mountPageTurn(ZONE_NEXT);
    await tap(h.element, WIDTH / 2);
    await advanceFrames(COVER_TURN_MS, 12);
    await settle();
    // 宿主这次什么都不做（最后一页）—— 容器自己能收敛回 0。
    expect(h.next).toHaveBeenCalledTimes(1);
    expect(translateXOf(h.host, CONTENT)).toEqual([]);
    await unmount(h);
  });

  it('连点两次只翻一页（L187 取消旧预演，旧预演不提交）', async () => {
    const h = await mountPageTurn(ZONE_NEXT);
    await tap(h.element, WIDTH / 2);
    // 第一笔预演刚起飞（< 半程）
    await advanceFrames(COVER_TURN_MS / 4, 1);
    await settle();
    expect(h.next).toHaveBeenCalledTimes(0);

    await tap(h.element, WIDTH / 2);
    await advanceFrames(COVER_TURN_MS, 12);
    await settle();

    expect(h.next).toHaveBeenCalledTimes(1);
    expect(translateXOf(h.host, CONTENT)).toEqual([]);
    await unmount(h);
  });

  it('减少动态效果：不播位移，仍然提交一次', async () => {
    setMediaQuerySource({ matches: (q) => q.includes('reduced-motion') });
    const h = await mountPageTurn(ZONE_NEXT);
    await tap(h.element, WIDTH / 2);
    await settle();
    // `tween(0)` 等价：同帧落值 + 立刻完成 ⇒ 已经提交，且不再有待跑帧。
    expect(h.next).toHaveBeenCalledTimes(1);
    expect(translateXOf(h.host, CONTENT)).toEqual([]);
    await unmount(h);
  });

  it('正常拖动没被破坏：越过 15% 宽仍然原生翻页（预演只走分区层）', async () => {
    const h = await mountPageTurn(ZONE_NEXT);
    // 从右向左拖 200px：命中 PAGE 区 ⇒ 归原生拖动，抬手时提交。
    await act(async () => {
      h.element.dispatchEvent(pointerEvent('pointerdown', 260, HEIGHT / 2));
    });
    await act(async () => {
      window.dispatchEvent(pointerEvent('pointermove', 60, HEIGHT / 2));
    });
    await act(async () => {
      window.dispatchEvent(pointerEvent('pointerup', 60, HEIGHT / 2));
    });
    await advanceFrames(300, 8);
    await settle();
    expect(h.next).toHaveBeenCalledTimes(1);
    await unmount(h);
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ② PageCurlReaderContainer（SIMULATE）—— Kotlin L197-209 / L219-224
   ══════════════════════════════════════════════════════════════════════════════ */

describe('E74 分区翻页预演 · PageCurlReaderContainer（Kotlin L219-224 `tapTurn`）', () => {
  it('先播卷页、后提交：中途已有卷曲层且 onNextPage 未调', async () => {
    const next = vi.fn<() => void>();
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        <PageCurlReaderContainer
          currentContent={<div>current</div>}
          nextContent={<div>next</div>}
          prevContent={<div>prev</div>}
          onNextPage={next}
          onPrevPage={() => {}}
          onClickCenter={() => {}}
          menuVisible={false}
          touchZones={ZONE_NEXT}
        />,
      );
    });
    const element = host.firstElementChild;
    if (!(element instanceof HTMLElement)) throw new Error('容器未渲染');

    await tap(element, WIDTH / 2);
    // 半程：卷曲面已挂载（offset ≠ 0），提交尚未发生。
    await advanceFrames(310, 1);
    await settle();
    expect(next).toHaveBeenCalledTimes(0);
    const mid = host.querySelector('.page-curl-surface')?.innerHTML ?? '';
    expect(mid).toMatch(/page-turn-curl__clip|page-turn-flap/);

    await advanceFrames(310, 10);
    await settle();
    expect(next).toHaveBeenCalledTimes(1);
    // 复位：只剩 current 层，卷曲层卸载。
    const end = host.querySelector('.page-curl-surface')?.innerHTML ?? '';
    expect(end).not.toMatch(/page-turn-curl__clip|page-turn-flap/);

    await act(async () => {
      root.unmount();
    });
    host.remove();
  });
});
