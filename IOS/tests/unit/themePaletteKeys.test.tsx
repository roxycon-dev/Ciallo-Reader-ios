import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { ThemePalettePage } from '@ui/pages/ThemePalettePage';

it('accent palette keys move focus, selection and preview together without affecting primary', () => {
  const host = document.createElement('div');
  document.body.append(host);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot(host);
  const change = vi.fn();
  function Palette() {
    const [accent, setAccent] = useState(2);
    return <ThemePalettePage primaryIndex={1} secondaryIndex={accent}
      onSecondaryChange={next => { change(next); setAccent(next); }} />;
  }
  const arrows = (key: string) => act(() => {
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  });
  try {
    act(() => root.render(<ThemePalettePage dark secondaryIndex={19} />));
    const refreshed = host.querySelectorAll('.theme-palette__swatch-area')[1]!;
    expect(host.querySelector('[aria-label="#83DCBD"]')).not.toBeNull();
    expect.soft(refreshed.querySelector('[aria-checked=true]')?.textContent ?? '').toContain('绿');
    act(() => root.render(<Palette />));
    const area = host.querySelectorAll('.theme-palette__swatch-area');
    const accent = area[1]!.querySelectorAll<HTMLButtonElement>('[role=radio]');
    const primary = area[0]!.querySelectorAll<HTMLButtonElement>('[role=radio]');
    accent[2]!.focus();
    arrows('ArrowRight');
    expect(change.mock.calls).toEqual([[3]]);
    expect(document.activeElement).toBe(accent[3]);
    expect(accent[3]!.getAttribute('aria-checked')).toBe('true');
    expect(host.querySelector('[aria-label="#AC316B"]')).not.toBeNull();
    expect(area[1]!.getAttribute('role')).toBe('radiogroup');
    expect(area[1]!.getAttribute('aria-label')).toBe('强调色');
    expect([...accent].filter(el => el.tabIndex === 0)).toEqual([accent[3]]);
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    document.activeElement!.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(false);
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(change).toHaveBeenCalledTimes(1);
    arrows('End');
    arrows('ArrowRight');
    arrows('Home');
    arrows('ArrowLeft');
    expect(change.mock.calls).toEqual([[3], [4], [0]]);
    expect(document.activeElement).toBe(accent[0]);
    expect(primary[1]!.getAttribute('aria-checked')).toBe('true');
    act(() => accent[4]!.click());
    expect(accent[4]!.getAttribute('aria-checked')).toBe('true');
    expect(host.querySelector('[aria-label="#AA4E13"]')).not.toBeNull();
    expect(change.mock.calls).toEqual([[3], [4], [0], [4]]);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
