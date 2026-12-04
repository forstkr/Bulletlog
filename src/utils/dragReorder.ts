import type { JournalEntry } from '../types/journal';

export const INDENT_ENTER_PX = 26;
export const INDENT_EXIT_PX = 12;
export const OUTDENT_ENTER_PX = -26;
export const OUTDENT_EXIT_PX = -12;

export function resolveHorizontalIntent(
  startIndent: 0 | 1,
  prevIntent: 0 | 1,
  deltaX: number
): 0 | 1 {
  if (startIndent === 0) {
    if (prevIntent === 0) {
      return deltaX >= INDENT_ENTER_PX ? 1 : 0;
    }
    return deltaX <= INDENT_EXIT_PX ? 0 : 1;
  }

  if (prevIntent === 1) {
    return deltaX <= OUTDENT_ENTER_PX ? 0 : 1;
  }
  return deltaX >= OUTDENT_EXIT_PX ? 1 : 0;
}

export function resolveDropIndentAtSlot(
  remaining: JournalEntry[],
  insertIdx: number,
  horizontalIntent: 0 | 1
): 0 | 1 {
  const clampedIdx = Math.max(0, Math.min(insertIdx, remaining.length));
  const hasParentAbove =
    clampedIdx > 0 &&
    remaining.slice(0, clampedIdx).some((item) => (item.indent ?? 0) !== 1);

  if (!hasParentAbove) {
    return 0;
  }

  const nextItem = remaining[clampedIdx];
  if (nextItem && (nextItem.indent ?? 0) === 1) {
    return 1;
  }

  return horizontalIntent;
}

export function buildSingleEntryDropResult(
  remaining: JournalEntry[],
  sourceItem: JournalEntry,
  insertIdx: number,
  dropIndent: 0 | 1,
  doneEntries: JournalEntry[]
): {
  nextList: JournalEntry[];
  indicator: {
    targetId: string;
    position: 'before' | 'after';
    indent: 0 | 1;
  } | null;
} {
  if (remaining.length === 0) {
    return {
      nextList: [sourceItem, ...doneEntries],
      indicator: null,
    };
  }

  const clampedIdx = Math.max(0, Math.min(insertIdx, remaining.length));
  const indicator =
    clampedIdx === 0
      ? {
          targetId: remaining[0].id,
          position: 'before' as const,
          indent: dropIndent,
        }
      : {
          targetId: remaining[clampedIdx - 1].id,
          position: 'after' as const,
          indent: dropIndent,
        };

  const movedItem: JournalEntry = { ...sourceItem, indent: dropIndent };
  const nextActive = [
    ...remaining.slice(0, clampedIdx),
    movedItem,
    ...remaining.slice(clampedIdx),
  ];

  return {
    nextList: [...nextActive, ...doneEntries],
    indicator,
  };
}
