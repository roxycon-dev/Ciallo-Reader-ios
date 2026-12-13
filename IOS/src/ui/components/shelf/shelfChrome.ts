import { useLayoutEffect } from 'react';
import { SHELF_ACTION_EXIT_MS } from '@core/ui/designTokens';
import type { ShelfPhaseCode } from './ShelfSelectionState';

// Shared by HomePage's selection reducer and the standalone ShelfSelectionHost.
type ChromeListener = (visible: boolean) => void;
const chromeListeners = new Set<ChromeListener>();
let tabBarVisibleState = true;

export const shelfChrome = {
  get tabBarVisible(): boolean {
    return tabBarVisibleState;
  },
  subscribe(listener: ChromeListener): () => void {
    chromeListeners.add(listener);
    return () => {
      chromeListeners.delete(listener);
    };
  },
  setTabBarVisible(visible: boolean): void {
    if (visible === tabBarVisibleState) return;
    tabBarVisibleState = visible;
    for (const listener of [...chromeListeners]) listener(visible);
  },
};

/** ShelfSelectionHost.kt:846–854. A phase transition isn't an unmount:
 * SELECTING → DRAGGING must never restore the regular dock, even for one frame. */
export function useShelfDockVisibility(phase: ShelfPhaseCode, reduceMotion: boolean) {
  useLayoutEffect(() => {
    if (phase === 'BROWSE' && !reduceMotion && !shelfChrome.tabBarVisible) {
      const timer = window.setTimeout(() => shelfChrome.setTabBarVisible(true), SHELF_ACTION_EXIT_MS);
      return () => window.clearTimeout(timer);
    }
    shelfChrome.setTabBarVisible(phase === 'BROWSE');
  }, [phase, reduceMotion]);
  useLayoutEffect(() => () => shelfChrome.setTabBarVisible(true), []);
}
