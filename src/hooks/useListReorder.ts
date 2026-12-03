import {
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { JournalEntry } from '../types/journal';
import {
  type EntryBlock,
  flattenEntryBlocks,
  groupOrderedEntriesIntoBlocks,
} from '../utils/entryBlocks';

export type DropPosition = 'before' | 'after';

export interface DropIndicator {
  targetId: string;
  position: DropPosition;
  targetBlockRootId?: string;
}

export interface EntryDragProps {
  showHandle: boolean;
  canDrag: boolean;
  isDragging: boolean;
  dropPosition: DropPosition | null;
  onHandlePointerDown: (e: ReactPointerEvent<HTMLButtonElement>) => void;
}

export function useListReorder(
  items: JournalEntry[],
  onReorder: (orderedEntries: JournalEntry[]) => void | Promise<void>
) {
  const { activeBlocks, doneBlocks, activeEntries, doneEntries, doneBlockEntryIds } =
    useMemo(() => {
      const blocks = groupOrderedEntriesIntoBlocks(items);
      const nextActiveBlocks: EntryBlock[] = [];
      const nextDoneBlocks: EntryBlock[] = [];

      for (const block of blocks) {
        if (block.root.status === 'done') {
          nextDoneBlocks.push(block);
        } else {
          nextActiveBlocks.push(block);
        }
      }

      const nextActiveEntries = flattenEntryBlocks(nextActiveBlocks);
      const nextDoneEntries = flattenEntryBlocks(nextDoneBlocks);
      const nextDoneIds = new Set(nextDoneEntries.map((entry) => entry.id));

      return {
        activeBlocks: nextActiveBlocks,
        doneBlocks: nextDoneBlocks,
        activeEntries: nextActiveEntries,
        doneEntries: nextDoneEntries,
        doneBlockEntryIds: nextDoneIds,
      };
    }, [items]);

  const [draggingIds, setDraggingIds] = useState<Set<string>>(new Set());
  const [dropIndicator, setDropIndicator] = useState<DropIndicator | null>(null);

  const itemsRef = useRef(items);
  itemsRef.current = items;
  const activeBlocksRef = useRef(activeBlocks);
  activeBlocksRef.current = activeBlocks;
  const activeEntriesRef = useRef(activeEntries);
  activeEntriesRef.current = activeEntries;
  const doneEntriesRef = useRef(doneEntries);
  doneEntriesRef.current = doneEntries;
  const doneBlockEntryIdsRef = useRef(doneBlockEntryIds);
  doneBlockEntryIdsRef.current = doneBlockEntryIds;
  const onReorderRef = useRef(onReorder);
  onReorderRef.current = onReorder;

  const dropIndicatorRef = useRef<DropIndicator | null>(null);
  const cleanupListenersRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      cleanupListenersRef.current?.();
    };
  }, []);

  const canMoveEntry = useCallback(
    (entry: JournalEntry, direction: 'up' | 'down'): boolean => {
      if (doneBlockEntryIds.has(entry.id) || entry.status === 'done') {
        return false;
      }

      if ((entry.indent ?? 0) !== 1) {
        const blockIdx = activeBlocks.findIndex((b) => b.root.id === entry.id);
        if (blockIdx === -1) return false;
        return direction === 'up'
          ? blockIdx > 0
          : blockIdx < activeBlocks.length - 1;
      }

      const entryIdx = activeEntries.findIndex((item) => item.id === entry.id);
      if (entryIdx === -1) return false;

      if (direction === 'up') {
        for (let i = entryIdx - 1; i >= 0; i -= 1) {
          if (activeEntries[i].status !== 'done') return true;
        }
        return false;
      }

      for (let i = entryIdx + 1; i < activeEntries.length; i += 1) {
        if (activeEntries[i].status !== 'done') return true;
      }
      return false;
    },
    [activeBlocks, activeEntries, doneBlockEntryIds]
  );

  const moveEntry = useCallback(
    (entry: JournalEntry, direction: 'up' | 'down') => {
      if (doneBlockEntryIds.has(entry.id) || entry.status === 'done') {
        return;
      }

      // Parent entry (indent !== 1): move entire block together
      if ((entry.indent ?? 0) !== 1) {
        const blockIdx = activeBlocks.findIndex((b) => b.root.id === entry.id);
        if (blockIdx === -1) return;

        const targetBlockIdx =
          direction === 'up' ? blockIdx - 1 : blockIdx + 1;
        if (targetBlockIdx < 0 || targetBlockIdx >= activeBlocks.length) return;

        const nextActiveBlocks = [...activeBlocks];
        const [movedBlock] = nextActiveBlocks.splice(blockIdx, 1);
        nextActiveBlocks.splice(targetBlockIdx, 0, movedBlock);

        const nextList = [
          ...flattenEntryBlocks(nextActiveBlocks),
          ...doneEntries,
        ];
        void onReorder(nextList);
        return;
      }

      // Indented child entry (indent === 1): move only this child entry
      const entryIdx = activeEntries.findIndex((item) => item.id === entry.id);
      if (entryIdx === -1) return;

      let targetIdx = -1;
      if (direction === 'up') {
        for (let i = entryIdx - 1; i >= 0; i -= 1) {
          if (activeEntries[i].status !== 'done') {
            targetIdx = i;
            break;
          }
        }
      } else {
        for (let i = entryIdx + 1; i < activeEntries.length; i += 1) {
          if (activeEntries[i].status !== 'done') {
            targetIdx = i;
            break;
          }
        }
      }

      if (targetIdx === -1) return;

      const nextActive = [...activeEntries];
      const [moved] = nextActive.splice(entryIdx, 1);
      nextActive.splice(targetIdx, 0, moved);

      const nextList = [...nextActive, ...doneEntries];
      void onReorder(nextList);
    },
    [activeBlocks, activeEntries, doneBlockEntryIds, doneEntries, onReorder]
  );

  const computeParentBlockDropTarget = useCallback(
    (
      clientY: number,
      listContainer: HTMLElement | null
    ): DropIndicator | null => {
      const currentActiveBlocks = activeBlocksRef.current;
      if (currentActiveBlocks.length <= 1) return null;

      const root: ParentNode = listContainer ?? document;
      const elementMap = new Map<string, HTMLElement>();
      root.querySelectorAll<HTMLElement>('[data-entry-id]').forEach((el) => {
        const id = el.dataset.entryId;
        if (id) elementMap.set(id, el);
      });

      const blockMetrics: Array<{
        block: EntryBlock;
        top: number;
        bottom: number;
        lastEntryId: string;
      }> = [];

      for (const block of currentActiveBlocks) {
        const rootEl = elementMap.get(block.root.id);
        if (!rootEl) continue;

        const rootRect = rootEl.getBoundingClientRect();
        let bottom = rootRect.bottom;
        let lastEntryId = block.root.id;

        for (const child of block.children) {
          const childEl = elementMap.get(child.id);
          if (childEl) {
            const childRect = childEl.getBoundingClientRect();
            if (childRect.bottom > bottom) {
              bottom = childRect.bottom;
            }
            lastEntryId = child.id;
          }
        }

        blockMetrics.push({
          block,
          top: rootRect.top,
          bottom,
          lastEntryId,
        });
      }

      if (blockMetrics.length === 0) return null;

      for (const metric of blockMetrics) {
        const midpoint = (metric.top + metric.bottom) / 2;
        if (clientY < midpoint) {
          return {
            targetId: metric.block.root.id,
            position: 'before',
            targetBlockRootId: metric.block.root.id,
          };
        }
      }

      const lastMetric = blockMetrics[blockMetrics.length - 1];
      return {
        targetId: lastMetric.lastEntryId,
        position: 'after',
        targetBlockRootId: lastMetric.block.root.id,
      };
    },
    []
  );

  const computeSingleEntryDropTarget = useCallback(
    (
      clientY: number,
      listContainer: HTMLElement | null
    ): DropIndicator | null => {
      const currentActiveEntries = activeEntriesRef.current;
      if (currentActiveEntries.length <= 1) return null;

      const root: ParentNode = listContainer ?? document;
      const elementMap = new Map<string, HTMLElement>();
      root.querySelectorAll<HTMLElement>('[data-entry-id]').forEach((el) => {
        const id = el.dataset.entryId;
        if (id) elementMap.set(id, el);
      });

      const activeNodes = currentActiveEntries
        .map((item) => {
          const el = elementMap.get(item.id);
          return el ? { id: item.id, rect: el.getBoundingClientRect() } : null;
        })
        .filter(
          (node): node is { id: string; rect: DOMRect } => node !== null
        );

      if (activeNodes.length === 0) return null;

      for (const node of activeNodes) {
        const midpoint = node.rect.top + node.rect.height / 2;
        if (clientY < midpoint) {
          return { targetId: node.id, position: 'before' };
        }
      }

      const lastNode = activeNodes[activeNodes.length - 1];
      return { targetId: lastNode.id, position: 'after' };
    },
    []
  );

  const startPointerDrag = useCallback(
    (entry: JournalEntry, e: ReactPointerEvent<HTMLButtonElement>) => {
      if (
        doneBlockEntryIdsRef.current.has(entry.id) ||
        entry.status === 'done'
      ) {
        return;
      }
      if (e.pointerType === 'mouse' && e.button !== 0) return;

      const isParentDrag = (entry.indent ?? 0) !== 1;
      const sourceBlock = isParentDrag
        ? activeBlocksRef.current.find((b) => b.root.id === entry.id)
        : undefined;

      if (isParentDrag) {
        if (!sourceBlock || activeBlocksRef.current.length <= 1) return;
      } else {
        if (activeEntriesRef.current.length <= 1) return;
      }

      e.preventDefault();
      e.stopPropagation();

      cleanupListenersRef.current?.();

      const sourceId = entry.id;
      const listContainer = e.currentTarget.closest(
        '[data-reorder-list]'
      ) as HTMLElement | null;
      const previousUserSelect = document.body.style.userSelect;
      document.body.style.userSelect = 'none';

      const nextDraggingIds = new Set<string>([sourceId]);
      if (sourceBlock) {
        for (const child of sourceBlock.children) {
          nextDraggingIds.add(child.id);
        }
      }

      setDraggingIds(nextDraggingIds);
      dropIndicatorRef.current = null;
      setDropIndicator(null);

      const handlePointerMove = (moveEvent: PointerEvent) => {
        const nextIndicator = isParentDrag
          ? computeParentBlockDropTarget(moveEvent.clientY, listContainer)
          : computeSingleEntryDropTarget(moveEvent.clientY, listContainer);

        const prev = dropIndicatorRef.current;
        if (
          prev?.targetId !== nextIndicator?.targetId ||
          prev?.position !== nextIndicator?.position ||
          prev?.targetBlockRootId !== nextIndicator?.targetBlockRootId
        ) {
          dropIndicatorRef.current = nextIndicator;
          setDropIndicator(nextIndicator);
        }
      };

      const finishDrag = (commit: boolean) => {
        cleanup();

        const finalTarget = dropIndicatorRef.current;
        dropIndicatorRef.current = null;
        setDraggingIds(new Set());
        setDropIndicator(null);

        if (!commit || !finalTarget) return;

        if (isParentDrag) {
          const targetRootId = finalTarget.targetBlockRootId;
          if (!targetRootId || targetRootId === sourceId) return;

          const currentBlocks = activeBlocksRef.current;
          const draggedBlock = currentBlocks.find(
            (b) => b.root.id === sourceId
          );
          if (!draggedBlock) return;

          const remainingBlocks = currentBlocks.filter(
            (b) => b.root.id !== sourceId
          );
          const targetIdx = remainingBlocks.findIndex(
            (b) => b.root.id === targetRootId
          );
          if (targetIdx === -1) return;

          const insertIdx =
            finalTarget.position === 'before' ? targetIdx : targetIdx + 1;

          const nextActiveBlocks = [...remainingBlocks];
          nextActiveBlocks.splice(insertIdx, 0, draggedBlock);

          const nextList = [
            ...flattenEntryBlocks(nextActiveBlocks),
            ...doneEntriesRef.current,
          ];

          const hasOrderChanged = nextList.some(
            (item, idx) => item.id !== itemsRef.current[idx]?.id
          );
          if (!hasOrderChanged) return;

          void onReorderRef.current(nextList);
          return;
        }

        // Single indented child drag
        if (finalTarget.targetId === sourceId) return;

        const currentActive = activeEntriesRef.current;
        const sourceItem = currentActive.find((item) => item.id === sourceId);
        if (!sourceItem) return;

        const remaining = currentActive.filter((item) => item.id !== sourceId);
        const targetIdx = remaining.findIndex(
          (item) => item.id === finalTarget.targetId
        );
        if (targetIdx === -1) return;

        const insertIdx =
          finalTarget.position === 'before' ? targetIdx : targetIdx + 1;

        const nextActive = [...remaining];
        nextActive.splice(insertIdx, 0, sourceItem);

        const nextList = [...nextActive, ...doneEntriesRef.current];
        const hasOrderChanged = nextList.some(
          (item, idx) => item.id !== itemsRef.current[idx]?.id
        );
        if (!hasOrderChanged) return;

        void onReorderRef.current(nextList);
      };

      const handlePointerUp = () => finishDrag(true);
      const handlePointerCancel = () => finishDrag(false);

      const cleanup = () => {
        window.removeEventListener('pointermove', handlePointerMove);
        window.removeEventListener('pointerup', handlePointerUp);
        window.removeEventListener('pointercancel', handlePointerCancel);
        document.body.style.userSelect = previousUserSelect;
        cleanupListenersRef.current = null;
      };

      cleanupListenersRef.current = cleanup;
      window.addEventListener('pointermove', handlePointerMove, {
        passive: true,
      });
      window.addEventListener('pointerup', handlePointerUp);
      window.addEventListener('pointercancel', handlePointerCancel);
    },
    [computeParentBlockDropTarget, computeSingleEntryDropTarget]
  );

  const getDragProps = useCallback(
    (entry: JournalEntry): EntryDragProps => {
      const inDoneBlock = doneBlockEntryIds.has(entry.id);
      const showHandle = !inDoneBlock && entry.status !== 'done';
      const isParent = (entry.indent ?? 0) !== 1;
      const canDrag =
        showHandle &&
        (isParent ? activeBlocks.length > 1 : activeEntries.length > 1);

      return {
        showHandle,
        canDrag,
        isDragging: draggingIds.has(entry.id),
        dropPosition:
          dropIndicator && dropIndicator.targetId === entry.id
            ? dropIndicator.position
            : null,
        onHandlePointerDown: (e: ReactPointerEvent<HTMLButtonElement>) =>
          startPointerDrag(entry, e),
      };
    },
    [
      activeBlocks.length,
      activeEntries.length,
      doneBlockEntryIds,
      draggingIds,
      dropIndicator,
      startPointerDrag,
    ]
  );

  return {
    activeCount: activeEntries.length,
    doneBlockCount: doneBlocks.length,
    canMoveEntry,
    moveEntry,
    getDragProps,
  };
}
