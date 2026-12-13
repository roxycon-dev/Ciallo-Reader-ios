import type { BookRepository } from '@core/library/bookRepository';
import type { LibraryLocalBook, ReadingDestination, ReadingRecordMetadata } from '@core/library/libraryReadingRecords';
import type { ReadingSessionRow } from '@core/library/readingSessionTypes';
import { contentMutationGate } from '@core/library/contentMutationGate';
import { ReadingTimeSlices } from '@core/data/readingTimeSlices';
import type { PreferencesManager } from '@core/settings/settingsRepository';
import type { PrivacyService } from '@core/privacy/privacyService';

export interface ReadingIdentity { bookId: number | null; title: string; onlineBook?: ReadingDestination | null }

/** One queue for timer flushes and session rows; sessions never increment totals a second time. */
export class ReadingStatisticsWriter {
  private tail: Promise<unknown> = Promise.resolve();
  constructor(
    private readonly repo: BookRepository,
    private readonly prefs: PreferencesManager,
    private readonly privacy: PrivacyService,
    private readonly metadata: ReadingRecordMetadata,
  ) {}
  private enqueue(operation: () => Promise<void>): Promise<void> {
    const task = this.tail.catch(() => {}).then(operation); this.tail = task.catch(() => {}); return task;
  }
  private async mayRecord(identity: ReadingIdentity): Promise<{ local: LibraryLocalBook | null } | false> {
    if (await this.prefs.incognitoBrowsingEnabled()) return false;
    const privacy = await this.privacy.ready();
    if (identity.bookId === null) return { local: null };
    const book = await this.repo.getBook(identity.bookId);
    if (!book) return false;
    const local = { ...book, id: identity.bookId, author: book.author ?? '' };
    if (!privacy.enabled) return { local };
    const category = await this.repo.getCategoryByName(book.category ?? '默认');
    return !category?.isProtected ? { local } : false;
  }

  // Match MainViewModel.recordTime: preserve the destination for each day's
  // actual record, before a same-title favorite or search can substitute it.
  private async rememberDestination(identity: ReadingIdentity, local: LibraryLocalBook | null, date: string, epoch: number): Promise<void> {
    if (!local && identity.onlineBook?.title !== identity.title) return;
    const record = local
      ? await this.repo.getReadingRecordForBookAndDate(local.id, date)
      : await this.repo.getReadingRecordForTitleAndDate(identity.title, date);
    if (record?.id == null || epoch !== contentMutationGate.epoch) return;
    if (local) await this.metadata.rememberLocal(local, record.id);
    else if (identity.onlineBook) await this.metadata.remember(identity.onlineBook, null, record.id);
  }
  recordTime(identity: ReadingIdentity, seconds: number, end = Date.now()): Promise<void> {
    const epoch = contentMutationGate.epoch;
    if (!Number.isSafeInteger(seconds) || seconds <= 0 || seconds > 7 * 86_400 || !Number.isFinite(end)) return Promise.resolve();
    const slices = ReadingTimeSlices.split(end - seconds * 1000, end, seconds);
    return this.enqueue(async () => {
      if (epoch !== contentMutationGate.epoch) return;
      const reading = await this.mayRecord(identity);
      if (!reading) return;
      const added = await this.repo.addReadingTime(identity.bookId, identity.title, slices, epoch, this.prefs);
      if (!added || epoch !== contentMutationGate.epoch) return;
      await this.prefs.setTotalReadTimeSeconds((await this.repo.totalRecordedSeconds()) + await this.prefs.legacyUnattributedSeconds);
      for (const slice of slices) {
        if (epoch !== contentMutationGate.epoch) return;
        await this.prefs.setDailyReadTime(slice.date, await this.repo.recordedSecondsForDate(slice.date));
        // Cache failures must not cause the already-committed seconds to be retried.
        if (slice.seconds > 0) await this.rememberDestination(identity, reading.local, slice.date, epoch).catch(() => {});
      }
    });
  }
  recordSession(identity: ReadingIdentity, session: ReadingSessionRow): Promise<void> {
    const epoch = contentMutationGate.epoch;
    if (!Number.isSafeInteger(session.durationSeconds) || session.durationSeconds <= 0 || session.durationSeconds > 7 * 86_400) return Promise.resolve();
    return this.enqueue(async () => {
      if (epoch !== contentMutationGate.epoch || !(await this.mayRecord(identity))) return;
      await this.repo.addReadingSession({ ...session, bookId: identity.bookId, bookTitle: identity.title }, epoch);
    });
  }
  settled(): Promise<unknown> { return this.tail; }
}
