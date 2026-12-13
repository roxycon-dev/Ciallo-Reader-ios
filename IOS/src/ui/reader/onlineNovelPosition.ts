import type { KeyValueStore } from '@platform/interfaces';
import { onlineNovelMarksKey } from './onlineNovelMarks';

type PositionStore = Pick<KeyValueStore, 'get' | 'set'>;

/** Android 1.7.1 OnlineBookReader: mode + SHA-256(book, NUL, chapter). */
export function onlineNovelScrollKey(book: string, chapter: string): string {
  return 'online_reader_positions:scroll' + onlineNovelMarksKey(book, chapter);
}

/**
 * Bind to the displayed body, never to the pending request. Keep the last
 * observed offset for teardown: React may already have replaced the old text
 * with a shorter chapter by the time its effect is cleaned up.
 */
export function trackOnlineNovelPosition(
  node: HTMLElement,
  book: string,
  chapter: string,
  store: PositionStore | null,
): (() => void) | undefined {
  if (!store || !book || !chapter) return undefined;
  const key = onlineNovelScrollKey(book, chapter);
  let saved = 0;
  try {
    const raw = Number(store.get(key));
    if (Number.isSafeInteger(raw) && raw > 0 && raw < 2_147_483_647) saved = raw;
  } catch {
    return undefined;
  }
  const limit = () => Math.max(0, node.scrollHeight - node.clientHeight);
  const offset = () => Math.round(Math.max(0, Math.min(limit(), node.scrollTop)));
  // Preferences resolve asynchronously. Don't rewind someone who has
  // already scrolled or followed a listening/annotation link.
  const alreadyMoved = offset() > 0;
  if (!alreadyMoved && saved > 0) node.scrollTop = Math.min(saved, limit());
  let latest = saved;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    clearTimeout(timer);
    if (latest === saved) return;
    try {
      store.set(key, String(latest));
      saved = latest;
    } catch {
      // A full/blocked web store must not stop reading or navigation.
    }
  };
  const onScroll = () => {
    if (node.clientHeight <= 0 || limit() === 0) return;
    latest = offset();
    clearTimeout(timer);
    if (latest !== saved) timer = setTimeout(flush, 180);
  };
  const onVisibility = () => {
    if (document.hidden) flush();
  };
  if (alreadyMoved) onScroll();
  node.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', onVisibility);
  return () => {
    node.removeEventListener('scroll', onScroll);
    window.removeEventListener('pagehide', flush);
    document.removeEventListener('visibilitychange', onVisibility);
    flush();
  };
}
