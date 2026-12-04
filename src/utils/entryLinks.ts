import type { JournalEntry } from '../types/journal';

/**
 * Finds the active counterpart linked between a Monthly Log task and a Daily Log task.
 * A link is valid only when both items are tasks, neither is migrated/scheduled,
 * and `monthly.migratedToId === daily.id && daily.sourceMonthlyId === monthly.id`.
 */
export function findLinkedCounterpart(
  entries: JournalEntry[],
  entry: JournalEntry
): JournalEntry | undefined {
  if (
    entry.type !== 'task' ||
    entry.status === 'migrated' ||
    entry.status === 'scheduled'
  ) {
    return undefined;
  }

  if (entry.scope === 'daily' && entry.sourceMonthlyId) {
    return entries.find(
      (m) =>
        m.id === entry.sourceMonthlyId &&
        m.scope === 'monthly' &&
        m.type === 'task' &&
        m.migratedToId === entry.id &&
        m.status !== 'migrated' &&
        m.status !== 'scheduled'
    );
  }

  if (entry.scope === 'monthly' && entry.migratedToId) {
    return entries.find(
      (d) =>
        d.id === entry.migratedToId &&
        d.scope === 'daily' &&
        d.type === 'task' &&
        d.sourceMonthlyId === entry.id &&
        d.status !== 'migrated' &&
        d.status !== 'scheduled'
    );
  }

  return undefined;
}

/**
 * Given a Monthly Log entry, returns its actively linked Daily Log counterpart if present.
 */
export function findLinkedDailyForMonthly(
  entries: JournalEntry[],
  entry: JournalEntry
): JournalEntry | undefined {
  return entry.scope === 'monthly'
    ? findLinkedCounterpart(entries, entry)
    : undefined;
}

/**
 * Returns true if `entry` is an open Daily Log task whose linked Monthly Log
 * original is also still open (used to prevent double-counting in badges/review lists).
 */
export function isLinkedDailyDuplicateOfOpenMonthly(
  entry: JournalEntry,
  openMonthlyIds: ReadonlySet<string>
): boolean {
  return (
    entry.scope === 'daily' &&
    entry.type === 'task' &&
    entry.status === 'open' &&
    Boolean(entry.sourceMonthlyId && openMonthlyIds.has(entry.sourceMonthlyId))
  );
}

/**
 * Returns the deletion batch for `entry`: `[entry, linked]` when actively linked
 * to a counterpart, or `[entry]` otherwise.
 */
export function getLinkedDeleteBatch(
  entries: JournalEntry[],
  entry: JournalEntry
): JournalEntry[] {
  const linked = findLinkedCounterpart(entries, entry);
  return linked ? [entry, linked] : [entry];
}
