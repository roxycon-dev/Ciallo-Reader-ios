import { useEffect, useRef } from 'react';
import { createReadingTimer } from '@core/reader/readingTimer';
import type { ReadingIdentity } from '@core/reader/readingStatisticsWriter';
import { getReadingStatisticsWriter } from '@platform/readingStatisticsRuntime';
import { getPlatform } from '@platform/index';
import { getBookRepository } from '@ui/state/appStore';
import { showToast } from '@ui/toast';

export function useReadingStatistics({
  bookId, title, onlineBook = null, enabled = true, onRestTick,
}: ReadingIdentity & { enabled?: boolean; onRestTick?: (seconds: number) => void }): void {
  const rest = useRef(onRestTick);
  useEffect(() => { rest.current = onRestTick; }, [onRestTick]);
  useEffect(() => {
    const repo = getBookRepository(); if (!enabled || !repo || !title.trim()) return;
    const platform = getPlatform(), identity = { bookId, title, onlineBook };
    const sink = getReadingStatisticsWriter(repo);
    let reportedError = false;
    const failure = (): void => { if (!reportedError) { reportedError = true; showToast('阅读统计保存失败，请检查存储空间后重试'); } };
    const timer = createReadingTimer(bookId, title, {
      visibility: { start() {}, stop() {}, subscribe: (listener) => platform.appLifecycle.subscribe(listener) },
      screenOn: () => platform.appLifecycle.isForeground(),
      onFlush: (seconds) => { void sink.recordTime(identity, seconds).catch(failure); },
      onSessionEnd: (session) => { void sink.recordSession(identity, session).catch(failure); },
      onRestTick: (seconds) => rest.current?.(seconds),
    }, { active: platform.appLifecycle.isForeground(), elapsed: 0, lastFlush: 0, sessionStartMs: 0, sessionStartHour: -1 });
    return () => timer.stop();
  }, [bookId, title, onlineBook, enabled]);
}
