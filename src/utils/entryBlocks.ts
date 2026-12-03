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
 * Block-aware completion sorting:
 * - Blocks whose `root.status !== 'done'` (`activeBlocks`) stay at the top.
 * - Blocks whose `root.status === 'done'` (`doneBlocks`) move together with
 *   all of their indented `children` to the bottom.
 * - Within an active block, completed (`status === 'done'`) children settle
 *   at the end of that parent's `children` without leaving the parent block.
 * - Marks each child of a done parent with `isUnderDoneParent: true`.
 */
export function sortEntriesByBlock(
  entries: JournalEntry[]
): SortedEntriesByBlockResult {
  const rawBlocks = groupEntriesIntoBlocks(entries);

  const activeBlocks: EntryBlock[] = [];
  const doneBlocks: EntryBlock[] = [];

  for (const block of rawBlocks) {
    if (block.root.status === 'done') {
      doneBlocks.push({
        root: block.root,
        children: [...block.children],
      });
    } else {
      const sortedChildren = [...block.children].sort((a, b) => {
        const aDone = a.status === 'done' ? 1 : 0;
        const bDone = b.status === 'done' ? 1 : 0;
        if (aDone !== bDone) return aDone - bDone;
        return compareEntriesByOrder(a, b);
      });
      activeBlocks.push({
        root: block.root,
        children: sortedChildren,
      });
    }
  }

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

  for (const block of doneBlocks) {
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
    doneBlocks,
    activeEntryCount,
  };
}
