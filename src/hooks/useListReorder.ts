import {
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { JournalEntry } from '../types/journal';

export type DropPosition = 'before' | 'after';

export interface DropIndicator {
  targetId: string;
  position: DropPosition;
}

export interface EntryDragProps {
  canDrag: boolean;
  isDragging: boolean;
  dropPosition: DropPosition | null;
  onHandlePointerDown: (e: ReactPointerEvent<HTMLButtonElement>) => void;
}

export function useListReorder(
  items: JournalEntry[],
  onReorder: (orderedEntries: JournalEntry[]) => void | Promise<void>
) {
  const activeItems = useMemo(
    () => items.filter((item) => item.status !== 'done'),
    [items]
  );
  const doneItems = useMemo(
    () => items.filter((item) => item.status === 'done'),
    [items]
  );

  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dropIndicator, setDropIndicator] = useState<DropIndicator | null>(null);

  const itemsRef = useRef(items);
  itemsRef.current = items;
  const activeItemsRef = useRef(activeItems);
  activeItemsRef.current = activeItems;
  const doneItemsRef = useRef(doneItems);
  doneItemsRef.current = doneItems;
  const onReorderRef = useRef(onReorder);
  onReorderRef.current = onReorder;

  const dropIndicatorRef = useRef<DropIndicator | null>(null);
  const cleanupListenersRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      cleanupListenersRef.current?.();
    };
  }, []);

  const moveItem = useCallback(
    (index: number, direction: 'up' | 'down') => {
      const targetIndex = direction === 'up' ? index - 1 : index + 1;
      if (targetIndex < 0 || targetIndex >= items.length) return;
      if (
        items[index]?.status === 'done' ||
        items[targetIndex]?.status === 'done'
      ) {
        return;
      }

      const nextList = [...items];
      const [moved] = nextList.splice(index, 1);
      nextList.splice(targetIndex, 0, moved);
      void onReorder(nextList);
    },
    [items, onReorder]
  );

  const computeDropTarget = useCallback(
    (
      clientY: number,
      listContainer: HTMLElement | null
    ): DropIndicator | null => {
      const currentActive = activeItemsRef.current;
      if (currentActive.length <= 1) return null;

      const root: ParentNode = listContainer ?? document;
      const elementMap = new Map<string, HTMLElement>();
      root.querySelectorAll<HTMLElement>('[data-entry-id]').forEach((el) => {
        const id = el.dataset.entryId;
        if (id) elementMap.set(id, el);
      });

      const activeNodes = currentActive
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
      if (entry.status === 'done') return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (activeItemsRef.current.length <= 1) return;

      e.preventDefault();
      e.stopPropagation();

      cleanupListenersRef.current?.();

      const sourceId = entry.id;
      const listContainer = e.currentTarget.closest(
        '[data-reorder-list]'
      ) as HTMLElement | null;
      const previousUserSelect = document.body.style.userSelect;
      document.body.style.userSelect = 'none';

      setDraggedId(sourceId);
      dropIndicatorRef.current = null;
      setDropIndicator(null);

      const handlePointerMove = (moveEvent: PointerEvent) => {
        const nextIndicator = computeDropTarget(
          moveEvent.clientY,
          listContainer
        );
        const prev = dropIndicatorRef.current;
        if (
          prev?.targetId !== nextIndicator?.targetId ||
          prev?.position !== nextIndicator?.position
        ) {
          dropIndicatorRef.current = nextIndicator;
          setDropIndicator(nextIndicator);
        }
      };

      const finishDrag = (commit: boolean) => {
        cleanup();

        const finalTarget = dropIndicatorRef.current;
        dropIndicatorRef.current = null;
        setDraggedId(null);
        setDropIndicator(null);

        if (!commit || !finalTarget || finalTarget.targetId === sourceId) {
          return;
        }

        const currentActive = activeItemsRef.current;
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

        const nextList = [...nextActive, ...doneItemsRef.current];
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
    [computeDropTarget]
  );

  const getDragProps = useCallback(
    (entry: JournalEntry): EntryDragProps => {
      const canDrag = entry.status !== 'done' && activeItems.length > 1;

      return {
        canDrag,
        isDragging: draggedId === entry.id,
        dropPosition:
          dropIndicator && dropIndicator.targetId === entry.id
            ? dropIndicator.position
            : null,
        onHandlePointerDown: (e: ReactPointerEvent<HTMLButtonElement>) =>
          startPointerDrag(entry, e),
      };
    },
    [activeItems.length, draggedId, dropIndicator, startPointerDrag]
  );

  return {
    activeCount: activeItems.length,
    moveItem,
    getDragProps,
  };
}
