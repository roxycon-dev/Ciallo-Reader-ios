import type { CSSProperties } from 'react';

import { bookSpanStyle } from './bookSpanLayout';

const MONO_FAMILY = 'monospace';

export function horizontalBookSpanCss(flags: number, markedUnderline = false): CSSProperties {
  const span = bookSpanStyle(flags);
  const style: CSSProperties = {};

  if (span.bold) style.fontWeight = 'bold';
  if (span.italic) style.fontStyle = 'italic';
  if (span.monospace) style.fontFamily = MONO_FAMILY;
  if (span.fontScale !== 1) style.fontSize = `${String(span.fontScale)}em`;
  if (span.baselineShift !== null) style.verticalAlign = span.baselineShift;

  const underline = span.underline || markedUnderline;
  if (underline && span.strikeThrough) style.textDecoration = 'underline line-through';
  else if (underline) style.textDecoration = 'underline';
  else if (span.strikeThrough) style.textDecoration = 'line-through';

  return style;
}

const CANVAS_FONT = /^(\d*\.?\d+)px\s+(.+)$/;

// The reader supplies a size and family without weight or slant.
export function bookSpanCanvasFont(baseFont: string, flags: number): string {
  const span = bookSpanStyle(flags);
  if (!span.bold && !span.italic && !span.monospace && span.fontScale === 1) return baseFont;

  const parsed = CANVAS_FONT.exec(baseFont.trim());
  if (parsed === null) return baseFont;
  const sizePx = Number(parsed[1]);
  const family = span.monospace ? MONO_FAMILY : (parsed[2] ?? '').trim();
  if (!Number.isFinite(sizePx) || sizePx <= 0 || family.length === 0) return baseFont;

  const weight = span.bold ? 'bold ' : '';
  const slant = span.italic ? 'italic ' : '';
  const scaled = Math.round(sizePx * span.fontScale * 1e4) / 1e4;
  return `${weight}${slant}${String(scaled)}px ${family}`;
}
