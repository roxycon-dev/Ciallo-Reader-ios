import { createPortal } from 'react-dom';
import { useAppStore } from '@ui/state/appStore';

/** Android MainActivity draws #FF9E0D over the app at 65% of the selected intensity. */
export function BlueLightOverlay() {
  const strength = useAppStore((s) => s.blueLightFilter ? s.blueLightAlpha : 0);
  if (!(strength > 0)) return null;

  return createPortal(
    <div
      aria-hidden="true"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 2147483647,
        pointerEvents: 'none',
        backgroundColor: '#ff9e0d',
        opacity: Math.min(strength, 1) * 0.65,
      }}
    />,
    document.body,
  );
}
