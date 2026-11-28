import { existsSync } from 'node:fs';
import path from 'node:path';

/** Use the pinned release in local and CI runs. Exploratory files can come from the sibling checkout. */
export function androidReference(relative: string): string {
  const snapshot = path.resolve(import.meta.dirname, '../reference/android', relative);
  if (existsSync(snapshot)) return snapshot;
  const live = path.resolve(import.meta.dirname, '../../../novel-reader', relative);
  return existsSync(live) ? live : snapshot;
}
