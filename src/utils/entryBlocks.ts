import type { JournalEntry } from '../types/journal';

export interface EntryBlock {
  root: JournalEntry;
  children: JournalEntry[];
}

export interface BlockSortedEntry {
  entry: JournalEntry;
  isUnderDoneParent: boolean;
  isInDoneBlock: boolean;
}

export interface SortedEntriesByBlockResult {
  items: BlockSortedEntry[];
  entries: JournalEntry[];
  activeBlocks: EntryBlock[];
  doneBlocks: EntryBlock[];
  activeEntryCount: number;
}

export function compareEntriesByOrder(
  a: JournalEntry,
  b: JournalEntry
): number {
  return a.order - b.order || a.createdAt - b.createdAt;
}

/**
 * Groups an already-ordered list of entries into parent/child blocks
 * without re-sorting.
 * - Any entry with indent !== 1 starts a new block as `root`.
 * - Consecutive indent === 1 entries attach to the immediately preceding
 *   non-indented root as `children`.
 * - A leading orphan indent === 1 entry (with no parent above it) is kept
 *   as its own standalone block so it is never lost.
 */
export function groupOrderedEntriesIntoBlocks(
  orderedEntries: JournalEntry[]
): EntryBlock[] {
  const blocks: EntryBlock[] = [];

  for (const entry of orderedEntries) {
    const isChild = (entry.indent ?? 0) === 1;
    const prevBlock = blocks[blocks.length - 1];

    if (isChild && prevBlock && (prevBlock.root.indent ?? 0) !== 1) {
      prevBlock.children.push(entry);
    } else {
      blocks.push({ root: entry, children: [] });
    }
  }

  return blocks;
}

/**
 * Sorts entries by `order` ascending (tie-break `createdAt` ascending)
 * and groups them into parent/child blocks.
 */
export function groupEntriesIntoBlocks(entries: JournalEntry[]): EntryBlock[] {
  if (entries.length === 0) return [];
  const sorted = [...entries].sort(compareEntriesByOrder);
  return groupOrderedEntriesIntoBlocks(sorted);
}

/**
 * Flattens an array of blocks back into a sequential entry list.
 */
export function flattenEntryBlocks(blocks: EntryBlock[]): JournalEntry[] {
  const result: JournalEntry[] = [];
  for (const block of blocks) {
    result.push(block.root);
    for (const child of block.children) {
      result.push(child);
    }
  }
  return result;
}

/**
 * Block-aware completion & cancellation sorting:
 * - Blocks whose `root.status` is neither `'done'` nor `'cancelled'` (`activeBlocks`) stay at the top.
 * - Blocks whose `root.status === 'done'` follow active blocks.
 * - Blocks whose `root.status === 'cancelled'` settle at the very bottom of the list.
 * - Within an active block, children settle in order: active -> done -> cancelled.
 * - Marks each child of a done/cancelled parent with `isUnderDoneParent: true`.
 */
function getChildStatusRank(status: JournalEntry['status']): number {
  if (status === 'cancelled') return 2;
  if (status === 'done') return 1;
  return 0;
}

export function sortEntriesByBlock(
  entries: JournalEntry[]
): SortedEntriesByBlockResult {
  const rawBlocks = groupEntriesIntoBlocks(entries);

  const activeBlocks: EntryBlock[] = [];
  const doneOnlyBlocks: EntryBlock[] = [];
  const cancelledBlocks: EntryBlock[] = [];

  for (const block of rawBlocks) {
    if (block.root.status === 'cancelled') {
      cancelledBlocks.push({
        root: block.root,
        children: [...block.children],
      });
    } else if (block.root.status === 'done') {
      doneOnlyBlocks.push({
        root: block.root,
        children: [...block.children],
      });
    } else {
      const sortedChildren = [...block.children].sort((a, b) => {
        const aRank = getChildStatusRank(a.status);
        const bRank = getChildStatusRank(b.status);
        if (aRank !== bRank) return aRank - bRank;
        return compareEntriesByOrder(a, b);
      });
      activeBlocks.push({
        root: block.root,
        children: sortedChildren,
      });
    }
  }

  const settledBlocks = [...doneOnlyBlocks, ...cancelledBlocks];
  const items: BlockSortedEntry[] = [];
  let activeEntryCount = 0;

  for (const block of activeBlocks) {
    items.push({
      entry: block.root,
      isUnderDoneParent: false,
      isInDoneBlock: false,
    });
    activeEntryCount += 1;
    for (const child of block.children) {
      items.push({
        entry: child,
        isUnderDoneParent: false,
        isInDoneBlock: false,
      });
      activeEntryCount += 1;
    }
  }

  for (const block of settledBlocks) {
    items.push({
      entry: block.root,
      isUnderDoneParent: false,
      isInDoneBlock: true,
    });
    for (const child of block.children) {
      items.push({
        entry: child,
        isUnderDoneParent: true,
        isInDoneBlock: true,
      });
    }
  }

  return {
    items,
    entries: items.map((item) => item.entry),
    activeBlocks,
    doneBlocks: settledBlocks,
    activeEntryCount,
  };
}
