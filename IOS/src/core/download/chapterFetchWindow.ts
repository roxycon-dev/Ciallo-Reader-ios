import { throwIfAborted } from './abortable';

// Kotlin ChapterEpub: a global gate by source ID, not one pool per active book.
// PublicNovelSource is plain HTML; other generated sources use the smaller API cap.
const publicSites = new Set(['quanben', 'ihuaben', 'sfacg']);
const gates = new Map<string, { active: number; waiting: Set<() => void> }>();

export async function withChapterPermit<T>(sourceId: string, signal: AbortSignal | undefined, run: () => Promise<T>): Promise<T> {
  throwIfAborted(signal);
  const gate = gates.get(sourceId) ?? { active: 0, waiting: new Set<() => void>() };
  gates.set(sourceId, gate);
  if (gate.active < (publicSites.has(sourceId) ? 6 : 4)) {
    gate.active++;
  } else {
    // Transfer the released permit directly to the oldest waiter. A queued
    // cancellation removes itself and never takes a permit from a later book.
    await new Promise<void>((resolve, reject) => {
      const start = () => {
        signal?.removeEventListener('abort', cancel);
        resolve();
      };
      const cancel = () => {
        gate.waiting.delete(start);
        reject(new DOMException('任务已暂停', 'AbortError'));
      };
      gate.waiting.add(start);
      signal?.addEventListener('abort', cancel, { once: true });
    });
  }
  try {
    throwIfAborted(signal);
    return await run();
  } finally {
    const next = gate.waiting.values().next().value;
    if (next) {
      gate.waiting.delete(next);
      next();
    } else if (--gate.active === 0) {
      gates.delete(sourceId);
    }
  }
}

type Outcome<T> = { ok: true; value: T } | { ok: false; error: unknown };

/**
 * Hold at most a sliding window of results (including the entry being written).
 * Observe every rejection immediately, but surface it only at its directory
 * position. The consumer alone touches the ZIP, its asset index and progress.
 */
export async function consumeChaptersInOrder<T>(
  count: number, window: number, signal: AbortSignal | undefined,
  fetch: (index: number, signal: AbortSignal) => Promise<T>,
  consume: (index: number, result: T) => Promise<void>,
): Promise<void> {
  throwIfAborted(signal);
  const group = new AbortController();
  const stop = () => group.abort();
  signal?.addEventListener('abort', stop, { once: true });
  const pending: Array<Promise<Outcome<T>>> = [];
  let next = 0;
  const fill = () => {
    throwIfAborted(group.signal);
    while (next < count && pending.length < window) {
      const index = next++;
      pending.push(Promise.resolve().then(() => fetch(index, group.signal)).then(
        (value) => ({ ok: true as const, value }),
        (error: unknown) => ({ ok: false as const, error }),
      ));
    }
  };
  try {
    fill();
    for (let index = 0; index < count; index++) {
      const result = await pending.shift()!;
      throwIfAborted(group.signal);
      if (!result.ok) throw result.error;
      await consume(index, result.value);
      fill();
    }
  } finally {
    signal?.removeEventListener('abort', stop);
    stop();
    // Do not race checkpoint writes with the next run or cancellation cleanup.
    await Promise.all(pending);
  }
}
