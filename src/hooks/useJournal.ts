import {
  addMonths,
  endOfMonth,
  format,
  startOfMonth,
  subMonths,
} from 'date-fns';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CalendarAuthError,
  googleCalendarService,
  isFullDateKey,
} from '../services/googleCalendar';
import { journalRepository } from '../services/storage';
import type { BulletType, JournalEntry, LogScope } from '../types/journal';
import { generateId, parseEventTimeAndContent } from '../utils/rapidInput';

export interface CreateEntryParams {
  scope: LogScope;
  dateKey: string;
  type: BulletType;
  rawText: string;
  priority?: boolean;
  indent?: 0 | 1;
}

export interface CalendarSyncResult {
  status: 'ok' | 'unconfigured' | 'auth_required' | 'error';
  createdCount: number;
  updatedCount: number;
  pushedCount: number;
  deletedCount: number;
}

function normalizeGoogleEventId(id: string): string {
  return id.trim().replace(/@google\.com$/i, '');
}

function makeEventSignature(
  dateKey: string,
  eventTime: string | null | undefined,
  content: string
): string {
  return `${dateKey}|${eventTime ?? ''}|${content.trim()}`;
}

const BULLET_TYPE_ORDER: Record<BulletType, number> = {
  event: 0,
  task: 1,
  note: 2,
};

interface InsertOrderPlan {
  order: number;
  shifts: Array<{ id: string; nextOrder: number }>;
}

/**
 * Computes insertion order for a new entry within the same scope + dateKey.
 * - Indented items (indent === 1) append to the end so they stay beneath their parent.
 * - Top-level items (indent === 0) insert at the end of their type zone
 *   (event -> task -> note) among active (status !== 'done') entries,
 *   shifting trailing items' order forward by +1.
 */
function computeInsertOrderPlan(
  existingEntries: JournalEntry[],
  scope: LogScope,
  dateKey: string,
  type: BulletType,
  indent: 0 | 1
): InsertOrderPlan {
  const matching = existingEntries
    .filter((item) => item.scope === scope && item.dateKey === dateKey)
    .sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);

  if (matching.length === 0) {
    return { order: 0, shifts: [] };
  }

  if (indent === 1) {
    const maxOrder = Math.max(...matching.map((item) => item.order));
    return { order: maxOrder + 1, shifts: [] };
  }

  const activeItems = matching.filter((item) => item.status !== 'done');
  if (activeItems.length === 0) {
    const maxOrder = Math.max(...matching.map((item) => item.order));
    return { order: maxOrder + 1, shifts: [] };
  }

  const targetRank = BULLET_TYPE_ORDER[type];

  let anchorEndIdx = -1;
  let i = 0;
  while (i < activeItems.length) {
    const groupRank = BULLET_TYPE_ORDER[activeItems[i].type];
    let groupEndIdx = i;
    while (
      groupEndIdx + 1 < activeItems.length &&
      (activeItems[groupEndIdx + 1].indent ?? 0) === 1
    ) {
      groupEndIdx += 1;
    }

    if (groupRank <= targetRank) {
      anchorEndIdx = groupEndIdx;
    }

    i = groupEndIdx + 1;
  }

  const insertActiveIdx = anchorEndIdx + 1;
  const insertOrder =
    insertActiveIdx === 0
      ? activeItems[0].order
      : activeItems[insertActiveIdx - 1].order + 1;

  const trailingActiveIds = new Set(
    activeItems.slice(insertActiveIdx).map((item) => item.id)
  );

  const shifts: Array<{ id: string; nextOrder: number }> = [];
  let minAllowedOrder = insertOrder + 1;

  for (const item of matching) {
    const mustFollowInsert =
      trailingActiveIds.has(item.id) || item.order >= insertOrder;

    if (mustFollowInsert) {
      const nextOrder = Math.max(item.order + 1, minAllowedOrder);
      if (nextOrder !== item.order) {
        shifts.push({ id: item.id, nextOrder });
      }
      minAllowedOrder = nextOrder + 1;
    }
  }

  return { order: insertOrder, shifts };
}

export function useJournal(enabled = true) {
  const [entries, setEntries] = useState<JournalEntry[]>([]);
  const [hasLoadedSnapshot, setHasLoadedSnapshot] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [isCalendarSyncing, setIsCalendarSyncing] = useState(false);
  const [lastCalendarSyncedTime, setLastCalendarSyncedTime] = useState<
    string | null
  >(null);

  const entriesRef = useRef<JournalEntry[]>(entries);
  entriesRef.current = entries;

  const hasLoadedSnapshotRef = useRef(false);
  const calendarSyncInFlightRef = useRef(false);
  const pushingEventIdsRef = useRef<Set<string>>(new Set());

  // Synchronously treat as loading whenever enabled is true and snapshot hasn't arrived yet
  const isLoading = enabled && !hasLoadedSnapshot;

  useEffect(() => {
    if (!enabled) {
      hasLoadedSnapshotRef.current = false;
      setHasLoadedSnapshot(false);
      setEntries([]);
      setSyncError(null);
      setLastCalendarSyncedTime(null);
      return;
    }

    hasLoadedSnapshotRef.current = false;
    setHasLoadedSnapshot(false);
    setSyncError(null);

    const unsubscribe = journalRepository.subscribeEntries(
      (nextEntries) => {
        entriesRef.current = nextEntries;
        hasLoadedSnapshotRef.current = true;
        setEntries(nextEntries);
        setHasLoadedSnapshot(true);
        setSyncError(null);
      },
      (err) => {
        hasLoadedSnapshotRef.current = true;
        setHasLoadedSnapshot(true);
        if (
          err.message.includes('permission') ||
          err.message.includes('PERMISSION_DENIED')
        ) {
          setSyncError(
            'Firestore 접근 권한이 없습니다. 보안 규칙의 허용 이메일을 확인해 주세요.'
          );
        } else {
          setSyncError(
            '동기화 중 오류가 발생했습니다. 네트워크 상태를 확인해 주세요.'
          );
        }
      }
    );

    return unsubscribe;
  }, [enabled]);

  const getNextOrder = useCallback((scope: LogScope, dateKey: string): number => {
    const matching = entriesRef.current.filter(
      (item) => item.scope === scope && item.dateKey === dateKey
    );
    if (matching.length === 0) return 0;
    return Math.max(...matching.map((item) => item.order)) + 1;
  }, []);

  /**
   * Outbound helper: syncs a newly created ○ event entry to Google Calendar if configured.
   */
  const pushCreatedEventToCalendar = useCallback(async (entry: JournalEntry) => {
    if (
      entry.type !== 'event' ||
      !isFullDateKey(entry.dateKey) ||
      !googleCalendarService.isConfigured()
    ) {
      return;
    }

    pushingEventIdsRef.current.add(entry.id);
    try {
      const result = await googleCalendarService.createEvent(entry);
      await journalRepository.updateEntry(entry.id, {
        googleEventId: result.googleEventId,
        googleUpdatedAt: result.googleUpdatedAt,
      });
    } catch (err) {
      if (err instanceof CalendarAuthError) {
        return;
      }
      console.error('Google Calendar createEvent failed:', err);
      setSyncError('일정은 저장되었지만 구글 캘린더 반영에 실패했습니다.');
    } finally {
      pushingEventIdsRef.current.delete(entry.id);
    }
  }, []);

  const createEntry = useCallback(
    async ({
      scope,
      dateKey,
      type,
      rawText,
      priority = false,
      indent = 0,
    }: CreateEntryParams): Promise<JournalEntry | null> => {
      const trimmed = rawText.trim();
      if (!trimmed) return null;

      let content = trimmed;
      let eventTime: string | null = null;

      if (type === 'event') {
        const parsed = parseEventTimeAndContent(trimmed);
        content = parsed.content;
        eventTime = parsed.eventTime;
      }

      if (!content) return null;

      const normalizedIndent: 0 | 1 = indent === 1 ? 1 : 0;
      const plan = computeInsertOrderPlan(
        entriesRef.current,
        scope,
        dateKey,
        type,
        normalizedIndent
      );

      const now = Date.now();
      const newEntry: JournalEntry = {
        id: generateId(),
        scope,
        dateKey,
        type,
        status: 'open',
        content,
        priority: Boolean(priority),
        indent: normalizedIndent,
        eventTime,
        order: plan.order,
        migratedToId: null,
        googleEventId: null,
        googleUpdatedAt: null,
        createdAt: now,
        updatedAt: now,
      };

      try {
        if (plan.shifts.length > 0) {
          const shiftMap = new Map(plan.shifts.map((s) => [s.id, s.nextOrder]));
          const updatedEntries = entriesRef.current.map((item) => {
            const shiftedOrder = shiftMap.get(item.id);
            return shiftedOrder !== undefined
              ? { ...item, order: shiftedOrder }
              : item;
          });
          entriesRef.current = [...updatedEntries, newEntry];
          setEntries(updatedEntries);
          await Promise.all(
            plan.shifts.map((s) =>
              journalRepository.updateEntry(s.id, { order: s.nextOrder })
            )
          );
        } else {
          entriesRef.current = [...entriesRef.current, newEntry];
        }
        await journalRepository.addEntry(newEntry);
        void pushCreatedEventToCalendar(newEntry);
        return newEntry;
      } catch {
        setSyncError(
          '항목 저장에 실패했습니다. 네트워크와 권한 설정을 확인해 주세요.'
        );
        return null;
      }
    },
    [pushCreatedEventToCalendar]
  );

  const toggleTaskStatus = useCallback(async (entry: JournalEntry): Promise<void> => {
    if (entry.type !== 'task') return;
    try {
      if (entry.status === 'open') {
        await journalRepository.updateEntry(entry.id, { status: 'done' });
      } else if (entry.status === 'done') {
        await journalRepository.updateEntry(entry.id, { status: 'open' });
      } else {
        await journalRepository.updateEntry(entry.id, {
          status: 'open',
          migratedToId: null,
        });
      }
    } catch {
      setSyncError('상태 변경에 실패했습니다.');
    }
  }, []);

  const togglePriority = useCallback(async (entry: JournalEntry): Promise<void> => {
    try {
      await journalRepository.updateEntry(entry.id, {
        priority: !Boolean(entry.priority),
      });
    } catch {
      setSyncError('중요 표시 변경에 실패했습니다.');
    }
  }, []);

  const setEntryIndent = useCallback(
    async (entry: JournalEntry, indent: 0 | 1): Promise<void> => {
      const currentIndent: 0 | 1 = entry.indent === 1 ? 1 : 0;
      if (currentIndent === indent) return;

      // Optimistic local state update for responsive Tab/Shift+Tab toggling
      setEntries((prev) =>
        prev.map((item) =>
          item.id === entry.id ? { ...item, indent } : item
        )
      );

      try {
        await journalRepository.updateEntry(entry.id, { indent });
      } catch {
        setSyncError('들여쓰기 변경에 실패했습니다.');
      }
    },
    []
  );

  const toggleCancelled = useCallback(async (entry: JournalEntry): Promise<void> => {
    if (entry.type !== 'task') return;
    const nextStatus = entry.status === 'cancelled' ? 'open' : 'cancelled';
    try {
      await journalRepository.updateEntry(entry.id, {
        status: nextStatus,
        ...(nextStatus === 'open' ? { migratedToId: null } : {}),
      });
    } catch {
      setSyncError('상태 변경에 실패했습니다.');
    }
  }, []);

  const reorderEntries = useCallback(
    async (orderedEntries: JournalEntry[]): Promise<void> => {
      if (orderedEntries.length === 0) return;

      const orderMap = new Map<string, number>();
      orderedEntries.forEach((entry, index) => {
        orderMap.set(entry.id, index);
      });

      // Optimistic local state update so reordering feels immediate
      setEntries((prev) =>
        prev.map((item) => {
          const nextOrder = orderMap.get(item.id);
          return nextOrder !== undefined && item.order !== nextOrder
            ? { ...item, order: nextOrder }
            : item;
        })
      );

      const updates = orderedEntries
        .map((entry, index) => ({ entry, index }))
        .filter(({ entry, index }) => entry.order !== index);

      if (updates.length === 0) return;

      try {
        await Promise.all(
          updates.map(({ entry, index }) =>
            journalRepository.updateEntry(entry.id, { order: index })
          )
        );
      } catch {
        setSyncError('항목 순서 저장에 실패했습니다.');
      }
    },
    []
  );

  const updateEntryContent = useCallback(
    async (
      entry: JournalEntry,
      rawText: string,
      nextType?: BulletType
    ): Promise<void> => {
      const trimmed = rawText.trim();
      if (!trimmed) return;

      const effectiveType = nextType ?? entry.type;
      let content = trimmed;
      let eventTime: string | null = null;

      if (effectiveType === 'event') {
        const parsed = parseEventTimeAndContent(trimmed);
        content = parsed.content;
        eventTime = parsed.eventTime;
      }

      if (!content) return;

      const wasEvent = entry.type === 'event';
      const isNowEvent = effectiveType === 'event';
      const changedFromEvent = wasEvent && !isNowEvent;
      const changedToTask = entry.type !== 'task' && effectiveType === 'task';

      const nextStatus =
        effectiveType === 'task'
          ? changedToTask
            ? 'open'
            : entry.status
          : 'open';

      try {
        await journalRepository.updateEntry(entry.id, {
          type: effectiveType,
          content,
          eventTime: isNowEvent ? eventTime : null,
          status: nextStatus,
          ...(changedToTask || !isNowEvent ? { migratedToId: null } : {}),
          ...(changedFromEvent
            ? { googleEventId: null, googleUpdatedAt: null }
            : {}),
        });

        // If changed from ○ event -> task/note, remove Google Calendar event (unless shared by a duplicate)
        if (
          changedFromEvent &&
          entry.googleEventId &&
          googleCalendarService.isConfigured()
        ) {
          const targetNormId = normalizeGoogleEventId(entry.googleEventId);
          const hasRemainingDuplicate = entriesRef.current.some(
            (item) =>
              item.id !== entry.id &&
              item.googleEventId &&
              normalizeGoogleEventId(item.googleEventId) === targetNormId
          );

          if (!hasRemainingDuplicate) {
            try {
              await googleCalendarService.deleteEvent(entry.googleEventId);
            } catch (calErr) {
              if (calErr instanceof CalendarAuthError) return;
              console.error('Google Calendar deleteEvent failed:', calErr);
              setSyncError(
                '수정은 저장되었지만 구글 캘린더 일정 삭제에 실패했습니다.'
              );
            }
          }
          return;
        }

        // Outbound Google Calendar update (or create if newly changed to event / previously unsynced)
        if (
          isNowEvent &&
          isFullDateKey(entry.dateKey) &&
          googleCalendarService.isConfigured()
        ) {
          const updatedEntry: JournalEntry = {
            ...entry,
            type: effectiveType,
            content,
            eventTime,
          };

          pushingEventIdsRef.current.add(entry.id);
          try {
            const calResult = entry.googleEventId
              ? await googleCalendarService.updateEvent(updatedEntry)
              : await googleCalendarService.createEvent(updatedEntry);

            await journalRepository.updateEntry(entry.id, {
              googleEventId: calResult.googleEventId,
              googleUpdatedAt: calResult.googleUpdatedAt,
            });
          } catch (calErr) {
            if (calErr instanceof CalendarAuthError) return;
            console.error('Google Calendar updateEvent failed:', calErr);
            setSyncError('수정은 저장되었지만 구글 캘린더 반영에 실패했습니다.');
          } finally {
            pushingEventIdsRef.current.delete(entry.id);
          }
        }
      } catch {
        setSyncError('항목 수정에 실패했습니다.');
      }
    },
    []
  );

  const migrateEntry = useCallback(
    async (
      entry: JournalEntry,
      targetScope: LogScope,
      targetDateKey: string
    ): Promise<JournalEntry | null> => {
      const now = Date.now();
      const newEntry: JournalEntry = {
        id: generateId(),
        scope: targetScope,
        dateKey: targetDateKey,
        type: entry.type,
        status: 'open',
        content: entry.content,
        priority: Boolean(entry.priority),
        indent: entry.indent === 1 ? 1 : 0,
        eventTime: entry.eventTime ?? null,
        order: getNextOrder(targetScope, targetDateKey),
        migratedToId: null,
        googleEventId: null,
        googleUpdatedAt: null,
        createdAt: now,
        updatedAt: now,
      };

      try {
        await journalRepository.addEntry(newEntry);
        await journalRepository.updateEntry(entry.id, {
          status: 'migrated',
          migratedToId: newEntry.id,
        });
        void pushCreatedEventToCalendar(newEntry);
        return newEntry;
      } catch {
        setSyncError('항목 마이그레이션에 실패했습니다.');
        return null;
      }
    },
    [getNextOrder, pushCreatedEventToCalendar]
  );

  const migrateMultipleEntries = useCallback(
    async (
      items: JournalEntry[],
      targetScope: LogScope,
      targetDateKey: string
    ): Promise<number> => {
      if (items.length === 0) return 0;

      let nextOrder = getNextOrder(targetScope, targetDateKey);
      let migratedCount = 0;

      try {
        for (const entry of items) {
          const now = Date.now();
          const newEntry: JournalEntry = {
            id: generateId(),
            scope: targetScope,
            dateKey: targetDateKey,
            type: entry.type,
            status: 'open',
            content: entry.content,
            priority: Boolean(entry.priority),
            indent: entry.indent === 1 ? 1 : 0,
            eventTime: entry.eventTime ?? null,
            order: nextOrder,
            migratedToId: null,
            googleEventId: null,
            googleUpdatedAt: null,
            createdAt: now,
            updatedAt: now,
          };
          nextOrder += 1;

          await journalRepository.addEntry(newEntry);
          await journalRepository.updateEntry(entry.id, {
            status: 'migrated',
            migratedToId: newEntry.id,
          });
          void pushCreatedEventToCalendar(newEntry);
          migratedCount += 1;
        }
        return migratedCount;
      } catch {
        setSyncError('항목 일괄 이동에 실패했습니다.');
        return migratedCount;
      }
    },
    [getNextOrder, pushCreatedEventToCalendar]
  );

  const scheduleEntry = useCallback(
    async (
      entry: JournalEntry,
      futureMonthKey: string
    ): Promise<JournalEntry | null> => {
      const now = Date.now();
      const newEntry: JournalEntry = {
        id: generateId(),
        scope: 'future',
        dateKey: futureMonthKey,
        type: entry.type,
        status: 'open',
        content: entry.content,
        priority: Boolean(entry.priority),
        indent: entry.indent === 1 ? 1 : 0,
        eventTime: entry.eventTime ?? null,
        order: getNextOrder('future', futureMonthKey),
        migratedToId: null,
        googleEventId: null,
        googleUpdatedAt: null,
        createdAt: now,
        updatedAt: now,
      };

      try {
        await journalRepository.addEntry(newEntry);
        await journalRepository.updateEntry(entry.id, {
          status: 'scheduled',
          migratedToId: newEntry.id,
        });
        return newEntry;
      } catch {
        setSyncError('스케줄 이동에 실패했습니다.');
        return null;
      }
    },
    [getNextOrder]
  );

  const deleteEntry = useCallback(async (id: string): Promise<void> => {
    const target = entriesRef.current.find((item) => item.id === id);

    try {
      await journalRepository.deleteEntry(id);

      // Outbound Google Calendar DELETE only when no other local entry shares this googleEventId
      if (
        target &&
        target.type === 'event' &&
        target.googleEventId &&
        googleCalendarService.isConfigured()
      ) {
        const targetNormId = normalizeGoogleEventId(target.googleEventId);
        const hasRemainingDuplicate = entriesRef.current.some(
          (item) =>
            item.id !== id &&
            item.googleEventId &&
            normalizeGoogleEventId(item.googleEventId) === targetNormId
        );

        if (!hasRemainingDuplicate) {
          try {
            await googleCalendarService.deleteEvent(target.googleEventId);
          } catch (calErr) {
            if (calErr instanceof CalendarAuthError) return;
            console.error('Google Calendar deleteEvent failed:', calErr);
            setSyncError('항목은 삭제되었지만 구글 캘린더 일정 삭제에 실패했습니다.');
          }
        }
      }
    } catch {
      setSyncError('항목 삭제에 실패했습니다.');
    }
  }, []);

  const restoreEntry = useCallback(
    async (entry: JournalEntry): Promise<void> => {
      const restored: JournalEntry = {
        ...entry,
        // Clear previous googleEventId so recreated calendar event does not collide with deleted ID
        googleEventId: entry.type === 'event' ? null : entry.googleEventId ?? null,
        googleUpdatedAt:
          entry.type === 'event' ? null : entry.googleUpdatedAt ?? null,
        updatedAt: Date.now(),
      };

      try {
        await journalRepository.addEntry(restored);
        void pushCreatedEventToCalendar(restored);
      } catch {
        setSyncError('항목 복원에 실패했습니다.');
      }
    },
    [pushCreatedEventToCalendar]
  );

  /**
   * Bidirectional Sync:
   * 1) Fetch Google Calendar events (±2 months) via `list` and merge into Firestore
   *    deduplicating by normalized googleEventId (and unlinked same-signature fallback).
   * 2) Push any remaining local ○ events missing googleEventId via Apps Script `create`.
   */
  const syncFromGoogleCalendar = useCallback(async (): Promise<CalendarSyncResult> => {
    if (
      !enabled ||
      !hasLoadedSnapshotRef.current ||
      calendarSyncInFlightRef.current
    ) {
      return {
        status: 'ok',
        createdCount: 0,
        updatedCount: 0,
        pushedCount: 0,
        deletedCount: 0,
      };
    }

    if (!googleCalendarService.isConfigured()) {
      return {
        status: 'unconfigured',
        createdCount: 0,
        updatedCount: 0,
        pushedCount: 0,
        deletedCount: 0,
      };
    }

    calendarSyncInFlightRef.current = true;
    setIsCalendarSyncing(true);

    try {
      const syncRefDate = new Date();
      const remoteEvents = await googleCalendarService.listRecentEvents(
        syncRefDate
      );
      const minSyncDateKey = format(
        startOfMonth(subMonths(syncRefDate, 2)),
        'yyyy-MM-dd'
      );
      const maxSyncDateKey = format(
        endOfMonth(addMonths(syncRefDate, 2)),
        'yyyy-MM-dd'
      );
      const currentEntries = entriesRef.current;

      const remoteIdSet = new Set<string>();
      for (const remote of remoteEvents) {
        const trimmed = remote.googleEventId.trim();
        if (trimmed) {
          remoteIdSet.add(normalizeGoogleEventId(trimmed));
        }
      }

      const byGoogleId = new Map<string, JournalEntry>();
      const staleOrUnlinkedBySignature = new Map<string, JournalEntry[]>();
      const linkedLocalIds = new Set<string>();

      const registerGoogleId = (id: string, item: JournalEntry) => {
        const trimmed = id.trim();
        if (!trimmed) return;
        byGoogleId.set(trimmed, item);
        byGoogleId.set(normalizeGoogleEventId(trimmed), item);
      };

      for (const item of currentEntries) {
        const trimmedGoogleId = item.googleEventId?.trim() ?? '';
        const normLocalId = trimmedGoogleId
          ? normalizeGoogleEventId(trimmedGoogleId)
          : '';

        if (trimmedGoogleId) {
          registerGoogleId(trimmedGoogleId, item);
        }

        const isStaleOrUnlinked =
          !trimmedGoogleId || !remoteIdSet.has(normLocalId);

        if (
          isStaleOrUnlinked &&
          item.type === 'event' &&
          isFullDateKey(item.dateKey) &&
          item.status === 'open' &&
          !pushingEventIdsRef.current.has(item.id)
        ) {
          const sig = makeEventSignature(
            item.dateKey,
            item.eventTime,
            item.content
          );
          const list = staleOrUnlinkedBySignature.get(sig) ?? [];
          list.push(item);
          staleOrUnlinkedBySignature.set(sig, list);
        }
      }

      let createdCount = 0;
      let updatedCount = 0;
      let pushedCount = 0;
      let deletedCount = 0;
      const deletedIds = new Set<string>();

      for (const remote of remoteEvents) {
        const normalizedRemoteId = normalizeGoogleEventId(remote.googleEventId);
        let existing =
          byGoogleId.get(remote.googleEventId.trim()) ??
          byGoogleId.get(normalizedRemoteId);

        // Fallback: if an unlinked or stale-ID local event matches exact dateKey + time + title, update its ID instead of duplicating
        if (!existing) {
          const sig = makeEventSignature(
            remote.dateKey,
            remote.eventTime,
            remote.content
          );
          const candidates = staleOrUnlinkedBySignature.get(sig);
          const matched = candidates?.find((c) => !linkedLocalIds.has(c.id));
          if (matched) {
            linkedLocalIds.add(matched.id);
            await journalRepository.updateEntry(matched.id, {
              googleEventId: remote.googleEventId,
              googleUpdatedAt: remote.googleUpdatedAt,
            });
            const linkedEntry: JournalEntry = {
              ...matched,
              googleEventId: remote.googleEventId,
              googleUpdatedAt: remote.googleUpdatedAt,
            };
            registerGoogleId(remote.googleEventId, linkedEntry);
            continue;
          }
        }

        if (!existing) {
          const plan = computeInsertOrderPlan(
            entriesRef.current,
            'daily',
            remote.dateKey,
            'event',
            0
          );

          if (plan.shifts.length > 0) {
            const shiftMap = new Map(plan.shifts.map((s) => [s.id, s.nextOrder]));
            entriesRef.current = entriesRef.current.map((item) => {
              const shiftedOrder = shiftMap.get(item.id);
              return shiftedOrder !== undefined
                ? { ...item, order: shiftedOrder }
                : item;
            });
            await Promise.all(
              plan.shifts.map((s) =>
                journalRepository.updateEntry(s.id, { order: s.nextOrder })
              )
            );
          }

          const now = Date.now();
          const created: JournalEntry = {
            id: generateId(),
            scope: 'daily',
            dateKey: remote.dateKey,
            type: 'event',
            status: 'open',
            content: remote.content,
            priority: false,
            indent: 0,
            eventTime: remote.eventTime,
            order: plan.order,
            migratedToId: null,
            googleEventId: remote.googleEventId,
            googleUpdatedAt: remote.googleUpdatedAt,
            createdAt: now,
            updatedAt: now,
          };

          await journalRepository.addEntry(created);
          entriesRef.current = [...entriesRef.current, created];
          registerGoogleId(remote.googleEventId, created);
          createdCount += 1;
          continue;
        }

        const remoteTs = remote.googleUpdatedAt
          ? Date.parse(remote.googleUpdatedAt)
          : 0;
        const localTs = existing.googleUpdatedAt
          ? Date.parse(existing.googleUpdatedAt)
          : 0;

        const isRemoteNewer =
          remoteTs > 0 &&
          (Number.isNaN(localTs) || localTs === 0 || remoteTs > localTs);

        const needsCanonicalId = existing.googleEventId !== remote.googleEventId;

        if (isRemoteNewer || needsCanonicalId) {
          const hasChanges =
            needsCanonicalId ||
            existing.content !== remote.content ||
            existing.dateKey !== remote.dateKey ||
            (existing.eventTime ?? null) !== remote.eventTime ||
            (existing.googleUpdatedAt ?? null) !== remote.googleUpdatedAt;

          if (hasChanges) {
            await journalRepository.updateEntry(existing.id, {
              content: remote.content,
              dateKey: remote.dateKey,
              eventTime: remote.eventTime,
              googleEventId: remote.googleEventId,
              googleUpdatedAt: remote.googleUpdatedAt,
            });
            if (isRemoteNewer) {
              updatedCount += 1;
            }
          }
        }
      }

      // Inbound deletion: remove local linked daily open ○ events within ±2 months that were deleted on Google Calendar
      for (const item of currentEntries) {
        if (
          item.type === 'event' &&
          item.scope === 'daily' &&
          isFullDateKey(item.dateKey) &&
          item.status === 'open' &&
          Boolean(item.googleEventId && item.googleEventId.trim()) &&
          !linkedLocalIds.has(item.id) &&
          !pushingEventIdsRef.current.has(item.id) &&
          item.dateKey >= minSyncDateKey &&
          item.dateKey <= maxSyncDateKey &&
          !remoteIdSet.has(normalizeGoogleEventId(item.googleEventId!))
        ) {
          await journalRepository.deleteEntry(item.id);
          deletedIds.add(item.id);
          deletedCount += 1;
        }
      }

      if (deletedIds.size > 0) {
        entriesRef.current = entriesRef.current.filter(
          (item) => !deletedIds.has(item.id)
        );
      }

      // Push remaining local ○ events that still have no googleEventId
      for (const item of currentEntries) {
        if (
          !deletedIds.has(item.id) &&
          item.type === 'event' &&
          isFullDateKey(item.dateKey) &&
          item.status === 'open' &&
          !item.googleEventId &&
          !linkedLocalIds.has(item.id) &&
          !pushingEventIdsRef.current.has(item.id)
        ) {
          const result = await googleCalendarService.createEvent(item);
          await journalRepository.updateEntry(item.id, {
            googleEventId: result.googleEventId,
            googleUpdatedAt: result.googleUpdatedAt,
          });
          registerGoogleId(result.googleEventId, {
            ...item,
            googleEventId: result.googleEventId,
            googleUpdatedAt: result.googleUpdatedAt,
          });
          pushedCount += 1;
        }
      }

      setLastCalendarSyncedTime(format(new Date(), 'HH:mm'));
      return {
        status: 'ok',
        createdCount,
        updatedCount,
        pushedCount,
        deletedCount,
      };
    } catch (err) {
      if (err instanceof CalendarAuthError) {
        setSyncError('구글 캘린더 인증에 실패했습니다. 다시 로그인해 주세요.');
        return {
          status: 'auth_required',
          createdCount: 0,
          updatedCount: 0,
          pushedCount: 0,
          deletedCount: 0,
        };
      }
      console.error('Google Calendar inbound sync failed:', err);
      setSyncError('구글 캘린더 동기화 중 오류가 발생했습니다.');
      return {
        status: 'error',
        createdCount: 0,
        updatedCount: 0,
        pushedCount: 0,
        deletedCount: 0,
      };
    } finally {
      calendarSyncInFlightRef.current = false;
      setIsCalendarSyncing(false);
    }
  }, [enabled]);

  /**
   * Batch-delete duplicate local entries directly in storage (Firestore)
   * without calling Google Calendar delete API.
   */
  const purgeDuplicateEntries = useCallback(
    async (ids: string[]): Promise<number> => {
      const uniqueIds = Array.from(new Set(ids)).filter(Boolean);
      if (uniqueIds.length === 0) return 0;

      const idSet = new Set(uniqueIds);
      try {
        await Promise.all(
          uniqueIds.map((id) => journalRepository.deleteEntry(id))
        );
        entriesRef.current = entriesRef.current.filter(
          (item) => !idSet.has(item.id)
        );
        setEntries((prev) => prev.filter((item) => !idSet.has(item.id)));
        return uniqueIds.length;
      } catch {
        setSyncError('중복 일정 정리에 실패했습니다. 잠시 후 다시 시도해 주세요.');
        return 0;
      }
    },
    []
  );

  return {
    entries,
    isLoading,
    syncError,
    isCalendarSyncing,
    lastCalendarSyncedTime,
    clearSyncError: useCallback(() => setSyncError(null), []),
    createEntry,
    toggleTaskStatus,
    togglePriority,
    setEntryIndent,
    toggleCancelled,
    reorderEntries,
    updateEntryContent,
    migrateEntry,
    migrateMultipleEntries,
    scheduleEntry,
    deleteEntry,
    purgeDuplicateEntries,
    restoreEntry,
    syncFromGoogleCalendar,
  };
}
