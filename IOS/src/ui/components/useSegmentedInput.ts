import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

/** Equal-width segments. Do not take capture until a horizontal gesture
 * wins; vertical gestures remain owned by the parent scroll view. */
export function useSegmentedInput(count: number, selected: number, choose: (index: number) => void) {
  const gesture = useRef<{ pointer: number; x: number; y: number; sliding: boolean } | null>(null);
  const suppressTap = useRef(false);
  const [preview, setPreview] = useState<number | null>(null);
  const clamp = (index: number) => Math.max(0, Math.min(count - 1, index));
  const indexAt = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return clamp(((event.clientX - box.left) / Math.max(1, box.width)) * count - 0.5);
  };
  const cancel = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerId !== gesture.current?.pointer) return;
    gesture.current = null;
    setPreview(null);
  };
  const track = {
    role: 'radiogroup',
    onPointerDown(event: PointerEvent<HTMLDivElement>) {
      if (!event.isPrimary || event.button !== 0) return;
      suppressTap.current = false;
      gesture.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, sliding: false };
    },
    onPointerMove(event: PointerEvent<HTMLDivElement>) {
      const g = gesture.current;
      if (!g || g.pointer !== event.pointerId) return;
      if (!g.sliding) {
        const dx = Math.abs(event.clientX - g.x), dy = Math.abs(event.clientY - g.y);
        if (Math.max(dx, dy) < 7) return;
        suppressTap.current = true;
        if (dy >= dx) { cancel(event); return; }
        event.currentTarget.setPointerCapture(event.pointerId);
        g.sliding = true;
      }
      setPreview(indexAt(event));
    },
    onPointerUp(event: PointerEvent<HTMLDivElement>) {
      const g = gesture.current;
      if (!g || event.pointerId !== g.pointer) return;
      cancel(event);
      const next = Math.round(indexAt(event));
      if (g.sliding && next !== selected) choose(next);
    },
    onPointerCancel: cancel,
    onLostPointerCapture(event: PointerEvent<HTMLDivElement>) {
      if (event.currentTarget === event.target) cancel(event);
    },
  };
  const option = (index: number) => ({
    role: 'radio',
    'aria-checked': index === selected,
    tabIndex: index === Math.max(selected, 0) ? 0 : -1,
    onClick(event: React.MouseEvent<HTMLButtonElement>) {
      if (!event.detail || !suppressTap.current) choose(index);
    },
    onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
      const key = event.key;
      const next = key === 'Home' ? 0 : key === 'End' ? count - 1
        : key === 'ArrowRight' || key === 'ArrowDown' ? clamp(index + 1)
        : key === 'ArrowLeft' || key === 'ArrowUp' ? clamp(index - 1) : -1;
      if (next < 0) return;
      event.preventDefault();
      const buttons = event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role=radio]');
      buttons?.[next]?.focus({ preventScroll: true });
      if (next !== selected) choose(next);
    },
  });
  return { track, option, preview };
}
