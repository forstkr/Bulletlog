import { RotateCcw, X } from 'lucide-react';
import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { CalendarSyncBar } from './components/CalendarSyncBar';
import {
  DailyLogSkeleton,
  ViewLoadingSkeleton,
} from './components/DailyLogSkeleton';
import {
  DailySidePanel,
  DailySidePanelSkeleton,
} from './components/DailySidePanel';
import { MobileTabBar } from './components/MobileTabBar';
import { ModalDialog } from './components/ModalDialog';
import { OfflineIndicator } from './components/OfflineIndicator';
import { Sidebar } from './components/Sidebar';
import { DailyLogView } from './components/views/DailyLogView';
import { useAuth } from './hooks/useAuth';
import {
  type ConvertCalendarSeriesItem,
  useJournal,
} from './hooks/useJournal';
import { googleCalendarService } from './services/googleCalendar';
import type {
  ActiveView,
  BulletType,
  JournalEntry,
  LogScope,
  NavigationTarget,
  RecurrenceRuleConfig,
} from './types/journal';
import {
  formatDailyCompact,
  formatMonthHeading,
  getCurrentMonthKey,
  getTodayKey,
  toMonthKey,
} from './utils/date';
import {
  getLinkedDeleteBatch,
  isLinkedDailyDuplicateOfOpenMonthly,
} from './utils/entryLinks';
import {
  formatRecurrenceSummary,
  isFutureRecurringTask,
} from './utils/recurrence';

const GuideModal = lazy(() =>
  import('./components/GuideModal').then((m) => ({ default: m.GuideModal }))
);
const LoginScreen = lazy(() =>
  import('./components/LoginScreen').then((m) => ({ default: m.LoginScreen }))
);
const RecurrenceManagerModal = lazy(() =>
  import('./components/RecurrenceManagerModal').then((m) => ({
    default: m.RecurrenceManagerModal,
  }))
);
const SearchPanel = lazy(() =>
  import('./components/SearchPanel').then((m) => ({ default: m.SearchPanel }))
);
const FutureLogView = lazy(() =>
  import('./components/views/FutureLogView').then((m) => ({
    default: m.FutureLogView,
  }))
);
const IndexView = lazy(() =>
  import('./components/views/IndexView').then((m) => ({
    default: m.IndexView,
  }))
);
const MonthlyLogView = lazy(() =>
  import('./components/views/MonthlyLogView').then((m) => ({
    default: m.MonthlyLogView,
  }))
);

interface ToastState {
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

interface PendingDeleteBatch {
  primary: JournalEntry;
  entries: JournalEntry[];
}

export default function App() {
  const {
    status: authStatus,
    user,
    cachedEmail,
    hasCachedSession,
    error: authError,
    isSigningIn,
    signInWithGoogle,
    signOutUser,
  } = useAuth();

  const isAuthenticated = authStatus === 'authenticated';
  const showAppShell =
    isAuthenticated || (authStatus === 'loading' && hasCachedSession);
  const displayEmail = user?.email ?? cachedEmail;
  const isCalendarConfigured = googleCalendarService.isConfigured();

  const {
    entries,
    recurrenceRules,
    isLoading: isEntriesLoading,
    hasLoadedSnapshot,
    syncError,
    isCalendarSyncing,
    lastCalendarSyncedTime,
    clearSyncError,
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
    syncFromGoogleCalendar,
  } = useJournal(isAuthenticated, displayEmail);

  const [activeView, setActiveView] = useState<ActiveView>('daily');
  const [selectedDateKey, setSelectedDateKey] = useState<string>(() =>
    getTodayKey()
  );
  const [selectedMonthKey, setSelectedMonthKey] = useState<string>(() =>
    getCurrentMonthKey()
  );
  const [futureFocusMonthKey, setFutureFocusMonthKey] = useState<
    string | undefined
  >(undefined);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [searchModalOpen, setSearchModalOpen] = useState(false);
  const [guideModalOpen, setGuideModalOpen] = useState(false);
  const [recurrenceManagerOpen, setRecurrenceManagerOpen] = useState(false);
  const [recurrenceEditRuleId, setRecurrenceEditRuleId] = useState<
    string | null
  >(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [isDeduplicating, setIsDeduplicating] = useState(false);
  const [dedupeConfirmOpen, setDedupeConfirmOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<PendingDeleteBatch | null>(
    null
  );
  const [committingDeleteIds, setCommittingDeleteIds] = useState<Set<string>>(
    () => new Set()
  );

  const toastTimerRef = useRef<number | null>(null);
  const pendingDeleteRef = useRef<PendingDeleteBatch | null>(null);
  const pendingDeleteTimerRef = useRef<number | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const hasAutoSyncedRef = useRef(false);

  const showToast = useCallback((next: ToastState) => {
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast(next);
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
    }, 3600);
  }, []);

  // Update document <title> dynamically on SPA view/date transitions
  useEffect(() => {
    if (!showAppShell) {
      document.title = '로그인 | Bulletlog';
      return;
    }
    const viewTitle =
      activeView === 'daily'
        ? `데일리 로그 (${formatDailyCompact(selectedDateKey)})`
        : activeView === 'monthly'
          ? `먼슬리 로그 (${formatMonthHeading(selectedMonthKey)})`
          : activeView === 'future'
            ? '퓨처 로그'
            : activeView === 'index'
              ? '인덱스'
              : '검색';
    document.title = `${viewTitle} | Bulletlog`;
  }, [showAppShell, activeView, selectedDateKey, selectedMonthKey]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      if (pendingDeleteTimerRef.current) {
        window.clearTimeout(pendingDeleteTimerRef.current);
      }
      if (highlightTimerRef.current) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  // Auto-run bidirectional Google Calendar sync ONLY after real Firebase Auth
  // and real Firestore snapshot are ready (never on localStorage preview alone).
  useEffect(() => {
    if (!isAuthenticated || !isCalendarConfigured) {
      hasAutoSyncedRef.current = false;
      return;
    }
    if (!hasLoadedSnapshot || hasAutoSyncedRef.current) {
      return;
    }
    hasAutoSyncedRef.current = true;
    void syncFromGoogleCalendar();
  }, [
    isAuthenticated,
    isCalendarConfigured,
    hasLoadedSnapshot,
    syncFromGoogleCalendar,
  ]);

  // Global Ctrl+K / Cmd+K shortcut for search (active only when authenticated)
  useEffect(() => {
    if (!showAppShell) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (window.innerWidth >= 768) {
          setSearchModalOpen((prev) => !prev);
        } else {
          setActiveView('search');
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showAppShell]);

  const handleManualCalendarSync = useCallback(async () => {
    const result = await syncFromGoogleCalendar();
    if (result.status === 'ok') {
      const changes: string[] = [];
      if (result.pushedCount > 0) changes.push(`캘린더 등록 ${result.pushedCount}건`);
      if (result.createdCount > 0) changes.push(`새 일정 ${result.createdCount}건`);
      if (result.updatedCount > 0) changes.push(`업데이트 ${result.updatedCount}건`);
      if (result.deletedCount > 0) changes.push(`삭제 ${result.deletedCount}건`);
      showToast({
        message:
          changes.length > 0
            ? `캘린더 동기화 완료 (${changes.join(', ')})`
            : '구글 캘린더와 최신 상태입니다.',
      });
    }
  }, [syncFromGoogleCalendar, showToast]);

  const handleNavigate = useCallback((target: NavigationTarget) => {
    setActiveView(target.view);

    if (target.view === 'daily' && target.dateKey) {
      setSelectedDateKey(target.dateKey);
      setSelectedMonthKey(toMonthKey(target.dateKey));
    } else if (target.view === 'monthly' && target.dateKey) {
      setSelectedMonthKey(toMonthKey(target.dateKey));
    } else if (target.view === 'future') {
      setFutureFocusMonthKey(
        target.dateKey ? toMonthKey(target.dateKey) : undefined
      );
    }

    if (target.highlightId) {
      setHighlightId(target.highlightId);
      if (highlightTimerRef.current) {
        window.clearTimeout(highlightTimerRef.current);
      }
      highlightTimerRef.current = window.setTimeout(() => {
        setHighlightId(null);
      }, 2200);
    } else {
      setHighlightId(null);
    }
  }, []);

  const handleCreateEntry = useCallback(
    async (
      scope: LogScope,
      dateKey: string,
      type: BulletType,
      rawText: string,
      priority?: boolean,
      indent?: 0 | 1
    ) => {
      await createEntry({ scope, dateKey, type, rawText, priority, indent });
    },
    [createEntry]
  );

  const handleMigrate = useCallback(
    async (
      entry: JournalEntry,
      targetScope: LogScope,
      targetDateKey: string
    ) => {
      const migrated = await migrateEntry(entry, targetScope, targetDateKey);
      if (!migrated) return;
      const label =
        targetScope === 'daily'
          ? `${targetDateKey} 데일리로 미뤘습니다.`
          : `${targetDateKey} 먼슬리로 옮겼습니다.`;
      showToast({ message: label });
    },
    [migrateEntry, showToast]
  );

  const handleMigrateMultiple = useCallback(
    async (
      items: JournalEntry[],
      targetScope: LogScope,
      targetDateKey: string
    ) => {
      const count = await migrateMultipleEntries(items, targetScope, targetDateKey);
      if (count > 0) {
        showToast({
          message: `미완료 할 일 ${count}개를 오늘로 가져왔습니다.`,
        });
      }
    },
    [migrateMultipleEntries, showToast]
  );

  const handleSchedule = useCallback(
    async (entry: JournalEntry, futureMonthKey: string) => {
      const scheduled = await scheduleEntry(entry, futureMonthKey);
      if (!scheduled) return;
      showToast({
        message: `${futureMonthKey} 퓨처 로그로 스케줄했습니다.`,
      });
    },
    [scheduleEntry, showToast]
  );

  const handleSendToToday = useCallback(
    async (entry: JournalEntry) => {
      const result = await sendMonthlyToToday(entry);
      if (!result) return;

      if (result.status === 'already_today') {
        handleNavigate({
          view: 'daily',
          dateKey: result.entry.dateKey,
          highlightId: result.entry.id,
        });
        return;
      }

      showToast({
        message: '오늘 데일리로 보냈습니다.',
        actionLabel: '이동',
        onAction: () => {
          if (toastTimerRef.current) {
            window.clearTimeout(toastTimerRef.current);
            toastTimerRef.current = null;
          }
          setToast(null);
          handleNavigate({
            view: 'daily',
            dateKey: result.entry.dateKey,
            highlightId: result.entry.id,
          });
        },
      });
    },
    [sendMonthlyToToday, handleNavigate, showToast]
  );

  const commitDeleteBatch = useCallback(
    async (batchEntries: JournalEntry[]) => {
      if (batchEntries.length === 0) return;
      const ids = batchEntries.map((item) => item.id);
      const idSet = new Set(ids);

      setCommittingDeleteIds((prev) => {
        const next = new Set(prev);
        for (const id of ids) next.add(id);
        return next;
      });
      try {
        await Promise.all(ids.map((id) => deleteEntry(id)));
      } finally {
        setCommittingDeleteIds((prev) => {
          const next = new Set(prev);
          let changed = false;
          for (const id of idSet) {
            if (next.delete(id)) changed = true;
          }
          return changed ? next : prev;
        });
      }
    },
    [deleteEntry]
  );

  const handleDelete = useCallback(
    async (entry: JournalEntry) => {
      // Consecutive delete safety: immediately finalize previous pending deletion
      if (pendingDeleteTimerRef.current !== null) {
        window.clearTimeout(pendingDeleteTimerRef.current);
        pendingDeleteTimerRef.current = null;
      }
      const previousBatch = pendingDeleteRef.current;
      if (
        previousBatch &&
        !previousBatch.entries.some((item) => item.id === entry.id)
      ) {
        pendingDeleteRef.current = null;
        void commitDeleteBatch(previousBatch.entries);
      }

      const activeEntries = entries.filter(
        (item) => !committingDeleteIds.has(item.id)
      );
      const batchEntries = getLinkedDeleteBatch(activeEntries, entry);
      const nextBatch: PendingDeleteBatch = {
        primary: entry,
        entries: batchEntries,
      };

      // Hide entries locally without calling Firestore or Google Calendar API yet
      pendingDeleteRef.current = nextBatch;
      setPendingDelete(nextBatch);

      // Commit real Firestore + Google Calendar deletion after 5 seconds
      pendingDeleteTimerRef.current = window.setTimeout(() => {
        pendingDeleteTimerRef.current = null;
        const target = pendingDeleteRef.current;
        pendingDeleteRef.current = null;
        setPendingDelete(null);
        if (target) {
          void commitDeleteBatch(target.entries);
        }
      }, 5000);
    },
    [entries, committingDeleteIds, commitDeleteBatch]
  );

  const handleUndoDelete = useCallback(() => {
    if (pendingDeleteTimerRef.current !== null) {
      window.clearTimeout(pendingDeleteTimerRef.current);
      pendingDeleteTimerRef.current = null;
    }
    pendingDeleteRef.current = null;
    setPendingDelete(null);
  }, []);

  const handleSignOut = useCallback(async () => {
    if (pendingDeleteTimerRef.current !== null) {
      window.clearTimeout(pendingDeleteTimerRef.current);
      pendingDeleteTimerRef.current = null;
    }
    if (pendingDeleteRef.current) {
      const target = pendingDeleteRef.current;
      pendingDeleteRef.current = null;
      setPendingDelete(null);
      await commitDeleteBatch(target.entries);
    }
    await signOutUser();
  }, [commitDeleteBatch, signOutUser]);

  const visibleEntries = useMemo(() => {
    const pendingCount = pendingDelete?.entries.length ?? 0;
    if (pendingCount === 0 && committingDeleteIds.size === 0) {
      return entries;
    }
    const pendingIds = new Set(pendingDelete?.entries.map((item) => item.id));
    return entries.filter(
      (item) => !pendingIds.has(item.id) && !committingDeleteIds.has(item.id)
    );
  }, [entries, pendingDelete, committingDeleteIds]);

  const duplicateEvents = useMemo(() => {
    const eventEntries = visibleEntries.filter((e) => e.type === 'event');
    if (eventEntries.length < 2) return [];

    const parent = eventEntries.map((_, idx) => idx);
    const find = (x: number): number => {
      while (parent[x] !== x) {
        parent[x] = parent[parent[x]];
        x = parent[x];
      }
      return x;
    };
    const union = (a: number, b: number) => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent[rb] = ra;
    };

    const byNormId = new Map<string, number>();
    const bySignature = new Map<string, number>();

    eventEntries.forEach((entry, idx) => {
      const rawId = entry.googleEventId?.trim();
      if (rawId) {
        const normId = rawId.replace(/@google\.com$/i, '');
        const prevIdx = byNormId.get(normId);
        if (prevIdx !== undefined) {
          union(idx, prevIdx);
        } else {
          byNormId.set(normId, idx);
        }
      }

      const signature = `${entry.dateKey}|${entry.eventTime || ''}|${entry.content.trim()}`;
      const prevSigIdx = bySignature.get(signature);
      if (prevSigIdx !== undefined) {
        union(idx, prevSigIdx);
      } else {
        bySignature.set(signature, idx);
      }
    });

    const groups = new Map<number, JournalEntry[]>();
    eventEntries.forEach((entry, idx) => {
      const root = find(idx);
      const list = groups.get(root) ?? [];
      list.push(entry);
      groups.set(root, list);
    });

    const toDelete: JournalEntry[] = [];
    groups.forEach((group) => {
      if (group.length < 2) return;

      // Keep 1 entry: prefer entries with googleEventId, then newest updatedAt / createdAt
      const sorted = group.toSorted((a, b) => {
        const aHasId = Boolean(a.googleEventId && a.googleEventId.trim());
        const bHasId = Boolean(b.googleEventId && b.googleEventId.trim());
        if (aHasId !== bHasId) return aHasId ? -1 : 1;
        if (b.updatedAt !== a.updatedAt) return b.updatedAt - a.updatedAt;
        return b.createdAt - a.createdAt;
      });

      toDelete.push(...sorted.slice(1));
    });

    return toDelete;
  }, [visibleEntries]);

  const handleDeduplicateEvents = useCallback(() => {
    if (isDeduplicating || duplicateEvents.length === 0) return;
    setDedupeConfirmOpen(true);
  }, [isDeduplicating, duplicateEvents.length]);

  const handleConfirmDeduplicateEvents = useCallback(async () => {
    if (isDeduplicating || duplicateEvents.length === 0) return;

    setIsDeduplicating(true);
    try {
      const deletedCount = await purgeDuplicateEntries(
        duplicateEvents.map((e) => e.id)
      );
      setDedupeConfirmOpen(false);
      if (deletedCount > 0) {
        showToast({ message: `중복 일정 ${deletedCount}개를 정리했습니다.` });
      }
    } finally {
      setIsDeduplicating(false);
    }
  }, [isDeduplicating, duplicateEvents, purgeDuplicateEntries, showToast]);

  const activeRecurrenceCount = useMemo(
    () => recurrenceRules.filter((r) => r.recurrenceRule.active).length,
    [recurrenceRules]
  );

  const handleCreateRecurringTask = useCallback(
    async (
      anchorDateKey: string,
      content: string,
      priority: boolean,
      rule: RecurrenceRuleConfig
    ) => {
      const created = await createRecurringTask({
        anchorDateKey,
        content,
        priority,
        rule,
      });
      if (created) {
        showToast({
          message: `반복 루틴이 추가되었습니다. (${formatRecurrenceSummary(created.recurrenceRule)})`,
        });
      }
    },
    [createRecurringTask, showToast]
  );

  const handleAttachRecurrence = useCallback(
    async (entry: JournalEntry, rule: RecurrenceRuleConfig) => {
      const created = await attachRecurrenceToEntry(entry, rule);
      if (created) {
        showToast({
          message: `반복 설정이 적용되었습니다. (${formatRecurrenceSummary(created.recurrenceRule)})`,
        });
      }
    },
    [attachRecurrenceToEntry, showToast]
  );

  const handleUpdateRecurrenceRule = useCallback(
    async (
      ruleId: string,
      params: {
        content: string;
        priority: boolean;
        rule: RecurrenceRuleConfig;
      }
    ) => {
      const ok = await updateRecurrenceRule(ruleId, params);
      if (ok) {
        showToast({ message: '반복 규칙이 저장되었습니다.' });
      }
    },
    [updateRecurrenceRule, showToast]
  );

  const handleToggleRecurrenceActive = useCallback(
    async (ruleId: string) => {
      const target = recurrenceRules.find((r) => r.id === ruleId);
      const ok = await toggleRecurrenceRuleActive(ruleId);
      if (ok && target) {
        showToast({
          message: target.recurrenceRule.active
            ? '반복 루틴을 일시정지했습니다.'
            : '반복 루틴을 다시 시작했습니다.',
        });
      }
    },
    [recurrenceRules, toggleRecurrenceRuleActive, showToast]
  );

  const handleDeleteRecurrenceRule = useCallback(
    async (ruleId: string) => {
      const ok = await deleteRecurrenceRule(ruleId);
      if (ok) {
        showToast({ message: '반복 루틴을 삭제했습니다.' });
      }
    },
    [deleteRecurrenceRule, showToast]
  );

  const handleConvertCalendarSeries = useCallback(
    async (
      items: ConvertCalendarSeriesItem[],
      options: { deleteFromCalendar: boolean }
    ) => {
      const res = await convertCalendarSeriesToRecurringTasks(items, options);
      if (
        res.createdRuleCount > 0 &&
        !res.appsScriptUpdateNeeded &&
        res.calendarDeleteErrorCount === 0
      ) {
        showToast({
          message:
            options.deleteFromCalendar && res.deletedCalendarSeriesCount > 0
              ? `반복 할 일 ${res.createdRuleCount}개 생성 및 캘린더 일정 삭제 완료`
              : `반복 할 일 ${res.createdRuleCount}개를 가져왔습니다.`,
        });
      }
      return res;
    },
    [convertCalendarSeriesToRecurringTasks, showToast]
  );

  const openRecurrenceManager = useCallback((editRuleId?: string) => {
    setRecurrenceEditRuleId(editRuleId ?? null);
    setRecurrenceManagerOpen(true);
  }, []);

  const openTaskCount = useMemo(() => {
    const todayKey = getTodayKey();
    const openMonthlyIds = new Set(
      visibleEntries
        .filter(
          (e) =>
            e.scope === 'monthly' && e.type === 'task' && e.status === 'open'
        )
        .map((e) => e.id)
    );
    return visibleEntries.filter(
      (e) =>
        e.type === 'task' &&
        e.status === 'open' &&
        !isFutureRecurringTask(e, todayKey) &&
        !isLinkedDailyDuplicateOfOpenMonthly(e, openMonthlyIds)
    ).length;
  }, [visibleEntries]);

  const dailyDatesWithEntries = useMemo(() => {
    const todayKey = getTodayKey();
    const set = new Set<string>();
    visibleEntries.forEach((e) => {
      if (e.scope === 'daily' && !isFutureRecurringTask(e, todayKey)) {
        set.add(e.dateKey);
      }
    });
    return set;
  }, [visibleEntries]);

  if (authStatus === 'loading' && !hasCachedSession) {
    return (
      <div className="min-h-[100dvh] bg-white text-zinc-900 flex items-center justify-center px-6">
        <div className="text-center">
          <div
            aria-hidden="true"
            className="w-8 h-8 rounded-lg bg-zinc-900 flex items-center justify-center mx-auto mb-3"
          >
            <span className="w-2 h-2 rounded-full bg-white" />
          </div>
          <p className="text-xs text-zinc-400">계정 확인 중...</p>
        </div>
      </div>
    );
  }

  if (!showAppShell) {
    return (
      <>
        <OfflineIndicator />
        <Suspense
          fallback={
            <div className="min-h-[100dvh] bg-white flex items-center justify-center">
              <div className="w-8 h-8 rounded-lg bg-zinc-900 flex items-center justify-center">
                <span className="w-2 h-2 rounded-full bg-white" />
              </div>
            </div>
          }
        >
          <LoginScreen
            status={authStatus}
            error={authError}
            isSigningIn={isSigningIn}
            onSignIn={signInWithGoogle}
          />
        </Suspense>
      </>
    );
  }

  return (
    <div className="min-h-[100dvh] bg-white md:bg-zinc-50/70 text-zinc-900">
      <div className="w-full max-w-[1360px] mx-auto min-h-[100dvh] bg-white md:border-x md:border-zinc-200/80 flex flex-col md:flex-row">
      <a
        href="#main-content"
        className="visually-hidden fixed top-3 left-3 z-50 rounded-lg bg-zinc-900 px-3.5 py-2 text-xs font-medium text-white shadow-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900"
      >
        본문으로 바로가기
      </a>
      <OfflineIndicator />

      {/* Desktop Fixed Sidebar (>=768px) */}
      <Sidebar
        activeView={activeView}
        onSelectView={(view) => {
          setFutureFocusMonthKey(undefined);
          setActiveView(view);
        }}
        onOpenSearch={() => setSearchModalOpen(true)}
        onOpenRecurrenceManager={() => openRecurrenceManager()}
        onOpenGuide={() => setGuideModalOpen(true)}
        openTaskCount={openTaskCount}
        activeRecurrenceCount={activeRecurrenceCount}
        userEmail={displayEmail}
        onSignOut={handleSignOut}
      />

      {/* Main Center Content Area */}
      <main
        id="main-content"
        tabIndex={-1}
        className="flex-1 min-w-0 pb-24 md:pb-12 focus:outline-none"
      >
        {/* Compact Calendar Sync Header Bar */}
        <CalendarSyncBar
          isCalendarConfigured={isCalendarConfigured}
          isSyncing={isCalendarSyncing}
          lastSyncedTime={lastCalendarSyncedTime}
          duplicateCount={duplicateEvents.length}
          isDeduplicating={isDeduplicating}
          activeRecurrenceCount={activeRecurrenceCount}
          onSync={handleManualCalendarSync}
          onDeduplicate={handleDeduplicateEvents}
          onOpenRecurrenceManager={() => openRecurrenceManager()}
          onOpenGuide={() => setGuideModalOpen(true)}
        />

        {syncError && (
          <div
            role="alert"
            className="w-full px-5 pt-4 md:px-10 xl:px-12"
          >
            <div className="flex items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50/70 px-3.5 py-2.5 text-xs text-red-700">
              <span>{syncError}</span>
              <button
                type="button"
                onClick={clearSyncError}
                aria-label="오류 메시지 닫기"
                className="flex items-center justify-center w-6 h-6 rounded hover:bg-red-100 shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {isEntriesLoading ? (
          <DailyLogSkeleton dateKey={selectedDateKey} />
        ) : (
          <Suspense fallback={<ViewLoadingSkeleton />}>
            {activeView === 'index' && (
              <IndexView
                entries={visibleEntries}
                onNavigate={handleNavigate}
                userEmail={displayEmail}
                onSignOut={handleSignOut}
              />
            )}

            {activeView === 'future' && (
              <FutureLogView
                entries={visibleEntries}
                focusMonthKey={futureFocusMonthKey}
                highlightId={highlightId}
                onCreateEntry={handleCreateEntry}
                onToggleTask={toggleTaskStatus}
                onTogglePriority={togglePriority}
                onSetIndent={setEntryIndent}
                onToggleCancelled={toggleCancelled}
                onUpdateText={updateEntryContent}
                onMigrate={handleMigrate}
                onSchedule={handleSchedule}
                onDelete={handleDelete}
                onNavigate={handleNavigate}
              />
            )}

            {activeView === 'monthly' && (
              <MonthlyLogView
                monthKey={selectedMonthKey}
                entries={visibleEntries}
                highlightId={highlightId}
                onChangeMonth={(nextMonth) => setSelectedMonthKey(nextMonth)}
                onCreateEntry={handleCreateEntry}
                onToggleTask={toggleTaskStatus}
                onTogglePriority={togglePriority}
                onSetIndent={setEntryIndent}
                onToggleCancelled={toggleCancelled}
                onUpdateText={updateEntryContent}
                onMigrate={handleMigrate}
                onSchedule={handleSchedule}
                onSendToToday={handleSendToToday}
                onDelete={handleDelete}
                onReorder={reorderEntries}
                onNavigate={handleNavigate}
              />
            )}

            {activeView === 'daily' && (
              <DailyLogView
                dateKey={selectedDateKey}
                entries={visibleEntries}
                recurrenceRules={recurrenceRules}
                highlightId={highlightId}
                onChangeDate={(nextDate) => {
                  setSelectedDateKey(nextDate);
                  setSelectedMonthKey(toMonthKey(nextDate));
                }}
                onCreateEntry={handleCreateEntry}
                onCreateRecurringTask={handleCreateRecurringTask}
                onAttachRecurrence={handleAttachRecurrence}
                onEditRecurrenceRule={(ruleId) => openRecurrenceManager(ruleId)}
                onToggleTask={toggleTaskStatus}
                onTogglePriority={togglePriority}
                onSetIndent={setEntryIndent}
                onToggleCancelled={toggleCancelled}
                onUpdateText={updateEntryContent}
                onMigrate={handleMigrate}
                onMigrateMultiple={handleMigrateMultiple}
                onSchedule={handleSchedule}
                onDelete={handleDelete}
                onReorder={reorderEntries}
                onNavigate={handleNavigate}
              />
            )}

            {activeView === 'search' && (
              <SearchPanel
                entries={visibleEntries}
                mode="page"
                onSelectResult={handleNavigate}
              />
            )}
          </Suspense>
        )}
      </main>

      {/* Desktop Docked Right Pane (>=1024px) on Daily Log: Inline Mini Calendar + Monthly Tasks */}
      {activeView === 'daily' &&
        (isEntriesLoading ? (
          <DailySidePanelSkeleton />
        ) : (
          <DailySidePanel
            selectedDateKey={selectedDateKey}
            entries={visibleEntries}
            datesWithEntries={dailyDatesWithEntries}
            onSelectDate={(nextDate) => {
              setSelectedDateKey(nextDate);
              setSelectedMonthKey(toMonthKey(nextDate));
            }}
            onToggleTask={toggleTaskStatus}
            onSendToToday={handleSendToToday}
            onNavigate={handleNavigate}
          />
        ))}

      {/* Mobile Fixed Bottom Tab Bar (<768px) */}
      <MobileTabBar
        activeView={activeView}
        onSelectView={(view) => {
          setFutureFocusMonthKey(undefined);
          setActiveView(view);
        }}
      />

      {/* Desktop Ctrl+K Search Modal */}
      {searchModalOpen && (
        <Suspense fallback={null}>
          <SearchPanel
            entries={visibleEntries}
            mode="modal"
            onSelectResult={handleNavigate}
            onClose={() => setSearchModalOpen(false)}
          />
        </Suspense>
      )}

      {/* Recurring Routines Manager Modal */}
      {recurrenceManagerOpen && (
        <Suspense fallback={null}>
          <RecurrenceManagerModal
            isOpen={recurrenceManagerOpen}
            entries={visibleEntries}
            rules={recurrenceRules}
            isCalendarConfigured={isCalendarConfigured}
            isCalendarSyncing={isCalendarSyncing}
            initialEditRuleId={recurrenceEditRuleId}
            onRefreshCalendar={handleManualCalendarSync}
            onConvertCalendarSeries={handleConvertCalendarSeries}
            onCreateRule={async ({ anchorDateKey, content, priority, rule }) => {
              await handleCreateRecurringTask(
                anchorDateKey,
                content,
                priority,
                rule
              );
            }}
            onUpdateRule={handleUpdateRecurrenceRule}
            onToggleActive={handleToggleRecurrenceActive}
            onDeleteRule={handleDeleteRecurrenceRule}
            onClose={() => {
              setRecurrenceManagerOpen(false);
              setRecurrenceEditRuleId(null);
            }}
          />
        </Suspense>
      )}

      {/* Original Bullet Journal Guide Modal */}
      {guideModalOpen && (
        <Suspense fallback={null}>
          <GuideModal
            isOpen={guideModalOpen}
            onClose={() => setGuideModalOpen(false)}
          />
        </Suspense>
      )}

      {/* Duplicate Events Cleanup Confirmation Dialog */}
      <ModalDialog
        isOpen={dedupeConfirmOpen}
        onClose={() => setDedupeConfirmOpen(false)}
        dismissible={!isDeduplicating}
        placement="center"
        ariaLabelledBy="dedupe-confirm-title"
        className="max-w-sm rounded-2xl border border-zinc-200 bg-white shadow-2xl shadow-zinc-900/10"
      >
        <div className="px-5 pt-5 pb-4">
          <h2
            id="dedupe-confirm-title"
            className="text-sm font-semibold text-zinc-900"
          >
            중복 일정 정리
          </h2>
          <p className="mt-2 text-xs leading-relaxed text-zinc-600">
            불렛로그에 중복 저장된 일정 {duplicateEvents.length}개를 정리할까요?
            구글 캘린더 원본 일정은 삭제되지 않습니다.
          </p>
        </div>
        <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-zinc-100 bg-zinc-50/60">
          <button
            type="button"
            autoFocus
            disabled={isDeduplicating}
            onClick={() => setDedupeConfirmOpen(false)}
            className="min-h-[36px] px-3.5 py-1.5 rounded-lg border border-zinc-200 bg-white text-xs font-medium text-zinc-600 hover:bg-zinc-100 disabled:opacity-50 transition-colors"
          >
            취소
          </button>
          <button
            type="button"
            disabled={isDeduplicating || duplicateEvents.length === 0}
            onClick={() => void handleConfirmDeduplicateEvents()}
            className="min-h-[36px] px-4 py-1.5 rounded-lg bg-zinc-900 text-xs font-medium text-white hover:bg-zinc-800 disabled:opacity-50 transition-colors"
          >
            {isDeduplicating ? '정리 중...' : '정리하기'}
          </button>
        </div>
      </ModalDialog>

      {/* Bottom-Center Toast Stack (Deferred Delete Undo + Action Feedback) */}
      {(pendingDelete || toast) && (
        <div className="fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-50 flex flex-col items-center gap-2 pointer-events-none px-4 max-w-[calc(100vw-2rem)]">
          {toast && (
            <div
              role="status"
              aria-live="polite"
              className="pointer-events-auto flex items-center gap-3 rounded-lg bg-zinc-900 text-white px-4 py-2.5 text-xs shadow-lg shadow-zinc-900/15"
            >
              <span className="whitespace-nowrap">{toast.message}</span>
              {toast.actionLabel && toast.onAction && (
                <button
                  type="button"
                  onClick={toast.onAction}
                  className="inline-flex items-center gap-1 rounded px-2 py-1 -mr-1 font-medium text-white bg-white/15 hover:bg-white/25 transition-colors whitespace-nowrap"
                >
                  <span>{toast.actionLabel}</span>
                </button>
              )}
            </div>
          )}

          {pendingDelete && (
            <div
              role="status"
              aria-live="polite"
              className="pointer-events-auto flex items-center gap-3 rounded-lg bg-zinc-900 text-white px-4 py-2.5 text-xs shadow-lg shadow-zinc-900/15"
            >
              <span className="whitespace-nowrap">
                {pendingDelete.entries.length > 1
                  ? '연결 항목과 함께 삭제되었습니다.'
                  : '항목이 삭제되었습니다.'}
              </span>
              <button
                type="button"
                onClick={handleUndoDelete}
                className="inline-flex items-center gap-1 rounded px-2 py-1 -mr-1 font-medium text-white bg-white/15 hover:bg-white/25 transition-colors whitespace-nowrap"
              >
                <RotateCcw className="w-3 h-3" />
                <span>실행 취소</span>
              </button>
            </div>
          )}
        </div>
      )}
      </div>
    </div>
  );
}
