/**
 * comicChapterEdgeGestureWindowLeak.test.tsx — 跨章边缘手势的全局监听归属回归。
 *
 * 生产缺陷（已修）：`window.addEventListener('pointermove', trackMove)` 与
 * cleanup 里的 `window.removeEventListener('pointermove', onMove)` 不是同一引用，
 * 于是每次 up/cancel/让位都留下一个陈旧闭包；下一根手指的 move 会被旧闭包
 * `preventDefault()`，新手势因此被误判为「已被消费」而取消。
 *
 * 本文件只钉三件事：
 *   ① up / cancel 之后，window 上不残留本 hook 注册的 pointer* 监听；
 *   ② 手势进行中卸载组件（无 up），监听同样被摘掉、指针捕获被释放；
 *   ③ 非本次会话的 pointerId 不会拆掉监听（不误接管另一个指针）。
 */
import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useComicChapterEdgeSwipe } from '@ui/components/comic/comicChapterEdgeGesture';

interface TrackedListener {
  readonly type: string;
  readonly listener: EventListenerOrEventListenerObject;
  readonly capture: boolean;
}

let tracked: TrackedListener[] = [];
let restoreWindow: (() => void) | null = null;
const capturedPointers = new WeakMap<Element, Set<number>>();

function installListenerTracker(): void {
  const add = window.addEventListener.bind(window);
  const remove = window.removeEventListener.bind(window);
  const captureOf = (options?: boolean | AddEventListenerOptions | EventListenerOptions): boolean =>
    typeof options === 'boolean' ? options : options?.capture === true;

  window.addEventListener = function trackedAdd(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ): void {
    if (type.startsWith('pointer') && listener !== null) {
      tracked.push({ type, listener, capture: captureOf(options) });
    }
    add(type, listener as EventListener, options);
  } as typeof window.addEventListener;

  window.removeEventListener = function trackedRemove(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions,
  ): void {
    const capture = captureOf(options);
    const index = tracked.findIndex(
      (entry) => entry.type === type && entry.listener === listener && entry.capture === capture,
    );
    if (index >= 0) tracked.splice(index, 1);
    remove(type, listener as EventListener, options);
  } as typeof window.removeEventListener;

  restoreWindow = () => {
    window.addEventListener = add as typeof window.addEventListener;
    window.removeEventListener = remove as typeof window.removeEventListener;
  };
}

function pointerEvent(type: string, x: number, y: number, pointerId = 1): PointerEvent {
  const event = new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true, button: 0 });
  Object.defineProperty(event, 'pointerId', { value: pointerId });
  Object.defineProperty(event, 'pointerType', { value: 'touch' });
  Object.defineProperty(event, 'isPrimary', { value: true });
  return event as unknown as PointerEvent;
}

function Harness(props: { readonly onNext: () => void }) {
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const binding = useComicChapterEdgeSwipe({
    enabled: true,
    direction: 'LTR',
    atStart: () => true,
    atEnd: () => false,
    onPrevious: () => undefined,
    onNext: props.onNext,
    elementRef: surfaceRef,
  });
  return <div ref={surfaceRef} data-testid="surface" onPointerDown={binding.onPointerDown} />;
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;

async function mount(): Promise<{ readonly surface: HTMLElement; readonly onNext: ReturnType<typeof vi.fn> }> {
  const onNext = vi.fn();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(<Harness onNext={onNext} />);
  });
  const surface = host.querySelector('[data-testid="surface"]');
  expect(surface).not.toBeNull();
  return { surface: surface as HTMLElement, onNext };
}

beforeEach(() => {
  document.body.innerHTML = '';
  tracked = [];
  installListenerTracker();
  Element.prototype.setPointerCapture = function setPointerCapture(this: Element, id: number): void {
    const set = capturedPointers.get(this) ?? new Set<number>();
    set.add(id);
    capturedPointers.set(this, set);
  };
  Element.prototype.releasePointerCapture = function releasePointerCapture(this: Element, id: number): void {
    capturedPointers.get(this)?.delete(id);
  };
  Element.prototype.hasPointerCapture = function hasPointerCapture(this: Element, id: number): boolean {
    return capturedPointers.get(this)?.has(id) === true;
  };
  HTMLElement.prototype.getBoundingClientRect = function getBoundingClientRect(): DOMRect {
    return {
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 400,
      bottom: 800,
      width: 400,
      height: 800,
      toJSON: () => ({}),
    } as DOMRect;
  };
});

afterEach(async () => {
  if (root !== null) {
    await act(async () => {
      root!.unmount();
    });
    root = null;
  }
  host?.remove();
  host = null;
  restoreWindow?.();
  restoreWindow = null;
});

describe('comicChapterEdgeGesture 全局监听归属', () => {
  it('pointerup 之后不残留 window pointer* 监听', async () => {
    const { surface } = await mount();
    await act(async () => {
      surface.dispatchEvent(pointerEvent('pointerdown', 380, 400));
    });
    expect(tracked.map((entry) => entry.type).sort()).toEqual(['pointercancel', 'pointermove', 'pointerup']);

    await act(async () => {
      window.dispatchEvent(pointerEvent('pointermove', 380, 405));
      window.dispatchEvent(pointerEvent('pointerup', 380, 405));
    });
    expect(tracked).toEqual([]);
    expect(surface.hasPointerCapture(1)).toBe(false);
  });

  it('pointercancel 之后不残留 window pointer* 监听', async () => {
    const { surface } = await mount();
    await act(async () => {
      surface.dispatchEvent(pointerEvent('pointerdown', 380, 400));
      window.dispatchEvent(pointerEvent('pointercancel', 380, 400));
    });
    expect(tracked).toEqual([]);
    expect(surface.hasPointerCapture(1)).toBe(false);
  });

  it('手势进行中卸载组件（无 up）也摘掉监听并释放捕获', async () => {
    const { surface } = await mount();
    await act(async () => {
      surface.dispatchEvent(pointerEvent('pointerdown', 380, 400));
    });
    expect(tracked.length).toBe(3);

    await act(async () => {
      root!.unmount();
    });
    root = null;
    expect(tracked).toEqual([]);
    expect(surface.hasPointerCapture(1)).toBe(false);
  });

  it('另一根手指的 move/cancel 不会拆掉本次会话的监听', async () => {
    const { surface } = await mount();
    await act(async () => {
      surface.dispatchEvent(pointerEvent('pointerdown', 380, 400, 1));
      window.dispatchEvent(pointerEvent('pointermove', 300, 400, 2));
      window.dispatchEvent(pointerEvent('pointercancel', 300, 400, 2));
    });
    expect(tracked.map((entry) => entry.type).sort()).toEqual(['pointercancel', 'pointermove', 'pointerup']);
    expect(surface.hasPointerCapture(1)).toBe(true);

    await act(async () => {
      window.dispatchEvent(pointerEvent('pointerup', 380, 400, 1));
    });
    expect(tracked).toEqual([]);
  });
});
