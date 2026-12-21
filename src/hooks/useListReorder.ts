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
  buildSingleEntryDropResult,
  resolveDropIndentAtSlot,
  resolveHorizontalIntent,
} from '../utils/dragReorder';
import {
  type EntryBlock,
  flattenEntryBlocks,
  groupOrderedEntriesIntoBlocks,
} from '../utils/entryBlocks';

export type DropPosition = 'before' | 'after';

export interface DropIndicator {
  targetId: string;
  position: DropPosition;
  indent: 0 | 1;
  insertIdx?: number;
  targetBlockRootId?: string;
}

export interface EntryDragProps {
  showHandle: boolean;
  canDrag: boolean;
  isDragging: boolean;
  dropPosition: DropPosition | null;
  dropIndent: 0 | 1 | null;
  onHandlePointerDown: (e: ReactPointerEvent<HTMLButtonElement>) => void;
}

export function useListReorder(
  items: JournalEntry[],
  onReorder: (orderedEntries: JournalEntry[]) => void | Promise<void>
) {
  const {
    activeBlocks,
    doneBlocks,
    activeEntries,
    doneEntries,
    doneBlockEntryIds,
    blockChildCountMap,
  } = useMemo(() => {
    const blocks = groupOrderedEntriesIntoBlocks(items);
    const nextActiveBlocks: EntryBlock[] = [];
    const nextDoneBlocks: EntryBlock[] = [];
    const nextChildCountMap = new Map<string, number>();

    for (const block of blocks) {
      nextChildCountMap.set(block.root.id, block.children.length);
      if (block.root.status === 'done' || block.root.status === 'cancelled') {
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
      blockChildCountMap: nextChildCountMap,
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
  const blockChildCountMapRef = useRef(blockChildCountMap);
  blockChildCountMapRef.current = blockChildCountMap;
  const onReorderRef = useRef(onReorder);
  onReorderRef.current = onReorder;

  const dropIndicatorRef = useRef<DropIndicator | null>(null);
  const cleanupListenersRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      cleanupListenersRef.current?.();
    };
  }, []);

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
            indent: 0,
            targetBlockRootId: metric.block.root.id,
          };
        }
      }

      const lastMetric = blockMetrics[blockMetrics.length - 1];
      return {
        targetId: lastMetric.lastEntryId,
        position: 'after',
        indent: 0,
        targetBlockRootId: lastMetric.block.root.id,
      };
    },
    []
  );

  const computeSingleItemInsertIndex = useCallback(
    (
      remaining: JournalEntry[],
      clientY: number,
      listContainer: HTMLElement | null
    ): number => {
      if (remaining.length === 0) return 0;

      const root: ParentNode = listContainer ?? document;
      const elementMap = new Map<string, HTMLElement>();
      root.querySelectorAll<HTMLElement>('[data-entry-id]').forEach((el) => {
        const id = el.dataset.entryId;
        if (id) elementMap.set(id, el);
      });

      const nodes = remaining
        .map((item, idx) => {
          const el = elementMap.get(item.id);
          return el ? { idx, rect: el.getBoundingClientRect() } : null;
        })
        .filter((node): node is { idx: number; rect: DOMRect } => node !== null);

      for (const node of nodes) {
        const midpoint = node.rect.top + node.rect.height / 2;
        if (clientY < midpoint) {
          return node.idx;
        }
      }

      return remaining.length;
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

      const childCount = blockChildCountMapRef.current.get(entry.id) ?? 0;
      const isParentBlockWithChildren =
        (entry.indent ?? 0) !== 1 && childCount > 0;
      const sourceBlock = isParentBlockWithChildren
        ? activeBlocksRef.current.find((b) => b.root.id === entry.id)
        : undefined;

      if (isParentBlockWithChildren) {
        if (!sourceBlock || activeBlocksRef.current.length <= 1) return;
      } else {
        if (activeEntriesRef.current.length <= 1) return;
      }

      e.preventDefault();
      e.stopPropagation();

      cleanupListenersRef.current?.();

      const sourceId = entry.id;
      const activePointerId = e.pointerId;
      const startX = e.clientX;
      const startIndent: 0 | 1 = entry.indent === 1 ? 1 : 0;
      let horizontalIntent: 0 | 1 = startIndent;

      const remainingEntries = isParentBlockWithChildren
        ? []
        : activeEntriesRef.current.filter((item) => item.id !== sourceId);
      const sourceItem = isParentBlockWithChildren
        ? undefined
        : activeEntriesRef.current.find((item) => item.id === sourceId);

      if (!isParentBlockWithChildren && (!sourceItem || remainingEntries.length === 0)) {
        return;
      }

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

      const updateDropIndicator = (nextIndicator: DropIndicator | null) => {
        const prev = dropIndicatorRef.current;
        if (
          prev?.targetId !== nextIndicator?.targetId ||
          prev?.position !== nextIndicator?.position ||
          prev?.indent !== nextIndicator?.indent ||
          prev?.insertIdx !== nextIndicator?.insertIdx ||
          prev?.targetBlockRootId !== nextIndicator?.targetBlockRootId
        ) {
          dropIndicatorRef.current = nextIndicator;
          setDropIndicator(nextIndicator);
        }
      };

      const handlePointerMove = (moveEvent: PointerEvent) => {
        if (moveEvent.pointerId !== activePointerId) return;

        if (isParentBlockWithChildren) {
          updateDropIndicator(
            computeParentBlockDropTarget(moveEvent.clientY, listContainer)
          );
          return;
        }

        horizontalIntent = resolveHorizontalIntent(
          startIndent,
          horizontalIntent,
          moveEvent.clientX - startX
        );

        const insertIdx = computeSingleItemInsertIndex(
          remainingEntries,
          moveEvent.clientY,
          listContainer
        );
        const dropIndent = resolveDropIndentAtSlot(
          remainingEntries,
          insertIdx,
          horizontalIntent
        );

        const { indicator } = buildSingleEntryDropResult(
          remainingEntries,
          sourceItem!,
          insertIdx,
          dropIndent,
          doneEntriesRef.current
        );

        updateDropIndicator(
          indicator
            ? {
                ...indicator,
                insertIdx,
              }
            : null
        );
      };

      const finishDrag = (commit: boolean) => {
        cleanup();

        const finalTarget = dropIndicatorRef.current;
        dropIndicatorRef.current = null;
        setDraggingIds(new Set());
        setDropIndicator(null);

        if (!commit || !finalTarget) return;

        if (isParentBlockWithChildren) {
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

        if (finalTarget.insertIdx === undefined || !sourceItem) return;

        const { nextList } = buildSingleEntryDropResult(
          remainingEntries,
          sourceItem,
          finalTarget.insertIdx,
          finalTarget.indent,
          doneEntriesRef.current
        );

        const hasChanged = nextList.some(
          (item, idx) =>
            item.id !== itemsRef.current[idx]?.id ||
            (item.indent ?? 0) !== (itemsRef.current[idx]?.indent ?? 0)
        );
        if (!hasChanged) return;

        void onReorderRef.current(nextList);
      };

      const handlePointerUp = (upEvent: PointerEvent) => {
        if (upEvent.pointerId !== activePointerId) return;
        finishDrag(true);
      };
      const handlePointerCancel = (cancelEvent: PointerEvent) => {
        if (cancelEvent.pointerId !== activePointerId) return;
        finishDrag(false);
      };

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
    [computeParentBlockDropTarget, computeSingleItemInsertIndex]
  );

  const getDragProps = useCallback(
    (entry: JournalEntry): EntryDragProps => {
      const inDoneBlock = doneBlockEntryIds.has(entry.id);
      const showHandle = !inDoneBlock && entry.status !== 'done';
      const isParentBlockWithChildren =
        (entry.indent ?? 0) !== 1 && (blockChildCountMap.get(entry.id) ?? 0) > 0;
      const canDrag =
        showHandle &&
        (isParentBlockWithChildren
          ? activeBlocks.length > 1
          : activeEntries.length > 1);

      const isTarget = Boolean(
        dropIndicator && dropIndicator.targetId === entry.id
      );

      return {
        showHandle,
        canDrag,
        isDragging: draggingIds.has(entry.id),
        dropPosition: isTarget ? dropIndicator!.position : null,
        dropIndent: isTarget ? dropIndicator!.indent : null,
        onHandlePointerDown: (e: ReactPointerEvent<HTMLButtonElement>) =>
          startPointerDrag(entry, e),
      };
    },
    [
      activeBlocks.length,
      activeEntries.length,
      blockChildCountMap,
      doneBlockEntryIds,
      draggingIds,
      dropIndicator,
      startPointerDrag,
    ]
  );

  return {
    activeCount: activeEntries.length,
    doneBlockCount: doneBlocks.length,
    getDragProps,
  };
}
