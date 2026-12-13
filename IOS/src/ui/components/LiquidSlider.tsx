import { useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import '../../styles/liquidSlider.css';

export interface LiquidSliderProps {
  ariaLabel: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  disabled?: boolean;
  onChange: (value: number) => void;
  startText: string;
  endText: string;
  bubbleText: string;
  dragging?: boolean;
  bubbleSunk?: boolean;
  onDragStart?: () => void;
  onDragEnd?: () => void;
}

/** Native keyboard and accessibility increments; defer track taps until up
 * so a vertical page scroll never changes a setting on first contact. */
export function LiquidSlider(props: LiquidSliderProps) {
  const [pressed, setPressed] = useState(false);
  const pointer = useRef<{
    id: number; x: number; y: number; offset: number; last: number; sliding: boolean;
  } | null>(null);
  const fraction = Math.max(0, Math.min(1, (props.value - props.min) / (props.max - props.min || 1)));
  const release = () => {
    if (pointer.current === null) return;
    pointer.current = null;
    setPressed(false);
    props.onDragEnd?.();
  };
  const update = (event: PointerEvent<HTMLInputElement>, finish: boolean) => {
    const g = pointer.current;
    if (!g || g.id !== event.pointerId || props.disabled) return;
    if (!g.sliding) {
      const dx = Math.abs(event.clientX - g.x), dy = Math.abs(event.clientY - g.y);
      if (Math.max(dx, dy) < 7) {
        if (!finish) return;
      } else if (dy >= dx) {
        release();
        return;
      } else {
        g.sliding = true;
      }
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - rect.left - 14 - g.offset) / Math.max(1, rect.width - 28);
    const step = props.step ?? 1;
    const steps = Math.round(Math.max(0, Math.min(1, x)) * (props.max - props.min) / step);
    const value = Math.min(props.max, Number((props.min + steps * step).toPrecision(12)));
    if (value !== g.last) {
      g.last = value;
      props.onChange(value);
    }
  };
  return (
    <div className="liquid-slider"
      style={{ '--ls-pct': `${fraction * 100}%` } as CSSProperties}
      data-dragging={pressed || !!props.dragging}
      data-disabled={!!props.disabled}
      data-sunk={!!props.bubbleSunk}>
      <div className="liquid-slider__track" aria-hidden="true">
        <span className="liquid-slider__fill" />
        <span className="liquid-slider__lens" />
      </div>
      <span className="liquid-slider__value" aria-hidden="true">{props.bubbleText}</span>
      <input type="range" min={props.min} max={props.max} step={props.step ?? 1}
        value={props.value} disabled={props.disabled} aria-label={props.ariaLabel}
        aria-valuetext={props.bubbleText}
        onChange={(event) => {
          if (pointer.current === null) props.onChange(event.currentTarget.valueAsNumber);
        }}
        onPointerDown={(event) => {
          if (props.disabled || !event.isPrimary || event.button !== 0 || pointer.current !== null) return;
          event.preventDefault();
          const rect = event.currentTarget.getBoundingClientRect();
          const delta = event.clientX - rect.left - 14 - fraction * (rect.width - 28);
          pointer.current = { id: event.pointerId, x: event.clientX, y: event.clientY,
            offset: Math.abs(delta) <= 14 ? delta : 0, last: props.value, sliding: false };
          event.currentTarget.setPointerCapture(event.pointerId);
          if (event.pointerType === 'mouse') event.currentTarget.focus({ preventScroll: true });
          setPressed(true);
          props.onDragStart?.();
        }}
        onPointerMove={(event) => update(event, false)}
        onPointerUp={(event) => {
          if (event.pointerId !== pointer.current?.id) return;
          update(event, true);
          release();
        }}
        onPointerCancel={(event) => { if (event.pointerId === pointer.current?.id) release(); }}
        onLostPointerCapture={(event) => { if (event.pointerId === pointer.current?.id) release(); }}
        onBlur={release}
      />
      <div className="liquid-slider__ends" aria-hidden="true">
        <span>{props.startText}</span><span>{props.endText}</span>
      </div>
    </div>
  );
}
