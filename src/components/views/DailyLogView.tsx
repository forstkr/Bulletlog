import {
  ArrowUpRight,
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useListReorder } from '../../hooks/useListReorder';
import type {
  BulletType,
  JournalEntry,
  LogScope,
  NavigationTarget,
  RecurrenceRuleConfig,
  RecurrenceRuleEntry,
} from '../../types/journal';
import {
  formatDailyHeading,
  formatDailyWeekday,
  formatMonthShort,
  getNextDayKey,
  getPrevDayKey,
  getTodayKey,
  isTodayKey,
  toMonthKey,
} from '../../utils/date';
import { sortEntriesByBlock } from '../../utils/entryBlocks';
import { isFutureRecurringTask } from '../../utils/recurrence';
import { DailySidePanel } from '../DailySidePanel';
import { EntryRow } from '../EntryRow';
import { MiniDatePicker } from '../MiniDatePicker';
import { MorningReviewBanner } from '../MorningReviewBanner';
import { RapidInput } from '../RapidInput';
import { RecurrenceConfigModal } from '../RecurrenceConfigModal';

interface DailyLogViewProps {
  dateKey: string;
  entries: JournalEntry[];
  recurrenceRules: RecurrenceRuleEntry[];
  highlightId?: string | null;
  onChangeDate: (nextDateKey: string) => void;
  onCreateEntry: (
    scope: LogScope,
    dateKey: string,
    type: BulletType,
    rawText: string,
    priority?: boolean,
    indent?: 0 | 1
  ) => Promise<void>;
  onCreateRecurringTask: (
    anchorDateKey: string,
    content: string,
    priority: boolean,
    rule: RecurrenceRuleConfig
  ) => Promise<void>;
  onAttachRecurrence: (
    entry: JournalEntry,
    rule: RecurrenceRuleConfig
  ) => Promise<void>;
  onEditRecurrenceRule: (ruleId: string) => void;
  onToggleTask: (entry: JournalEntry) => Promise<void>;
  onTogglePriority: (entry: JournalEntry) => Promise<void>;
  onSetIndent: (entry: JournalEntry, indent: 0 | 1) => Promise<void>;
  onToggleCancelled: (entry: JournalEntry) => Promise<void>;
  onUpdateText: (
    entry: JournalEntry,
    rawText: string,
    nextType?: BulletType
  ) => Promise<void>;
  onMigrate: (
    entry: JournalEntry,
    targetScope: LogScope,
    targetDateKey: string
  ) => Promise<void>;
  onMigrateMultiple: (
    items: JournalEntry[],
    targetScope: LogScope,
    targetDateKey: string
  ) => Promise<void>;
  onSchedule: (entry: JournalEntry, futureMonthKey: string) => Promise<void>;
  onSendToToday: (entry: JournalEntry) => Promise<void>;
  onDelete: (entry: JournalEntry) => Promise<void>;
  onReorder: (orderedEntries: JournalEntry[]) => Promise<void>;
  onNavigate: (target: NavigationTarget) => void;
}

export function DailyLogView({
  dateKey,
  entries,
  recurrenceRules,
  highlightId,
  onChangeDate,
  onCreateEntry,
  onCreateRecurringTask,
  onAttachRecurrence,
  onEditRecurrenceRule,
  onToggleTask,
  onTogglePriority,
  onSetIndent,
  onToggleCancelled,
  onUpdateText,
  onMigrate,
  onMigrateMultiple,
  onSchedule,
  onSendToToday,
  onDelete,
  onReorder,
  onNavigate,
}: DailyLogViewProps) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [configuringEntry, setConfiguringEntry] =
    useState<JournalEntry | null>(null);

  const ruleById = useMemo(() => {
    const map = new Map<string, RecurrenceRuleEntry>();
    recurrenceRules.forEach((rule) => map.set(rule.id, rule));
    return map;
  }, [recurrenceRules]);

  const sortedDay = useMemo(
    () =>
      sortEntriesByBlock(
        entries.filter((e) => e.scope === 'daily' && e.dateKey === dateKey)
      ),
    [entries, dateKey]
  );

  const dayEntries = sortedDay.entries;

  const { getDragProps } = useListReorder(dayEntries, onReorder);

  const datesWithEntries = useMemo(() => {
    const todayKey = getTodayKey();
    const set = new Set<string>();
    entries.forEach((e) => {
      if (e.scope === 'daily' && !isFutureRecurringTask(e, todayKey)) {
        set.add(e.dateKey);
      }
    });
    return set;
  }, [entries]);

  const openTaskCount = useMemo(
    () =>
      dayEntries.filter((e) => e.type === 'task' && e.status === 'open').length,
    [dayEntries]
  );

  const monthKey = toMonthKey(dateKey);
  const isToday = isTodayKey(dateKey);

  return (
    <div className="max-w-2xl lg:max-w-6xl mx-auto px-5 py-8 md:px-10 md:py-10">
      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_320px] xl:grid-cols-[minmax(0,1fr)_340px] lg:gap-10 xl:gap-12 lg:items-start">
        <div className="min-w-0">
      {/* Date Navigation Header */}
      <header className="mb-8">
        <div className="flex items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onChangeDate(getPrevDayKey(dateKey))}
              aria-label="이전 날"
              className="flex items-center justify-center w-10 h-10 md:w-8 md:h-8 rounded-lg border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900 transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onChangeDate(getNextDayKey(dateKey))}
              aria-label="다음 날"
              className="flex items-center justify-center w-10 h-10 md:w-8 md:h-8 rounded-lg border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900 transition-colors"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            {!isToday && (
              <button
                type="button"
                onClick={() => onChangeDate(getTodayKey())}
                className="ml-1 min-h-[40px] md:min-h-[32px] px-3 py-1 rounded-lg border border-zinc-200 bg-white text-xs font-medium text-zinc-700 hover:bg-zinc-50 transition-colors whitespace-nowrap"
              >
                오늘
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => onNavigate({ view: 'monthly', dateKey: monthKey })}
            className="inline-flex items-center gap-1 min-h-[40px] md:min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-medium text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 transition-colors whitespace-nowrap"
          >
            <span>{formatMonthShort(monthKey)} 먼슬리</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Clickable Date Heading + Mini Date Picker */}
        <div className="relative inline-block">
          <button
            type="button"
            onClick={() => setPickerOpen((prev) => !prev)}
            aria-expanded={pickerOpen}
            aria-label="달력에서 날짜 선택"
            className="group flex flex-wrap items-baseline gap-x-2.5 gap-y-1 text-left rounded-lg -mx-2 px-2 py-1 hover:bg-zinc-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
          >
            <h1 className="text-2xl md:text-3xl font-semibold tracking-tight text-zinc-900 tabular-nums">
              {formatDailyHeading(dateKey)}
            </h1>
            <span className="text-base md:text-lg font-normal text-zinc-400">
              {formatDailyWeekday(dateKey)}
            </span>
            {isToday && (
              <span className="text-xs font-medium text-zinc-500">오늘</span>
            )}
            <CalendarIcon className="w-4 h-4 text-zinc-300 group-hover:text-zinc-600 transition-colors self-center ml-0.5 lg:hidden" />
          </button>

          {pickerOpen && (
            <MiniDatePicker
              selectedDateKey={dateKey}
              datesWithEntries={datesWithEntries}
              onSelect={onChangeDate}
              onClose={() => setPickerOpen(false)}
            />
          )}
        </div>

        {dayEntries.length > 0 && (
          <div className="mt-2 flex items-center gap-2.5 text-xs text-zinc-400 tabular-nums">
            <span>전체 {dayEntries.length}건</span>
            <span>미완료 할 일 {openTaskCount}건</span>
          </div>
        )}
      </header>

      {/* Morning Routine Banner — only when viewing today */}
      {isToday && (
        <MorningReviewBanner
          todayDateKey={dateKey}
          entries={entries}
          onMigrateOne={(entry) => onMigrate(entry, 'daily', dateKey)}
          onMigrateAll={(items) => onMigrateMultiple(items, 'daily', dateKey)}
          onDeleteOne={onDelete}
        />
      )}

      {/* Top Rapid Input — stays visible above mobile virtual keyboard */}
      <section className="mb-8" aria-label="빠른 입력">
        <RapidInput
          showHints
          allowRecurrence
          anchorDateKey={dateKey}
          onSubmit={(type, rawText, priority, indent) =>
            onCreateEntry('daily', dateKey, type, rawText, priority, indent)
          }
          onSubmitRecurring={(rawText, priority, rule) =>
            onCreateRecurringTask(dateKey, rawText, priority, rule)
          }
        />
      </section>

      {/* Entries List or Clean Empty State */}
      <section aria-label="데일리 기록 목록">
        {dayEntries.length === 0 ? (
          <div className="py-14 px-4 text-center border-t border-zinc-100">
            <p className="text-sm font-medium text-zinc-600">
              이 날짜에는 아직 기록이 없습니다.
            </p>
            <p className="mt-2 text-xs leading-relaxed text-zinc-400">
              <code className="font-mono text-zinc-500">. </code>할 일,{' '}
              <code className="font-mono text-zinc-500">* </code>중요 할 일,{' '}
              <code className="font-mono text-zinc-500">o 14:30 </code>일정,{' '}
              <code className="font-mono text-zinc-500">- </code>메모 형식으로
              빠르게 적어 보세요.
            </p>
          </div>
        ) : (
          <div className="space-y-0.5" data-reorder-list>
            {sortedDay.items.map(({ entry, isUnderDoneParent }) => (
              <EntryRow
                key={entry.id}
                entry={entry}
                allEntries={entries}
                highlighted={highlightId === entry.id}
                dimmed={isUnderDoneParent}
                recurrenceRule={
                  entry.recurrenceRuleId
                    ? ruleById.get(entry.recurrenceRuleId) ?? null
                    : null
                }
                onConfigureRecurrence={(target) => setConfiguringEntry(target)}
                onEditRecurrenceRule={onEditRecurrenceRule}
                onToggleTask={onToggleTask}
                onTogglePriority={onTogglePriority}
                onSetIndent={onSetIndent}
                onToggleCancelled={onToggleCancelled}
                onUpdateText={onUpdateText}
                onMigrate={onMigrate}
                onSchedule={onSchedule}
                onDelete={onDelete}
                onNavigate={onNavigate}
                dragProps={getDragProps(entry)}
              />
            ))}
          </div>
        )}
      </section>
        </div>

        {/* Right Side Panel (Desktop lg+): Inline Mini Calendar + Monthly Tasks */}
        <DailySidePanel
          selectedDateKey={dateKey}
          entries={entries}
          datesWithEntries={datesWithEntries}
          onSelectDate={onChangeDate}
          onToggleTask={onToggleTask}
          onSendToToday={onSendToToday}
          onNavigate={onNavigate}
        />
      </div>

      {/* Attach recurrence to an existing daily task via ⋯ menu */}
      <RecurrenceConfigModal
        isOpen={Boolean(configuringEntry)}
        title="반복 설정"
        subtitle={configuringEntry?.content}
        anchorDateKey={configuringEntry?.dateKey ?? dateKey}
        confirmLabel="반복 시작"
        onConfirm={async ({ rule }) => {
          if (!configuringEntry) return;
          await onAttachRecurrence(configuringEntry, rule);
        }}
        onClose={() => setConfiguringEntry(null)}
      />
    </div>
  );
}
