import type { OrderedChapter } from '../library/comicReadingLogic';
import { ChapterReadState, type ChapterReadStateCode } from '../library/favoriteTypes';

export type DirectoryFilter = 'all' | 'unread' | 'bookmarked' | 'missing';

/** ComicChaptersScreen.kt:211-226. Ordinals are in reading order, not screen order. */
export function filterChapterDirectory(
  rows: OrderedChapter[],
  query: string,
  filter: DirectoryFilter,
  states: ReadonlyMap<string, ChapterReadStateCode>,
  bookmarks: ReadonlySet<string>,
  downloaded: ReadonlySet<string>,
): OrderedChapter[] {
  const needle = query.trim().toLowerCase();
  if (!needle && filter === 'all') return rows;
  return rows.filter(({ chapter, order }) => {
    if (needle && String(order + 1) !== needle && !chapter.title.toLowerCase().includes(needle)
      && !chapter.volume?.toLowerCase().includes(needle)) return false;
    switch (filter) {
      case 'all': return true;
      case 'unread': return (states.get(chapter.id) ?? ChapterReadState.UNREAD) === ChapterReadState.UNREAD;
      case 'bookmarked': return bookmarks.has(chapter.id);
      case 'missing': return !chapter.external && !downloaded.has(chapter.id);
    }
  });
}

/** Toggle only the current matches. Previously selected chapters outside the filter stay selected. */
export function updateVisibleSelection(
  selected: ReadonlySet<string>,
  visible: ReadonlySet<string>,
  action: 'select' | 'clear' | 'invert',
): Set<string> {
  const next = new Set(selected);
  for (const id of visible) {
    if (action === 'clear' || (action === 'invert' && selected.has(id))) next.delete(id);
    else next.add(id);
  }
  return next;
}
