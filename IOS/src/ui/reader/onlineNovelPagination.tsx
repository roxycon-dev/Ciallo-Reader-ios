import { useCallback, useEffect, useLayoutEffect, useMemo, useState, type RefObject } from 'react';
import { getPlatform } from '@platform/index';
import { createSettingsRepository } from '@core/settings/settingsRepository';
import { getOnlineReaderTarget } from '@core/reader/onlineReaderSession';
import { getLibraryRuntime } from '@core/library/libraryRuntime';
import { tr } from '@core/i18n';
import {
  charOffsetForPage, pageIndexForOffset, PAGE_TURN_SCROLL, PAGE_TURN_TYPES,
  readerThemeColors, readingFontFamilyCss,
} from '@core/reader/readerScreenLogic';
import { onlineNovelMarksKey } from './onlineNovelMarks';
import { useChapterPages } from '@ui/pages/ReaderPage';
import { showToast } from '@ui/components/Toast';
import { useAppStore } from '@ui/state/appStore';

/** Use the offline reader's paginator, but never open or insert a local book. */
export function useOnlineNovelPagination(
  book: string | undefined, chapter: string | undefined, text: string,
  history: boolean, fontOverride: number | null, stage: RefObject<HTMLDivElement | null>,
  displayedIndex?: number,
) {
  const [prefs, setPrefs] = useState({
    loadedFor: '', mode: PAGE_TURN_SCROLL, fontSize: 17, family: 0, theme: 1, margin: 16, lineHeight: 28,
  });
  const [chosenMode, setChosenMode] = useState<number | null>(null);
  useEffect(() => {
    if (!book) return;
    let cancelled = false;
    void (async () => {
      const repo = createSettingsRepository(getPlatform().db);
      const [mode, fontSize, family, theme, margin, lineHeight] = await Promise.all([
        repo.getInt('page_turn_mode'), repo.getFloat('font_size'), repo.getInt('font_family_index'),
        repo.getInt('reader_theme'), repo.getInt('margin_horizontal'), repo.getFloat('line_height'),
      ]);
      if (!cancelled) setPrefs({ loadedFor: book, mode, fontSize, family, theme, margin, lineHeight });
    })().catch(() => { /* Missing preferences: retain the original scrolling reader. */ });
    return () => { cancelled = true; };
  }, [book]);
  const mode = chosenMode ?? prefs.mode;
  const key = useMemo(() => book && chapter
    ? 'online_reader_positions:paged' + onlineNovelMarksKey(book, chapter) : '', [book, chapter]);
  const [cursor, setCursor] = useState<{ key: string; offset: number } | null>(null);
  const chooseMode = (next: number, anchor?: number) => {
    if (!PAGE_TURN_TYPES.some(type => type.id === next)) return;
    if (anchor !== undefined && key) setCursor({ key, offset: anchor });
    setChosenMode(next);
    useAppStore.getState().setPageTurnMode(next);
    void (async () => {
      await createSettingsRepository(getPlatform().db).setInt('page_turn_mode', next);
    })().catch(() => showToast(tr('翻页模式仅本次生效')));
  };
  const enabled = Boolean(book && chapter && text.trim() && mode !== PAGE_TURN_SCROLL
    && PAGE_TURN_TYPES.some(type => type.id === mode));
  const fontSize = fontOverride ?? prefs.fontSize;
  const fontFamily = readingFontFamilyCss(prefs.family, null);
  const lineHeight = Math.max(Math.round(fontSize * 1.2), prefs.lineHeight);
  const margin = Math.max(0, Math.min(60, prefs.margin));
  const [box, setBox] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const node = stage.current;
    if (!enabled || !node) return;
    const measure = () => {
      const width = node.clientWidth;
      const height = node.clientHeight;
      setBox(old => old.width === width && old.height === height ? old : { width, height });
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(node);
    window.addEventListener('resize', measure);
    return () => { observer?.disconnect(); window.removeEventListener('resize', measure); };
  }, [enabled, stage]);
  const request = useMemo(() => ({
    content: enabled ? text : '', widthPx: Math.max(0, box.width - margin * 2 - 2),
    heightPx: Math.max(0, box.height - 12), fontSizePx: fontSize,
    lineHeightPx: lineHeight, fontFamilyKey: fontFamily, titleReservePx: 0, isScrollMode: !enabled,
  }), [enabled, text, box, margin, fontSize, lineHeight, fontFamily]);
  const pages = useChapterPages(request);
  // The original source text and all marks use UTF-16 offsets. A settings or
  // orientation change therefore keeps the same passage rather than page N.
  const restored = useMemo(() => {
    if (!enabled || !key || !history) return 0;
    try {
      const n = Number(getPlatform().keyValue.get(key));
      return Number.isSafeInteger(n) && n > 0 && n < text.length ? n : 0;
    } catch { return 0; }
  }, [enabled, key, history, text.length]);
  const offset = cursor?.key === key ? cursor.offset : restored;
  const index = pageIndexForOffset(pages, offset);
  const seek = useCallback((offset: number) => {
    if (!key || !enabled) return;
    setCursor({ key, offset });
    if (history) {
      try { getPlatform().keyValue.set(key, String(offset)); } catch { /* Storage may be full. */ }
    }
  }, [key, enabled, history]);
  const go = (page: number) => {
    if (page >= 0 && page < pages.length) seek(charOffsetForPage(pages, page));
  };
  const [session] = useState(getOnlineReaderTarget);
  const target = getOnlineReaderTarget()?.target;
  const favorites = getLibraryRuntime()?.favorites;
  const [bookmark, setBookmark] = useState<{ key: string; value: boolean } | null>(null);
  const resolved = target && book === `online:${target.sourceId}:${target.comicId}` ? target : null;
  const ready = box.width > 0 && box.height > 0 && pages.length > 0;
  const pageLabel = enabled ? (ready ? index : null) : 0;
  useEffect(() => {
    if (!history || !favorites || !resolved || !chapter || !text.trim() || prefs.loadedFor !== book
        || displayedIndex === undefined || pageLabel === null || session !== getOnlineReaderTarget()
        || session?.chapters[displayedIndex]?.id !== chapter) return;
    // The directory needs the active chapter, but text reflows. Keep its page as a
    // label only: a positive page count would trigger comic completion heuristics.
    // Reading still resumes at the independent character or scroll anchor.
    void favorites.saveProgress(resolved.sourceId, resolved.comicId, chapter, displayedIndex, pageLabel, 0, false)
      .catch((error: unknown) => console.warn('[reader] 在线小说续读位置保存失败', error));
  }, [history, favorites, resolved, chapter, text, prefs.loadedFor, book, displayedIndex, pageLabel, session]);

  useEffect(() => {
    if (!enabled || !favorites || !resolved || !chapter) return;
    let stale = false;
    void favorites.chapterStates(resolved.sourceId, resolved.comicId).then(states => {
      if (!stale) setBookmark({ key, value: states.get(chapter)?.bookmarked ?? false });
    }).catch(() => undefined);
    return () => { stale = true; };
  }, [enabled, resolved, favorites, chapter, key]);
  const bookmarked = bookmark?.key === key && bookmark.value;
  const toggleBookmark = (chapterIndex: number) => {
    if (!favorites || !resolved || !chapter || chapterIndex < 0 || bookmark?.key !== key) return;
    void favorites.setChapterBookmark(resolved.sourceId, resolved.comicId, chapter, chapterIndex, !bookmarked)
      .then(() => {
        setBookmark(current => current?.key === key ? { key, value: !bookmarked } : current);
        showToast(tr(bookmarked ? '已取消书签' : '已添加书签'));
      }).catch(() => showToast(tr('书签保存失败')));
  };
  return {
    enabled, mode, chooseMode, pages, index, offset, seek, go, bookmarked, toggleBookmark,
    fontSize, fontFamily, lineHeight, margin, theme: readerThemeColors(prefs.theme),
    ready,
  };
}
