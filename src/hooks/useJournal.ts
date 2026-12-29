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
  CalendarSeriesDeleteUnsupportedError,
  googleCalendarService,
  isFullDateKey,
} from '../services/googleCalendar';
import { journalRepository } from '../services/storage';
import type {
  BulletType,
  JournalEntry,
  JournalEntryPatch,
  LogScope,
  RecurrenceRuleConfig,
  RecurrenceRuleEntry,
} from '../types/journal';
import { CalendarSyncQueue } from '../utils/calendarSyncQueue';
import { getTodayKey } from '../utils/date';
import {
  compareEntriesByOrder,
  groupEntriesIntoBlocks,
} from '../utils/entryBlocks';
import {
  findLinkedCounterpart,
  findLinkedDailyForMonthly,
} from '../utils/entryLinks';
import { generateId, parseEventTimeAndContent } from '../utils/rapidInput';
import {
  RECURRENCE_RULE_DATE_KEY,
  buildRecurringInstanceId,
  computeMaterializationDates,
  getHorizonEndDateKey,
  isRecurrenceRuleDoc,
  matchesRecurrenceDate,
  sanitizeRecurrenceRuleConfig,
  sortRecurrenceRules,
} from '../utils/recurrence';
import { readCachedEntries, writeCachedEntries } from '../utils/startupCache';

function upsertById<T extends { id: string }>(list: T[], item: T): T[] {
  const idx = list.findIndex((existing) => existing.id === item.id);
  if (idx === -1) return [...list, item];
  const next = list.slice();
  next[idx] = item;
  return next;
}

function mergeById<T extends { id: string }>(list: T[], items: T[]): T[] {
  if (items.length === 0) return list;
  const next = list.slice();
  const indexById = new Map<string, number>();
  next.forEach((existing, idx) => indexById.set(existing.id, idx));
  for (const item of items) {
    const existingIdx = indexById.get(item.id);
    if (existingIdx === undefined) {
      indexById.set(item.id, next.length);
      next.push(item);
    } else {
      next[existingIdx] = item;
    }
  }
  return next;
}

export interface CreateEntryParams {
  scope: LogScope;
  dateKey: string;
  type: BulletType;
  rawText: string;
  priority?: boolean;
  indent?: 0 | 1;
}

export interface CreateRecurringTaskParams {
  anchorDateKey: string;
  content: string;
  priority?: boolean;
  rule: RecurrenceRuleConfig;
}

export interface ConvertCalendarSeriesItem {
  seriesBaseId: string;
  sampleGoogleEventId: string;
  title: string;
  entryIds: string[];
  googleEventIds: string[];
  rule: RecurrenceRuleConfig;
}

export interface ConvertCalendarSeriesResult {
  createdRuleCount: number;
  deletedCalendarSeriesCount: number;
  deletedLocalEventCount: number;
  appsScriptUpdateNeeded: boolean;
  calendarDeleteErrorCount: number;
}

export interface UpdateRecurrenceRuleParams {
  content: string;
  priority?: boolean;
  rule: RecurrenceRuleConfig;
}

export interface SendToTodayResult {
  entry: JournalEntry;
  status: 'sent' | 'moved' | 'already_today';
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
 * - Indented items (indent === 1) append after the last active block so they
 *   stay beneath their parent without attaching to a done block at the bottom.
 * - Top-level items (indent === 0) insert at the end of their type zone
 *   (event -> task -> note) among active blocks (`root.status !== 'done'`),
 *   always AFTER all `indent === 1` children of the preceding parent block so
 *   a parent and its children are never split apart.
 */
function computeInsertOrderPlan(
  existingEntries: JournalEntry[],
  scope: LogScope,
  dateKey: string,
  type: BulletType,
  indent: 0 | 1,
  blockSize = 1
): InsertOrderPlan {
  const matching = existingEntries
    .filter((item) => item.scope === scope && item.dateKey === dateKey)
    .sort(compareEntriesByOrder);

  if (matching.length === 0) {
    return { order: 0, shifts: [] };
  }

  const blocks = groupEntriesIntoBlocks(matching);
  const activeBlocks = blocks.filter(
    (b) => b.root.status !== 'done' && b.root.status !== 'cancelled'
  );

  if (activeBlocks.length === 0) {
    const maxOrder = Math.max(...matching.map((item) => item.order));
    return { order: maxOrder + 1, shifts: [] };
  }

  let insertMatchingIdx = matching.length;

  if (indent === 1) {
    const lastActiveBlock = activeBlocks[activeBlocks.length - 1];
    const lastEntry =
      lastActiveBlock.children.length > 0
        ? lastActiveBlock.children[lastActiveBlock.children.length - 1]
        : lastActiveBlock.root;
    const idx = matching.findIndex((item) => item.id === lastEntry.id);
    insertMatchingIdx = idx === -1 ? matching.length : idx + 1;
  } else {
    const targetRank = BULLET_TYPE_ORDER[type];
    let anchorBlockIdx = -1;

    for (let i = 0; i < activeBlocks.length; i += 1) {
      if (BULLET_TYPE_ORDER[activeBlocks[i].root.type] <= targetRank) {
        anchorBlockIdx = i;
      }
    }

    if (anchorBlockIdx === -1) {
      const firstActiveIdx = matching.findIndex(
        (item) => item.id === activeBlocks[0].root.id
      );
      insertMatchingIdx = firstActiveIdx === -1 ? 0 : firstActiveIdx;
    } else {
      const anchorBlock = activeBlocks[anchorBlockIdx];
      const anchorLast =
        anchorBlock.children.length > 0
          ? anchorBlock.children[anchorBlock.children.length - 1]
          : anchorBlock.root;
      const idx = matching.findIndex((item) => item.id === anchorLast.id);
      insertMatchingIdx = idx === -1 ? matching.length : idx + 1;
    }
  }

  if (insertMatchingIdx >= matching.length) {
    const maxOrder = Math.max(...matching.map((item) => item.order));
    return { order: maxOrder + 1, shifts: [] };
  }

  const insertOrder =
    insertMatchingIdx === 0
      ? matching[0].order
      : matching[insertMatchingIdx - 1].order + 1;

  const shifts: Array<{ id: string; nextOrder: number }> = [];
  let minAllowedOrder = insertOrder + Math.max(1, blockSize);

  for (let i = insertMatchingIdx; i < matching.length; i += 1) {
    const item = matching[i];
    if (item.order < minAllowedOrder) {
      shifts.push({ id: item.id, nextOrder: minAllowedOrder });
      minAllowedOrder += 1;
    } else {
      minAllowedOrder = item.order + 1;
    }
  }

  return { order: insertOrder, shifts };
}

/**
 * Collects consecutive indented (`indent === 1`) children directly beneath a
 * parent (`indent !== 1`) entry within the same `scope` + `dateKey` that should
 * travel together on migration/scheduling:
 * - `note` items (copied to destination; original stays preserved)
 * - `task` items with `status === 'open'` (moved & marked migrated/scheduled)
 * Standalone child migrations (`entry.indent === 1`) return an empty list.
 */
function findMigratableChildren(
  allEntries: JournalEntry[],
  entry: JournalEntry
): JournalEntry[] {
  if ((entry.indent ?? 0) === 1) {
    return [];
  }

  const sameList = allEntries
    .filter(
      (item) => item.scope === entry.scope && item.dateKey === entry.dateKey
    )
    .sort(compareEntriesByOrder);

  const parentIdx = sameList.findIndex((item) => item.id === entry.id);
  if (parentIdx === -1) {
    return [];
  }

  const children: JournalEntry[] = [];
  for (let i = parentIdx + 1; i < sameList.length; i += 1) {
    const candidate = sameList[i];
    if ((candidate.indent ?? 0) !== 1) {
      break;
    }
    if (
      candidate.type === 'note' ||
      (candidate.type === 'task' && candidate.status === 'open')
    ) {
      children.push(candidate);
    }
  }

  return children;
}

export function useJournal(
  enabled = true,
  sessionEmail: string | null = null
) {
  const initialCacheRef = useRef<JournalEntry[] | null | undefined>(undefined);
  if (initialCacheRef.current === undefined) {
    initialCacheRef.current = readCachedEntries(sessionEmail);
  }

  const [entries, setEntries] = useState<JournalEntry[]>(() =>
    (initialCacheRef.current ?? []).filter((item) => !isRecurrenceRuleDoc(item))
  );
  const [recurrenceRules, setRecurrenceRules] = useState<RecurrenceRuleEntry[]>(
    () =>
      sortRecurrenceRules(
        (initialCacheRef.current ?? []).filter(isRecurrenceRuleDoc)
      )
  );
  const [hasCachedEntries, setHasCachedEntries] = useState<boolean>(
    () => initialCacheRef.current !== null
  );
  const [hasLoadedSnapshot, setHasLoadedSnapshot] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [isCalendarSyncing, setIsCalendarSyncing] = useState(false);
  const [lastCalendarSyncedTime, setLastCalendarSyncedTime] = useState<
    string | null
  >(null);

  const entriesRef = useRef<JournalEntry[]>(entries);
  entriesRef.current = entries;

  const recurrenceRulesRef = useRef<RecurrenceRuleEntry[]>(recurrenceRules);
  recurrenceRulesRef.current = recurrenceRules;

  const sessionEmailRef = useRef<string | null>(sessionEmail);
  sessionEmailRef.current = sessionEmail;

  const cacheWriteTimerRef = useRef<number | null>(null);
  const hasLoadedSnapshotRef = useRef(false);
  const calendarSyncInFlightRef = useRef(false);
  const recurrenceMaterializingRef = useRef(false);
  const lastKnownGoogleIdByEntryRef = useRef<Map<string, string>>(new Map());
  const lastSyncedEventSigByEntryRef = useRef<Map<string, string>>(new Map());
  const recentlyReplacedGoogleIdsRef = useRef<Map<string, number>>(new Map());

  const performQueuedCalendarUpsert = useCallback(async (entryId: string) => {
    if (!googleCalendarService.isConfigured()) return;

    const current = entriesRef.current.find((item) => item.id === entryId);
    if (
      !current ||
      current.type !== 'event' ||
      !isFullDateKey(current.dateKey)
    ) {
      return;
    }

    const existingGoogleEventId =
      current.googleEventId?.trim() ||
      lastKnownGoogleIdByEntryRef.current.get(entryId)?.trim() ||
      null;
    const targetSig = makeEventSignature(
      current.dateKey,
      current.eventTime,
      current.content
    );

    if (
      existingGoogleEventId &&
      lastSyncedEventSigByEntryRef.current.get(entryId) === targetSig
    ) {
      return;
    }

    const payloadEntry: JournalEntry = existingGoogleEventId
      ? { ...current, googleEventId: existingGoogleEventId }
      : current;

    try {
      const calResult = existingGoogleEventId
        ? await googleCalendarService.updateEvent(payloadEntry)
        : await googleCalendarService.createEvent(payloadEntry);

      lastKnownGoogleIdByEntryRef.current.set(entryId, calResult.googleEventId);
      lastSyncedEventSigByEntryRef.current.set(entryId, targetSig);

      if (
        existingGoogleEventId &&
        normalizeGoogleEventId(existingGoogleEventId) !==
          normalizeGoogleEventId(calResult.googleEventId)
      ) {
        recentlyReplacedGoogleIdsRef.current.set(
          normalizeGoogleEventId(existingGoogleEventId),
          Date.now()
        );
      }

      const latestAfterCall = entriesRef.current.find(
        (item) => item.id === entryId
      );
      if (latestAfterCall && latestAfterCall.type === 'event') {
        const idPatch: JournalEntryPatch = {
          googleEventId: calResult.googleEventId,
          googleUpdatedAt: calResult.googleUpdatedAt,
        };
        entriesRef.current = entriesRef.current.map((item) =>
          item.id === entryId ? { ...item, ...idPatch } : item
        );
        await journalRepository.updateEntry(entryId, idPatch);
      }
    } catch (err) {
      if (err instanceof CalendarAuthError) {
        return;
      }
      console.error(
        existingGoogleEventId
          ? 'Google Calendar updateEvent failed:'
          : 'Google Calendar createEvent failed:',
        err
      );
      setSyncError(
        existingGoogleEventId
          ? '수정은 저장되었지만 구글 캘린더 반영에 실패했습니다.'
          : '일정은 저장되었지만 구글 캘린더 반영에 실패했습니다.'
      );
    }
  }, []);

  const performQueuedCalendarDelete = useCallback(
    async (entryId: string, fallbackGoogleEventId: string | null) => {
      const googleEventId =
        lastKnownGoogleIdByEntryRef.current.get(entryId)?.trim() ||
        fallbackGoogleEventId?.trim() ||
        null;

      lastKnownGoogleIdByEntryRef.current.delete(entryId);
      lastSyncedEventSigByEntryRef.current.delete(entryId);

      if (!googleEventId || !googleCalendarService.isConfigured()) {
        return;
      }

      const targetNormId = normalizeGoogleEventId(googleEventId);
      const hasRemainingDuplicate = entriesRef.current.some(
        (item) =>
          item.id !== entryId &&
          item.googleEventId &&
          normalizeGoogleEventId(item.googleEventId) === targetNormId
      );

      if (hasRemainingDuplicate) {
        return;
      }

      try {
        await googleCalendarService.deleteEvent(googleEventId);
        recentlyReplacedGoogleIdsRef.current.set(targetNormId, Date.now());
      } catch (calErr) {
        if (calErr instanceof CalendarAuthError) return;
        console.error('Google Calendar deleteEvent failed:', calErr);
        setSyncError('구글 캘린더 일정 삭제에 실패했습니다.');
      }
    },
    []
  );

  const calendarQueueRef = useRef<CalendarSyncQueue | null>(null);
  if (!calendarQueueRef.current) {
    calendarQueueRef.current = new CalendarSyncQueue({
      onUpsert: performQueuedCalendarUpsert,
      onDelete: performQueuedCalendarDelete,
    });
  } else {
    calendarQueueRef.current.setHandlers({
      onUpsert: performQueuedCalendarUpsert,
      onDelete: performQueuedCalendarDelete,
    });
  }

  // Show skeleton only when we expect entries (authenticated or cached returning session)
  // and neither Firestore snapshot nor local startup cache has populated entries yet.
  const isLoading =
    (enabled || Boolean(sessionEmail)) && !hasLoadedSnapshot && !hasCachedEntries;

  useEffect(() => {
    if (!enabled) {
      if (cacheWriteTimerRef.current !== null) {
        window.clearTimeout(cacheWriteTimerRef.current);
        cacheWriteTimerRef.current = null;
      }

      // While a returning session is still confirming auth, keep cached entries visible.
      if (sessionEmail) {
        return;
      }

      hasLoadedSnapshotRef.current = false;
      lastKnownGoogleIdByEntryRef.current.clear();
      lastSyncedEventSigByEntryRef.current.clear();
      recentlyReplacedGoogleIdsRef.current.clear();
      setHasLoadedSnapshot(false);
      setHasCachedEntries(false);
      setEntries([]);
      setRecurrenceRules([]);
      recurrenceRulesRef.current = [];
      setSyncError(null);
      setLastCalendarSyncedTime(null);
      return;
    }

    hasLoadedSnapshotRef.current = false;
    setHasLoadedSnapshot(false);
    setSyncError(null);

    const scheduleCacheWrite = (nextRawEntries: JournalEntry[]) => {
      if (cacheWriteTimerRef.current !== null) {
        window.clearTimeout(cacheWriteTimerRef.current);
      }
      cacheWriteTimerRef.current = window.setTimeout(() => {
        cacheWriteTimerRef.current = null;
        writeCachedEntries(sessionEmailRef.current, nextRawEntries);
      }, 150);
    };

    const unsubscribe = journalRepository.subscribeEntries(
      (nextRawEntries) => {
        const normalEntries: JournalEntry[] = [];
        const rawRules: RecurrenceRuleEntry[] = [];
        for (const item of nextRawEntries) {
          if (isRecurrenceRuleDoc(item)) {
            rawRules.push(item);
          } else {
            normalEntries.push(item);
          }
        }
        const sortedRules = sortRecurrenceRules(rawRules);
        entriesRef.current = normalEntries;
        recurrenceRulesRef.current = sortedRules;
        hasLoadedSnapshotRef.current = true;
        setEntries(normalEntries);
        setRecurrenceRules(sortedRules);
        setHasLoadedSnapshot(true);
        setHasCachedEntries(true);
        setSyncError(null);
        scheduleCacheWrite(nextRawEntries);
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

    return () => {
      unsubscribe();
      if (cacheWriteTimerRef.current !== null) {
        window.clearTimeout(cacheWriteTimerRef.current);
        cacheWriteTimerRef.current = null;
      }
    };
  }, [enabled, sessionEmail]);

  /**
   * Outbound helper: enqueues a newly created ○ event entry to Google Calendar if configured.
   */
  const pushCreatedEventToCalendar = useCallback(async (entry: JournalEntry) => {
    if (
      entry.type !== 'event' ||
      !isFullDateKey(entry.dateKey) ||
      !googleCalendarService.isConfigured()
    ) {
      return;
    }

    await calendarQueueRef.current!.enqueueUpsert(entry.id);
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
        sourceMonthlyId: null,
        googleEventId: null,
        googleUpdatedAt: null,
        createdAt: now,
        updatedAt: now,
      };

      const previousEntries = entriesRef.current;
      try {
        if (plan.shifts.length > 0) {
          const shiftMap = new Map(plan.shifts.map((s) => [s.id, s.nextOrder]));
          const updatedEntries = entriesRef.current.map((item) => {
            const shiftedOrder = shiftMap.get(item.id);
            return shiftedOrder !== undefined
              ? { ...item, order: shiftedOrder }
              : item;
          });
          const nextEntries = [...updatedEntries, newEntry];
          entriesRef.current = nextEntries;
          setEntries(nextEntries);
          await Promise.all(
            plan.shifts.map((s) =>
              journalRepository.updateEntry(s.id, { order: s.nextOrder })
            )
          );
        } else {
          const nextEntries = [...entriesRef.current, newEntry];
          entriesRef.current = nextEntries;
          setEntries(nextEntries);
        }
        await journalRepository.addEntry(newEntry);
        void pushCreatedEventToCalendar(newEntry);
        return newEntry;
      } catch {
        entriesRef.current = previousEntries;
        setEntries(previousEntries);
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
    const previousEntries = entriesRef.current;
    try {
      if (entry.status === 'migrated' || entry.status === 'scheduled') {
        const nextEntries = entriesRef.current.map((item) =>
          item.id === entry.id
            ? { ...item, status: 'open' as const, migratedToId: null }
            : item
        );
        entriesRef.current = nextEntries;
        setEntries(nextEntries);
        await journalRepository.updateEntry(entry.id, {
          status: 'open',
          migratedToId: null,
        });
        return;
      }

      const nextStatus: 'done' | 'open' =
        entry.status === 'open' ? 'done' : 'open';
      const linked = findLinkedCounterpart(entriesRef.current, entry);
      const updateIds = new Set<string>([entry.id]);
      const updates: Array<Promise<void>> = [
        journalRepository.updateEntry(entry.id, { status: nextStatus }),
      ];

      if (linked) {
        updateIds.add(linked.id);
        updates.push(
          journalRepository.updateEntry(linked.id, { status: nextStatus })
        );
      }

      const nextEntries: JournalEntry[] = entriesRef.current.map((item) =>
        updateIds.has(item.id) ? { ...item, status: nextStatus } : item
      );
      entriesRef.current = nextEntries;
      setEntries(nextEntries);

      await Promise.all(updates);
    } catch {
      entriesRef.current = previousEntries;
      setEntries(previousEntries);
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
    const linked = findLinkedCounterpart(entriesRef.current, entry);
    const shouldClearMigrated =
      nextStatus === 'open' &&
      (entry.status === 'migrated' || entry.status === 'scheduled');

    try {
      const updates: Array<Promise<void>> = [
        journalRepository.updateEntry(entry.id, {
          status: nextStatus,
          ...(shouldClearMigrated ? { migratedToId: null } : {}),
        }),
      ];

      if (linked) {
        updates.push(
          journalRepository.updateEntry(linked.id, { status: nextStatus })
        );
      }

      await Promise.all(updates);
      entriesRef.current = entriesRef.current.map((item) => {
        if (item.id === entry.id) {
          return {
            ...item,
            status: nextStatus,
            ...(shouldClearMigrated ? { migratedToId: null } : {}),
          };
        }
        if (linked && item.id === linked.id) {
          return { ...item, status: nextStatus };
        }
        return item;
      });
    } catch {
      setSyncError('상태 변경에 실패했습니다.');
    }
  }, []);

  const reorderEntries = useCallback(
    async (orderedEntries: JournalEntry[]): Promise<void> => {
      if (orderedEntries.length === 0) return;

      const currentById = new Map(
        entriesRef.current.map((item) => [item.id, item])
      );
      const patchMap = new Map<string, { order?: number; indent?: 0 | 1 }>();

      orderedEntries.forEach((entry, index) => {
        const current = currentById.get(entry.id) ?? entry;
        const nextIndent: 0 | 1 = entry.indent === 1 ? 1 : 0;
        const currentIndent: 0 | 1 = current.indent === 1 ? 1 : 0;
        const orderChanged = current.order !== index;
        const indentChanged = currentIndent !== nextIndent;

        if (orderChanged || indentChanged) {
          patchMap.set(entry.id, {
            ...(orderChanged ? { order: index } : {}),
            ...(indentChanged ? { indent: nextIndent } : {}),
          });
        }
      });

      if (patchMap.size === 0) return;

      const applyPatches = (list: JournalEntry[]) =>
        list.map((item) => {
          const patch = patchMap.get(item.id);
          return patch ? { ...item, ...patch } : item;
        });

      // Optimistic local state update so reordering + grouping feel immediate
      entriesRef.current = applyPatches(entriesRef.current);
      setEntries((prev) => applyPatches(prev));

      try {
        await Promise.all(
          Array.from(patchMap.entries()).map(([id, patch]) =>
            journalRepository.updateEntry(id, patch)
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

      const latestEntry =
        entriesRef.current.find((item) => item.id === entry.id) ?? entry;

      const effectiveType = nextType ?? latestEntry.type;
      let content = trimmed;
      let eventTime: string | null = null;

      if (effectiveType === 'event') {
        const parsed = parseEventTimeAndContent(trimmed);
        content = parsed.content;
        eventTime = parsed.eventTime;
      }

      if (!content) return;

      const currentEventTime =
        latestEntry.type === 'event' ? (latestEntry.eventTime ?? null) : null;
      const nextEventTime = effectiveType === 'event' ? eventTime : null;
      if (
        effectiveType === latestEntry.type &&
        content === latestEntry.content &&
        nextEventTime === currentEventTime
      ) {
        return;
      }

      const wasEvent = latestEntry.type === 'event';
      const isNowEvent = effectiveType === 'event';
      const changedFromEvent = wasEvent && !isNowEvent;
      const changedToTask =
        latestEntry.type !== 'task' && effectiveType === 'task';
      const changedType = latestEntry.type !== effectiveType;
      const linked = changedType
        ? findLinkedCounterpart(entriesRef.current, latestEntry)
        : undefined;

      const nextStatus =
        effectiveType === 'task'
          ? changedToTask
            ? 'open'
            : latestEntry.status
          : 'open';

      try {
        const entryPatch: JournalEntryPatch = {
          type: effectiveType,
          content,
          eventTime: nextEventTime,
          status: nextStatus,
          ...(changedType ? { migratedToId: null, sourceMonthlyId: null } : {}),
          ...(changedFromEvent
            ? { googleEventId: null, googleUpdatedAt: null }
            : {}),
        };

        await journalRepository.updateEntry(latestEntry.id, entryPatch);

        if (changedType && linked) {
          const linkedPatch: JournalEntryPatch =
            linked.scope === 'monthly'
              ? { migratedToId: null }
              : { sourceMonthlyId: null };
          await journalRepository.updateEntry(linked.id, linkedPatch);

          entriesRef.current = entriesRef.current.map((item) => {
            if (item.id === latestEntry.id) {
              return { ...item, ...entryPatch };
            }
            if (item.id === linked.id) {
              return { ...item, ...linkedPatch };
            }
            return item;
          });
        } else {
          entriesRef.current = entriesRef.current.map((item) =>
            item.id === latestEntry.id ? { ...item, ...entryPatch } : item
          );
        }

        // If changed from ○ event -> task/note, enqueue serialized Google Calendar removal
        if (changedFromEvent && googleCalendarService.isConfigured()) {
          void calendarQueueRef.current!.enqueueDelete(
            latestEntry.id,
            latestEntry.googleEventId ?? null
          );
          return;
        }

        // Enqueue serialized, non-blocking outbound Google Calendar update/create
        if (
          isNowEvent &&
          isFullDateKey(latestEntry.dateKey) &&
          googleCalendarService.isConfigured()
        ) {
          void calendarQueueRef.current!.enqueueUpsert(latestEntry.id);
        }
      } catch {
        setSyncError('항목 수정에 실패했습니다.');
      }
    },
    []
  );

  const moveEntryBlockToTarget = useCallback(
    async (
      entry: JournalEntry,
      targetScope: LogScope,
      targetDateKey: string,
      sourceStatus: 'migrated' | 'scheduled',
      pushEventToCalendar: boolean
    ): Promise<{
      newParent: JournalEntry;
      movedOriginalTaskIds: string[];
    }> => {
      // Deduplicate when migrating a linked daily task back into the same open monthly log
      if (entry.scope === 'daily' && targetScope === 'monthly') {
        const linkedMonthly = findLinkedCounterpart(entriesRef.current, entry);
        if (
          linkedMonthly &&
          linkedMonthly.scope === 'monthly' &&
          linkedMonthly.dateKey === targetDateKey &&
          linkedMonthly.status === 'open'
        ) {
          const migratableChildren = findMigratableChildren(
            entriesRef.current,
            entry
          );
          const patchMap = new Map<string, JournalEntryPatch>();
          patchMap.set(entry.id, {
            status: sourceStatus,
            migratedToId: linkedMonthly.id,
            sourceMonthlyId: null,
          });
          patchMap.set(linkedMonthly.id, { migratedToId: null });
          const movedOriginalTaskIds: string[] = [entry.id];

          for (const child of migratableChildren) {
            if (child.type === 'task' && child.status === 'open') {
              const childMonthly = findLinkedCounterpart(
                entriesRef.current,
                child
              );
              if (
                childMonthly &&
                childMonthly.scope === 'monthly' &&
                childMonthly.dateKey === targetDateKey &&
                childMonthly.status === 'open'
              ) {
                patchMap.set(child.id, {
                  status: sourceStatus,
                  migratedToId: childMonthly.id,
                  sourceMonthlyId: null,
                });
                patchMap.set(childMonthly.id, { migratedToId: null });
                movedOriginalTaskIds.push(child.id);
              }
            }
          }

          await Promise.all(
            Array.from(patchMap.entries()).map(([id, patch]) =>
              journalRepository.updateEntry(id, patch)
            )
          );

          entriesRef.current = entriesRef.current.map((item) => {
            const patch = patchMap.get(item.id);
            return patch ? { ...item, ...patch } : item;
          });

          return { newParent: linkedMonthly, movedOriginalTaskIds };
        }
      }

      const migratableChildren = findMigratableChildren(
        entriesRef.current,
        entry
      );
      const parentLinked = findLinkedCounterpart(entriesRef.current, entry);
      const childLinkList = migratableChildren.map((child) =>
        child.type === 'task' && child.status === 'open'
          ? findLinkedCounterpart(entriesRef.current, child)
          : undefined
      );
      const parentIndent: 0 | 1 = entry.indent === 1 ? 1 : 0;
      const blockSize = 1 + migratableChildren.length;

      const plan = computeInsertOrderPlan(
        entriesRef.current,
        targetScope,
        targetDateKey,
        entry.type,
        parentIndent,
        blockSize
      );

      const now = Date.now();
      const parentSourceMonthlyId =
        entry.scope === 'daily' &&
        targetScope === 'daily' &&
        parentLinked?.scope === 'monthly'
          ? parentLinked.id
          : null;

      const newParent: JournalEntry = {
        id: generateId(),
        scope: targetScope,
        dateKey: targetDateKey,
        type: entry.type,
        status: 'open',
        content: entry.content,
        priority: Boolean(entry.priority),
        indent: parentIndent,
        eventTime: entry.eventTime ?? null,
        order: plan.order,
        migratedToId: null,
        sourceMonthlyId: parentSourceMonthlyId,
        googleEventId: null,
        googleUpdatedAt: null,
        createdAt: now,
        updatedAt: now,
      };

      const childPairs = migratableChildren.map((child, idx) => {
        const childLinked = childLinkList[idx];
        const childSourceMonthlyId =
          child.scope === 'daily' &&
          targetScope === 'daily' &&
          childLinked?.scope === 'monthly'
            ? childLinked.id
            : null;

        return {
          original: child,
          linked: childLinked,
          clone: {
            id: generateId(),
            scope: targetScope,
            dateKey: targetDateKey,
            type: child.type,
            status: 'open' as const,
            content: child.content,
            priority: Boolean(child.priority),
            indent: 1 as const,
            eventTime: child.eventTime ?? null,
            order: plan.order + 1 + idx,
            migratedToId: null,
            sourceMonthlyId: childSourceMonthlyId,
            googleEventId: null,
            googleUpdatedAt: null,
            createdAt: now + 1 + idx,
            updatedAt: now + 1 + idx,
          } satisfies JournalEntry,
        };
      });

      const newBlockEntries: JournalEntry[] = [
        newParent,
        ...childPairs.map((pair) => pair.clone),
      ];

      // 1) Shift trailing entries in the target dateKey by blockSize to make room
      if (plan.shifts.length > 0) {
        const shiftMap = new Map(plan.shifts.map((s) => [s.id, s.nextOrder]));
        entriesRef.current = entriesRef.current.map((item) => {
          const shiftedOrder = shiftMap.get(item.id);
          return shiftedOrder !== undefined
            ? { ...item, order: shiftedOrder }
            : item;
        });
        setEntries(entriesRef.current);
        await Promise.all(
          plan.shifts.map((s) =>
            journalRepository.updateEntry(s.id, { order: s.nextOrder })
          )
        );
      }

      // 2) Insert [newParent, ...newChildren] contiguously in the target dateKey
      for (const created of newBlockEntries) {
        await journalRepository.addEntry(created);
      }

      // 3) Mark original parent & moved open task children as migrated/scheduled
      //    (original note children stay untouched on the original date)
      //    and propagate/clean up linked Monthly <-> Daily links.
      const patchMap = new Map<string, JournalEntryPatch>();
      const movedOriginalTaskIds: string[] = [entry.id];

      const applySourceAndLinkPatches = (
        original: JournalEntry,
        clone: JournalEntry,
        linked: JournalEntry | undefined
      ) => {
        patchMap.set(original.id, {
          status: sourceStatus,
          migratedToId: clone.id,
          ...(original.sourceMonthlyId ? { sourceMonthlyId: null } : {}),
        });

        if (!linked) return;

        if (original.scope === 'daily' && linked.scope === 'monthly') {
          if (targetScope === 'daily') {
            patchMap.set(linked.id, { migratedToId: clone.id });
          } else {
            patchMap.set(linked.id, {
              status: sourceStatus,
              migratedToId: clone.id,
            });
          }
        } else if (original.scope === 'monthly' && linked.scope === 'daily') {
          if (linked.status === 'open') {
            patchMap.set(linked.id, {
              status: sourceStatus,
              migratedToId: clone.id,
              sourceMonthlyId: null,
            });
          } else {
            patchMap.set(linked.id, { sourceMonthlyId: null });
          }
        }
      };

      applySourceAndLinkPatches(entry, newParent, parentLinked);

      for (const { original, linked, clone } of childPairs) {
        if (original.type === 'task' && original.status === 'open') {
          movedOriginalTaskIds.push(original.id);
          applySourceAndLinkPatches(original, clone, linked);
        }
      }

      await Promise.all(
        Array.from(patchMap.entries()).map(([id, patch]) =>
          journalRepository.updateEntry(id, patch)
        )
      );

      // Keep entriesRef synchronized immediately for consecutive batch migrations
      entriesRef.current = mergeById(
        entriesRef.current.map((item) => {
          const patch = patchMap.get(item.id);
          return patch ? { ...item, ...patch } : item;
        }),
        newBlockEntries
      );

      if (pushEventToCalendar) {
        void pushCreatedEventToCalendar(newParent);
      }

      return { newParent, movedOriginalTaskIds };
    },
    [pushCreatedEventToCalendar]
  );

  const migrateEntry = useCallback(
    async (
      entry: JournalEntry,
      targetScope: LogScope,
      targetDateKey: string
    ): Promise<JournalEntry | null> => {
      try {
        const { newParent } = await moveEntryBlockToTarget(
          entry,
          targetScope,
          targetDateKey,
          'migrated',
          true
        );
        return newParent;
      } catch {
        setSyncError('항목 마이그레이션에 실패했습니다.');
        return null;
      }
    },
    [moveEntryBlockToTarget]
  );

  const migrateMultipleEntries = useCallback(
    async (
      items: JournalEntry[],
      targetScope: LogScope,
      targetDateKey: string
    ): Promise<number> => {
      if (items.length === 0) return 0;

      const orderedItems = [...items].sort(
        (a, b) =>
          a.dateKey.localeCompare(b.dateKey) || compareEntriesByOrder(a, b)
      );
      const processedIds = new Set<string>();
      let migratedCount = 0;

      try {
        for (const entry of orderedItems) {
          if (processedIds.has(entry.id)) {
            continue;
          }

          const { movedOriginalTaskIds } = await moveEntryBlockToTarget(
            entry,
            targetScope,
            targetDateKey,
            'migrated',
            true
          );

          for (const movedId of movedOriginalTaskIds) {
            processedIds.add(movedId);
          }
          migratedCount += movedOriginalTaskIds.length;
        }
        return migratedCount;
      } catch {
        setSyncError('항목 일괄 이동에 실패했습니다.');
        return migratedCount;
      }
    },
    [moveEntryBlockToTarget]
  );

  const scheduleEntry = useCallback(
    async (
      entry: JournalEntry,
      futureMonthKey: string
    ): Promise<JournalEntry | null> => {
      try {
        const { newParent } = await moveEntryBlockToTarget(
          entry,
          'future',
          futureMonthKey,
          'scheduled',
          false
        );
        return newParent;
      } catch {
        setSyncError('스케줄 이동에 실패했습니다.');
        return null;
      }
    },
    [moveEntryBlockToTarget]
  );

  const sendMonthlyToToday = useCallback(
    async (entry: JournalEntry): Promise<SendToTodayResult | null> => {
      if (
        entry.scope !== 'monthly' ||
        entry.type !== 'task' ||
        entry.status !== 'open'
      ) {
        return null;
      }

      const todayKey = getTodayKey();
      const existingLinkedDaily = findLinkedDailyForMonthly(
        entriesRef.current,
        entry
      );

      if (existingLinkedDaily) {
        if (existingLinkedDaily.dateKey === todayKey) {
          return { entry: existingLinkedDaily, status: 'already_today' };
        }

        if (existingLinkedDaily.status === 'open') {
          try {
            const { newParent } = await moveEntryBlockToTarget(
              existingLinkedDaily,
              'daily',
              todayKey,
              'migrated',
              true
            );
            return { entry: newParent, status: 'moved' };
          } catch {
            setSyncError('오늘 데일리로 보내기에 실패했습니다.');
            return null;
          }
        }
      }

      try {
        const rawChildren = findMigratableChildren(entriesRef.current, entry);
        const childrenToSend: Array<{
          child: JournalEntry;
          staleLinkedDaily?: JournalEntry;
        }> = [];

        for (const child of rawChildren) {
          if (child.type === 'task' && child.status === 'open') {
            const linkedChildDaily = findLinkedDailyForMonthly(
              entriesRef.current,
              child
            );
            if (linkedChildDaily && linkedChildDaily.dateKey === todayKey) {
              continue;
            }
            childrenToSend.push({
              child,
              staleLinkedDaily:
                linkedChildDaily &&
                linkedChildDaily.dateKey !== todayKey &&
                linkedChildDaily.status === 'open'
                  ? linkedChildDaily
                  : undefined,
            });
          } else {
            childrenToSend.push({ child });
          }
        }

        const parentIndent: 0 | 1 = entry.indent === 1 ? 1 : 0;
        const blockSize = 1 + childrenToSend.length;
        const plan = computeInsertOrderPlan(
          entriesRef.current,
          'daily',
          todayKey,
          entry.type,
          parentIndent,
          blockSize
        );

        if (plan.shifts.length > 0) {
          const shiftMap = new Map(plan.shifts.map((s) => [s.id, s.nextOrder]));
          entriesRef.current = entriesRef.current.map((item) => {
            const shiftedOrder = shiftMap.get(item.id);
            return shiftedOrder !== undefined
              ? { ...item, order: shiftedOrder }
              : item;
          });
          setEntries(entriesRef.current);
          await Promise.all(
            plan.shifts.map((s) =>
              journalRepository.updateEntry(s.id, { order: s.nextOrder })
            )
          );
        }

        const now = Date.now();
        const newParent: JournalEntry = {
          id: generateId(),
          scope: 'daily',
          dateKey: todayKey,
          type: entry.type,
          status: 'open',
          content: entry.content,
          priority: Boolean(entry.priority),
          indent: parentIndent,
          eventTime: entry.eventTime ?? null,
          order: plan.order,
          migratedToId: null,
          sourceMonthlyId: entry.id,
          googleEventId: null,
          googleUpdatedAt: null,
          createdAt: now,
          updatedAt: now,
        };

        const childPairs = childrenToSend.map(
          ({ child, staleLinkedDaily }, idx) => ({
            original: child,
            staleLinkedDaily,
            clone: {
              id: generateId(),
              scope: 'daily' as const,
              dateKey: todayKey,
              type: child.type,
              status: 'open' as const,
              content: child.content,
              priority: Boolean(child.priority),
              indent: 1 as const,
              eventTime: child.eventTime ?? null,
              order: plan.order + 1 + idx,
              migratedToId: null,
              sourceMonthlyId: child.type === 'task' ? child.id : null,
              googleEventId: null,
              googleUpdatedAt: null,
              createdAt: now + 1 + idx,
              updatedAt: now + 1 + idx,
            } satisfies JournalEntry,
          })
        );

        const newBlockEntries: JournalEntry[] = [
          newParent,
          ...childPairs.map((pair) => pair.clone),
        ];

        for (const created of newBlockEntries) {
          await journalRepository.addEntry(created);
        }

        const patchMap = new Map<string, JournalEntryPatch>();
        patchMap.set(entry.id, { migratedToId: newParent.id });
        if (existingLinkedDaily && existingLinkedDaily.status !== 'open') {
          patchMap.set(existingLinkedDaily.id, { sourceMonthlyId: null });
        }

        for (const { original, staleLinkedDaily, clone } of childPairs) {
          if (original.type === 'task' && original.status === 'open') {
            patchMap.set(original.id, { migratedToId: clone.id });
            if (staleLinkedDaily) {
              patchMap.set(staleLinkedDaily.id, {
                status: 'migrated',
                migratedToId: clone.id,
                sourceMonthlyId: null,
              });
            }
          }
        }

        await Promise.all(
          Array.from(patchMap.entries()).map(([id, patch]) =>
            journalRepository.updateEntry(id, patch)
          )
        );

        entriesRef.current = mergeById(
          entriesRef.current.map((item) => {
            const patch = patchMap.get(item.id);
            return patch ? { ...item, ...patch } : item;
          }),
          newBlockEntries
        );

        return { entry: newParent, status: 'sent' };
      } catch {
        setSyncError('오늘 데일리로 보내기에 실패했습니다.');
        return null;
      }
    },
    [moveEntryBlockToTarget]
  );

  const deleteEntry = useCallback(async (id: string): Promise<void> => {
    const target = entriesRef.current.find((item) => item.id === id);

    try {
      await journalRepository.deleteEntry(id);
      entriesRef.current = entriesRef.current.filter((item) => item.id !== id);

      // Remember skipped date on the parent rule so auto-materializer does not resurrect it
      if (target && target.scope === 'daily' && target.recurrenceRuleId) {
        const parentRule = recurrenceRulesRef.current.find(
          (r) => r.id === target.recurrenceRuleId
        );
        if (parentRule) {
          const existingExcluded = parentRule.recurrenceRule.excludedDateKeys ?? [];
          if (!existingExcluded.includes(target.dateKey)) {
            const nextRule = sanitizeRecurrenceRuleConfig({
              ...parentRule.recurrenceRule,
              excludedDateKeys: [...existingExcluded, target.dateKey],
            });
            recurrenceRulesRef.current = recurrenceRulesRef.current.map((r) =>
              r.id === parentRule.id ? { ...r, recurrenceRule: nextRule } : r
            );
            await journalRepository.updateEntry(parentRule.id, {
              recurrenceRule: nextRule,
            });
          }
        }
      }

      if (
        target &&
        target.type === 'event' &&
        googleCalendarService.isConfigured()
      ) {
        void calendarQueueRef.current!.enqueueDelete(
          id,
          target.googleEventId ?? null
        );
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
        entriesRef.current = upsertById(entriesRef.current, restored);
        void pushCreatedEventToCalendar(restored);
      } catch {
        setSyncError('항목 복원에 실패했습니다.');
      }
    },
    [pushCreatedEventToCalendar]
  );

  /**
   * Bidirectional Sync:
   * 1) Wait for any in-flight outbound calendar mutations so we never race against them.
   * 2) Fetch Google Calendar events (±2 months) via `list` and merge into Firestore
   *    deduplicating by normalized googleEventId (and unlinked same-signature fallback).
   * 3) Push any remaining local ○ events missing googleEventId via the serialized queue.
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
      const queue = calendarQueueRef.current!;
      await queue.waitForAllIdle();

      let syncRefDate = new Date();
      let syncStartEpoch = queue.getEpoch();
      let remoteEvents = await googleCalendarService.listRecentEvents(
        syncRefDate
      );

      // If an outbound event mutation happened while `list` was in flight, wait and re-fetch once
      if (queue.getEpoch() !== syncStartEpoch) {
        await queue.waitForAllIdle();
        syncRefDate = new Date();
        syncStartEpoch = queue.getEpoch();
        remoteEvents = await googleCalendarService.listRecentEvents(syncRefDate);
        if (queue.getEpoch() !== syncStartEpoch) {
          return {
            status: 'ok',
            createdCount: 0,
            updatedCount: 0,
            pushedCount: 0,
            deletedCount: 0,
          };
        }
      }

      // Prune expired entries from recentlyReplacedGoogleIdsRef (2-minute TTL)
      const nowMs = Date.now();
      for (const [oldId, ts] of recentlyReplacedGoogleIdsRef.current.entries()) {
        if (nowMs - ts > 120_000) {
          recentlyReplacedGoogleIdsRef.current.delete(oldId);
        }
      }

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
          !queue.hasInFlight(item.id)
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

        // Skip stale remote IDs that were just replaced/deleted locally
        if (
          !existing &&
          recentlyReplacedGoogleIdsRef.current.has(normalizedRemoteId)
        ) {
          continue;
        }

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
            const idPatch: JournalEntryPatch = {
              googleEventId: remote.googleEventId,
              googleUpdatedAt: remote.googleUpdatedAt,
            };
            await journalRepository.updateEntry(matched.id, idPatch);
            const linkedEntry: JournalEntry = {
              ...matched,
              ...idPatch,
            };
            entriesRef.current = entriesRef.current.map((item) =>
              item.id === matched.id ? linkedEntry : item
            );
            lastKnownGoogleIdByEntryRef.current.set(
              matched.id,
              remote.googleEventId
            );
            lastSyncedEventSigByEntryRef.current.set(matched.id, sig);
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
            sourceMonthlyId: null,
            googleEventId: remote.googleEventId,
            googleUpdatedAt: remote.googleUpdatedAt,
            createdAt: now,
            updatedAt: now,
          };

          await journalRepository.addEntry(created);
          entriesRef.current = upsertById(entriesRef.current, created);
          lastKnownGoogleIdByEntryRef.current.set(
            created.id,
            remote.googleEventId
          );
          lastSyncedEventSigByEntryRef.current.set(
            created.id,
            makeEventSignature(remote.dateKey, remote.eventTime, remote.content)
          );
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

        if (isRemoteNewer) {
          const hasChanges =
            needsCanonicalId ||
            existing.content !== remote.content ||
            existing.dateKey !== remote.dateKey ||
            (existing.eventTime ?? null) !== remote.eventTime ||
            (existing.googleUpdatedAt ?? null) !== remote.googleUpdatedAt;

          if (hasChanges) {
            const remotePatch: JournalEntryPatch = {
              content: remote.content,
              dateKey: remote.dateKey,
              eventTime: remote.eventTime,
              googleEventId: remote.googleEventId,
              googleUpdatedAt: remote.googleUpdatedAt,
            };
            await journalRepository.updateEntry(existing.id, remotePatch);
            entriesRef.current = entriesRef.current.map((item) =>
              item.id === existing.id ? { ...item, ...remotePatch } : item
            );
            lastKnownGoogleIdByEntryRef.current.set(
              existing.id,
              remote.googleEventId
            );
            lastSyncedEventSigByEntryRef.current.set(
              existing.id,
              makeEventSignature(
                remote.dateKey,
                remote.eventTime,
                remote.content
              )
            );
            updatedCount += 1;
          }
        } else if (needsCanonicalId) {
          // Only canonicalize the ID without overwriting newer local edits
          const idOnlyPatch: JournalEntryPatch = {
            googleEventId: remote.googleEventId,
          };
          await journalRepository.updateEntry(existing.id, idOnlyPatch);
          entriesRef.current = entriesRef.current.map((item) =>
            item.id === existing.id ? { ...item, ...idOnlyPatch } : item
          );
          lastKnownGoogleIdByEntryRef.current.set(
            existing.id,
            remote.googleEventId
          );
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
          !queue.hasInFlight(item.id) &&
          item.dateKey >= minSyncDateKey &&
          item.dateKey <= maxSyncDateKey &&
          !remoteIdSet.has(normalizeGoogleEventId(item.googleEventId!))
        ) {
          await journalRepository.deleteEntry(item.id);
          lastKnownGoogleIdByEntryRef.current.delete(item.id);
          lastSyncedEventSigByEntryRef.current.delete(item.id);
          deletedIds.add(item.id);
          deletedCount += 1;
        }
      }

      if (deletedIds.size > 0) {
        entriesRef.current = entriesRef.current.filter(
          (item) => !deletedIds.has(item.id)
        );
      }

      // Push remaining local ○ events that still have no googleEventId via the serialized queue
      for (const item of currentEntries) {
        if (
          !deletedIds.has(item.id) &&
          item.type === 'event' &&
          isFullDateKey(item.dateKey) &&
          item.status === 'open' &&
          !item.googleEventId &&
          !linkedLocalIds.has(item.id) &&
          !queue.hasInFlight(item.id)
        ) {
          await queue.enqueueUpsert(item.id);
          if (lastKnownGoogleIdByEntryRef.current.has(item.id)) {
            pushedCount += 1;
          }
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

  /**
   * Creates missing daily task occurrences for the given recurrence rules
   * within [fromDateKey, toDateKey] using deterministic IDs so concurrent
   * tabs/devices never duplicate entries.
   */
  const materializeMissingForRules = useCallback(
    async (
      rulesToProcess: RecurrenceRuleEntry[],
      fromDateKey: string,
      toDateKey: string
    ): Promise<number> => {
      const activeRules = rulesToProcess.filter((r) => r.recurrenceRule.active);
      if (activeRules.length === 0) return 0;

      const workingEntries = [...entriesRef.current];
      const toCreate: JournalEntry[] = [];
      const now = Date.now();

      for (const ruleDoc of activeRules) {
        const coveredDates = new Set(
          workingEntries
            .filter(
              (item) =>
                item.scope === 'daily' && item.recurrenceRuleId === ruleDoc.id
            )
            .map((item) => item.dateKey)
        );

        const targetDates = computeMaterializationDates(
          ruleDoc.recurrenceRule,
          fromDateKey,
          toDateKey
        );

        for (const dateKey of targetDates) {
          if (coveredDates.has(dateKey)) continue;

          const dayItems = workingEntries.filter(
            (item) => item.scope === 'daily' && item.dateKey === dateKey
          );
          const nextOrder =
            dayItems.length === 0
              ? 0
              : Math.max(...dayItems.map((item) => item.order)) + 1;

          const instance: JournalEntry = {
            id: buildRecurringInstanceId(ruleDoc.id, dateKey),
            scope: 'daily',
            dateKey,
            type: 'task',
            status: 'open',
            content: ruleDoc.content,
            priority: Boolean(ruleDoc.priority),
            indent: 0,
            eventTime: null,
            order: nextOrder,
            migratedToId: null,
            sourceMonthlyId: null,
            googleEventId: null,
            googleUpdatedAt: null,
            recurrenceRuleId: ruleDoc.id,
            recurrenceFrequency: ruleDoc.recurrenceRule.frequency,
            createdAt: now,
            updatedAt: now,
          };

          toCreate.push(instance);
          workingEntries.push(instance);
          coveredDates.add(dateKey);
        }
      }

      if (toCreate.length === 0) return 0;

      const mergedEntries = mergeById(entriesRef.current, toCreate);
      entriesRef.current = mergedEntries;
      setEntries(mergedEntries);

      // Write in small parallel batches so Firestore stays responsive
      const BATCH_SIZE = 12;
      for (let i = 0; i < toCreate.length; i += BATCH_SIZE) {
        const chunk = toCreate.slice(i, i + BATCH_SIZE);
        await Promise.all(chunk.map((item) => journalRepository.addEntry(item)));
      }

      return toCreate.length;
    },
    []
  );

  // Auto-roll the 1-month materialization window whenever snapshot loads or rules update
  useEffect(() => {
    if (!enabled || !hasLoadedSnapshot || recurrenceRules.length === 0) {
      return;
    }
    if (recurrenceMaterializingRef.current) {
      return;
    }

    const todayKey = getTodayKey();
    const horizonEnd = getHorizonEndDateKey(todayKey);

    // Quick check before acquiring lock so idle snapshots do zero work
    const hasMissing = recurrenceRules.some((ruleDoc) => {
      if (!ruleDoc.recurrenceRule.active) return false;
      const covered = new Set(
        entriesRef.current
          .filter(
            (item) =>
              item.scope === 'daily' && item.recurrenceRuleId === ruleDoc.id
          )
          .map((item) => item.dateKey)
      );
      const dates = computeMaterializationDates(
        ruleDoc.recurrenceRule,
        todayKey,
        horizonEnd
      );
      return dates.some((d) => !covered.has(d));
    });

    if (!hasMissing) return;

    recurrenceMaterializingRef.current = true;
    void materializeMissingForRules(recurrenceRules, todayKey, horizonEnd)
      .catch((err) => {
        console.error('Failed to materialize recurring tasks:', err);
      })
      .finally(() => {
        recurrenceMaterializingRef.current = false;
      });
  }, [enabled, hasLoadedSnapshot, recurrenceRules, materializeMissingForRules]);

  const createRecurringTask = useCallback(
    async ({
      anchorDateKey,
      content,
      priority = false,
      rule,
    }: CreateRecurringTaskParams): Promise<RecurrenceRuleEntry | null> => {
      const trimmed = content.trim();
      if (!trimmed) return null;

      const cleanedRule = sanitizeRecurrenceRuleConfig({
        ...rule,
        startDateKey: rule.startDateKey || anchorDateKey,
        active: true,
      });
      const now = Date.now();
      const ruleDoc: RecurrenceRuleEntry = {
        id: `rec_${generateId()}`,
        scope: 'future',
        dateKey: RECURRENCE_RULE_DATE_KEY,
        type: 'task',
        status: 'open',
        content: trimmed,
        priority: Boolean(priority),
        indent: 0,
        eventTime: null,
        order: 0,
        migratedToId: null,
        sourceMonthlyId: null,
        googleEventId: null,
        googleUpdatedAt: null,
        isRecurrenceRule: true,
        recurrenceRule: cleanedRule,
        createdAt: now,
        updatedAt: now,
      };

      try {
        await journalRepository.addEntry(ruleDoc);
        const nextRules = sortRecurrenceRules(
          upsertById(recurrenceRulesRef.current, ruleDoc)
        );
        recurrenceRulesRef.current = nextRules;
        setRecurrenceRules(nextRules);

        const todayKey = getTodayKey();
        const fromDateKey =
          cleanedRule.startDateKey < todayKey
            ? cleanedRule.startDateKey
            : todayKey;
        const horizonFromToday = getHorizonEndDateKey(todayKey);
        const horizonFromAnchor = getHorizonEndDateKey(anchorDateKey);
        const toDateKey =
          horizonFromAnchor > horizonFromToday
            ? horizonFromAnchor
            : horizonFromToday;

        await materializeMissingForRules([ruleDoc], fromDateKey, toDateKey);
        return ruleDoc;
      } catch {
        setSyncError('반복 할 일 저장에 실패했습니다.');
        return null;
      }
    },
    [materializeMissingForRules]
  );

  const attachRecurrenceToEntry = useCallback(
    async (
      entry: JournalEntry,
      rule: RecurrenceRuleConfig
    ): Promise<RecurrenceRuleEntry | null> => {
      if (entry.scope !== 'daily' || entry.type !== 'task') return null;

      const cleanedRule = sanitizeRecurrenceRuleConfig({
        ...rule,
        startDateKey: entry.dateKey,
        active: true,
      });
      const now = Date.now();
      const ruleDoc: RecurrenceRuleEntry = {
        id: `rec_${generateId()}`,
        scope: 'future',
        dateKey: RECURRENCE_RULE_DATE_KEY,
        type: 'task',
        status: 'open',
        content: entry.content,
        priority: Boolean(entry.priority),
        indent: 0,
        eventTime: null,
        order: 0,
        migratedToId: null,
        sourceMonthlyId: null,
        googleEventId: null,
        googleUpdatedAt: null,
        isRecurrenceRule: true,
        recurrenceRule: cleanedRule,
        createdAt: now,
        updatedAt: now,
      };

      try {
        await journalRepository.addEntry(ruleDoc);
        await journalRepository.updateEntry(entry.id, {
          recurrenceRuleId: ruleDoc.id,
          recurrenceFrequency: cleanedRule.frequency,
        });

        const updatedEntries = entriesRef.current.map((item) =>
          item.id === entry.id
            ? {
                ...item,
                recurrenceRuleId: ruleDoc.id,
                recurrenceFrequency: cleanedRule.frequency,
              }
            : item
        );
        entriesRef.current = updatedEntries;
        setEntries(updatedEntries);

        const nextRules = sortRecurrenceRules(
          upsertById(recurrenceRulesRef.current, ruleDoc)
        );
        recurrenceRulesRef.current = nextRules;
        setRecurrenceRules(nextRules);

        const todayKey = getTodayKey();
        const fromDateKey =
          entry.dateKey < todayKey ? entry.dateKey : todayKey;
        const horizonFromToday = getHorizonEndDateKey(todayKey);
        const horizonFromEntry = getHorizonEndDateKey(entry.dateKey);
        const toDateKey =
          horizonFromEntry > horizonFromToday
            ? horizonFromEntry
            : horizonFromToday;

        await materializeMissingForRules([ruleDoc], fromDateKey, toDateKey);
        return ruleDoc;
      } catch {
        setSyncError('반복 설정 저장에 실패했습니다.');
        return null;
      }
    },
    [materializeMissingForRules]
  );

  const updateRecurrenceRule = useCallback(
    async (
      ruleId: string,
      { content, priority, rule }: UpdateRecurrenceRuleParams
    ): Promise<boolean> => {
      const existingRule = recurrenceRulesRef.current.find(
        (r) => r.id === ruleId
      );
      const trimmed = content.trim();
      if (!existingRule || !trimmed) return false;

      const cleanedRule = sanitizeRecurrenceRuleConfig(rule);
      const nextPriority =
        priority !== undefined ? Boolean(priority) : Boolean(existingRule.priority);
      const now = Date.now();
      const updatedRuleDoc: RecurrenceRuleEntry = {
        ...existingRule,
        content: trimmed,
        priority: nextPriority,
        recurrenceRule: cleanedRule,
        updatedAt: now,
      };

      try {
        await journalRepository.updateEntry(ruleId, {
          content: trimmed,
          priority: nextPriority,
          recurrenceRule: cleanedRule,
          updatedAt: now,
        });

        const nextRules = sortRecurrenceRules(
          recurrenceRulesRef.current.map((r) =>
            r.id === ruleId ? updatedRuleDoc : r
          )
        );
        recurrenceRulesRef.current = nextRules;
        setRecurrenceRules(nextRules);

        // Reconcile today & future OPEN instances only; past and done records are preserved
        const todayKey = getTodayKey();
        const futureOpen = entriesRef.current.filter(
          (item) =>
            item.scope === 'daily' &&
            item.recurrenceRuleId === ruleId &&
            item.dateKey >= todayKey &&
            item.status === 'open'
        );

        const idsToDelete: string[] = [];
        const updates: Array<{ id: string; patch: JournalEntryPatch }> = [];

        for (const item of futureOpen) {
          if (
            !cleanedRule.active ||
            !matchesRecurrenceDate(cleanedRule, item.dateKey)
          ) {
            idsToDelete.push(item.id);
          } else if (
            item.content !== trimmed ||
            Boolean(item.priority) !== nextPriority ||
            item.recurrenceFrequency !== cleanedRule.frequency
          ) {
            updates.push({
              id: item.id,
              patch: {
                content: trimmed,
                priority: nextPriority,
                recurrenceFrequency: cleanedRule.frequency,
              },
            });
          }
        }

        if (idsToDelete.length > 0) {
          const deleteSet = new Set(idsToDelete);
          entriesRef.current = entriesRef.current.filter(
            (item) => !deleteSet.has(item.id)
          );
          setEntries(entriesRef.current);
          await Promise.all(
            idsToDelete.map((id) => journalRepository.deleteEntry(id))
          );
        }

        if (updates.length > 0) {
          const patchMap = new Map(updates.map((u) => [u.id, u.patch]));
          entriesRef.current = entriesRef.current.map((item) => {
            const p = patchMap.get(item.id);
            return p ? { ...item, ...p } : item;
          });
          setEntries(entriesRef.current);
          await Promise.all(
            updates.map((u) => journalRepository.updateEntry(u.id, u.patch))
          );
        }

        if (cleanedRule.active) {
          await materializeMissingForRules(
            [updatedRuleDoc],
            todayKey,
            getHorizonEndDateKey(todayKey)
          );
        }

        return true;
      } catch {
        setSyncError('반복 규칙 수정에 실패했습니다.');
        return false;
      }
    },
    [materializeMissingForRules]
  );

  const toggleRecurrenceRuleActive = useCallback(
    async (ruleId: string): Promise<boolean> => {
      const existingRule = recurrenceRulesRef.current.find(
        (r) => r.id === ruleId
      );
      if (!existingRule) return false;

      const nextActive = !existingRule.recurrenceRule.active;
      return updateRecurrenceRule(ruleId, {
        content: existingRule.content,
        priority: Boolean(existingRule.priority),
        rule: {
          ...existingRule.recurrenceRule,
          active: nextActive,
        },
      });
    },
    [updateRecurrenceRule]
  );

  const deleteRecurrenceRule = useCallback(
    async (ruleId: string): Promise<boolean> => {
      const todayKey = getTodayKey();
      const futureOpenIds = entriesRef.current
        .filter(
          (item) =>
            item.scope === 'daily' &&
            item.recurrenceRuleId === ruleId &&
            item.dateKey >= todayKey &&
            item.status === 'open'
        )
        .map((item) => item.id);

      try {
        await journalRepository.deleteEntry(ruleId);
        recurrenceRulesRef.current = recurrenceRulesRef.current.filter(
          (r) => r.id !== ruleId
        );
        setRecurrenceRules(recurrenceRulesRef.current);

        if (futureOpenIds.length > 0) {
          const idSet = new Set(futureOpenIds);
          entriesRef.current = entriesRef.current.filter(
            (item) => !idSet.has(item.id)
          );
          setEntries(entriesRef.current);
          await Promise.all(
            futureOpenIds.map((id) => journalRepository.deleteEntry(id))
          );
        }

        return true;
      } catch {
        setSyncError('반복 규칙 삭제에 실패했습니다.');
        return false;
      }
    },
    []
  );

  const convertCalendarSeriesToRecurringTasks = useCallback(
    async (
      items: ConvertCalendarSeriesItem[],
      options: { deleteFromCalendar: boolean }
    ): Promise<ConvertCalendarSeriesResult> => {
      const result: ConvertCalendarSeriesResult = {
        createdRuleCount: 0,
        deletedCalendarSeriesCount: 0,
        deletedLocalEventCount: 0,
        appsScriptUpdateNeeded: false,
        calendarDeleteErrorCount: 0,
      };

      if (items.length === 0) return result;
      const todayKey = getTodayKey();

      for (const item of items) {
        const created = await createRecurringTask({
          anchorDateKey: item.rule.startDateKey || todayKey,
          content: item.title,
          priority: false,
          rule: item.rule,
        });
        if (created) {
          result.createdRuleCount += 1;
        }

        if (!options.deleteFromCalendar) {
          continue;
        }

        if (result.appsScriptUpdateNeeded) {
          continue;
        }

        let calendarDeleted = false;
        if (googleCalendarService.isConfigured()) {
          try {
            await googleCalendarService.deleteEventSeries(
              item.seriesBaseId,
              item.sampleGoogleEventId
            );
            calendarDeleted = true;
            result.deletedCalendarSeriesCount += 1;
          } catch (err) {
            if (err instanceof CalendarSeriesDeleteUnsupportedError) {
              result.appsScriptUpdateNeeded = true;
            } else {
              console.error('Failed to delete Google Calendar series:', err);
              result.calendarDeleteErrorCount += 1;
            }
          }
        }

        if (calendarDeleted && item.entryIds.length > 0) {
          const now = Date.now();
          for (const rawId of item.googleEventIds) {
            recentlyReplacedGoogleIdsRef.current.set(
              normalizeGoogleEventId(rawId),
              now
            );
          }

          const idSet = new Set(item.entryIds);
          entriesRef.current = entriesRef.current.filter(
            (e) => !idSet.has(e.id)
          );
          setEntries(entriesRef.current);

          const BATCH_SIZE = 12;
          for (let i = 0; i < item.entryIds.length; i += BATCH_SIZE) {
            const chunk = item.entryIds.slice(i, i + BATCH_SIZE);
            await Promise.all(
              chunk.map((id) => journalRepository.deleteEntry(id))
            );
          }
          result.deletedLocalEventCount += item.entryIds.length;
        }
      }

      return result;
    },
    [createRecurringTask]
  );

  return {
    entries,
    recurrenceRules,
    isLoading,
    hasLoadedSnapshot,
    syncError,
    isCalendarSyncing,
    lastCalendarSyncedTime,
    clearSyncError: useCallback(() => setSyncError(null), []),
    createEntry,
    createRecurringTask,
    attachRecurrenceToEntry,
    updateRecurrenceRule,
    toggleRecurrenceRuleActive,
    deleteRecurrenceRule,
    convertCalendarSeriesToRecurringTasks,
    toggleTaskStatus,
    togglePriority,
    setEntryIndent,
    toggleCancelled,
    reorderEntries,
    updateEntryContent,
    migrateEntry,
    migrateMultipleEntries,
    scheduleEntry,
    sendMonthlyToToday,
    deleteEntry,
    purgeDuplicateEntries,
    restoreEntry,
    syncFromGoogleCalendar,
  };
}
