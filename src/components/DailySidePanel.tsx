import {
  ArrowRight,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { JournalEntry, NavigationTarget } from '../types/journal';
import {
  formatMonthHeading,
  formatMonthShort,
  getCalendarGrid,
  getNextMonthKey,
  getPrevMonthKey,
  getTodayKey,
  toMonthKey,
} from '../utils/date';
import { sortEntriesByBlock } from '../utils/entryBlocks';
import { findLinkedDailyForMonthly } from '../utils/entryLinks';
import { BulletGlyph } from './BulletGlyph';

interface DailySidePanelProps {
  selectedDateKey: string;
  entries: JournalEntry[];
  datesWithEntries: Set<string>;
  onSelectDate: (dateKey: string) => void;
  onToggleTask: (entry: JournalEntry) => Promise<void>;
  onSendToToday: (entry: JournalEntry) => Promise<void>;
  onNavigate: (target: NavigationTarget) => void;
}

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

export function DailySidePanel({
  selectedDateKey,
  entries,
  datesWithEntries,
  onSelectDate,
  onToggleTask,
  onSendToToday,
  onNavigate,
}: DailySidePanelProps) {
  const activeMonthKey = toMonthKey(selectedDateKey);
  const [viewMonthKey, setViewMonthKey] = useState(activeMonthKey);

  useEffect(() => {
    setViewMonthKey(activeMonthKey);
  }, [activeMonthKey]);

  const cells = useMemo(() => getCalendarGrid(viewMonthKey), [viewMonthKey]);
  const todayKey = getTodayKey();
  const isTodaySelected = selectedDateKey === todayKey;
  const isViewingTodayMonth = viewMonthKey === toMonthKey(todayKey);

  const monthlySummary = useMemo(() => {
    const monthTasks = entries.filter(
      (e) =>
        e.scope === 'monthly' &&
        e.dateKey === activeMonthKey &&
        e.type === 'task'
    );
    const sorted = sortEntriesByBlock(monthTasks).entries;
    const openTasks = sorted.filter((e) => e.status === 'open');
    const doneCount = sorted.filter((e) => e.status === 'done').length;
    return { openTasks, doneCount, totalCount: sorted.length };
  }, [entries, activeMonthKey]);

  return (
    <aside
      aria-label="달력 및 이번 달 할 일"
      className="hidden lg:flex lg:flex-col w-[360px] xl:w-[380px] shrink-0 h-screen sticky top-0 overflow-y-auto border-l border-zinc-200/80 bg-zinc-50/40 px-5 py-6 space-y-5"
    >
      {/* Inline Mini Calendar Card */}
      <section className="rounded-xl border border-zinc-200/80 bg-white p-4">
        <div className="flex items-center justify-between mb-3">
          <button
            type="button"
            onClick={() => setViewMonthKey((m) => getPrevMonthKey(m))}
            aria-label="이전 달"
            className="flex items-center justify-center w-7 h-7 rounded-md text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <div className="flex items-center gap-1.5">
            <span className="text-[13px] font-semibold text-zinc-900 tabular-nums">
              {formatMonthHeading(viewMonthKey)}
            </span>
            {(!isTodaySelected || !isViewingTodayMonth) && (
              <button
                type="button"
                onClick={() => {
                  setViewMonthKey(toMonthKey(todayKey));
                  onSelectDate(todayKey);
                }}
                className="px-1.5 py-0.5 rounded text-[11px] font-medium text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 transition-colors"
              >
                오늘
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setViewMonthKey((m) => getNextMonthKey(m))}
            aria-label="다음 달"
            className="flex items-center justify-center w-7 h-7 rounded-md text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 transition-colors"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-7 gap-0.5 mb-1">
          {WEEKDAYS.map((day, idx) => (
            <div
              key={day}
              className={`text-center text-[11px] font-medium py-1 ${
                idx === 0
                  ? 'text-red-500'
                  : idx === 6
                    ? 'text-zinc-500'
                    : 'text-zinc-400'
              }`}
            >
              {day}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-7 gap-0.5">
          {cells.map((cell) => {
            const isSelected = cell.dateKey === selectedDateKey;
            const hasEntries = datesWithEntries.has(cell.dateKey);
            return (
              <button
                key={cell.dateKey}
                type="button"
                onClick={() => onSelectDate(cell.dateKey)}
                className={`relative flex flex-col items-center justify-center h-9 rounded-lg text-xs tabular-nums transition-colors ${
                  isSelected
                    ? 'bg-zinc-900 text-white font-semibold'
                    : cell.isToday
                      ? 'bg-zinc-100 text-zinc-900 font-semibold hover:bg-zinc-200/80'
                      : cell.inCurrentMonth
                        ? 'text-zinc-700 hover:bg-zinc-100'
                        : 'text-zinc-300 hover:bg-zinc-50'
                }`}
              >
                <span>{cell.dayNumber}</span>
                {hasEntries && (
                  <span
                    aria-hidden="true"
                    className={`w-1 h-1 rounded-full mt-0.5 ${
                      isSelected ? 'bg-white' : 'bg-zinc-400'
                    }`}
                  />
                )}
              </button>
            );
          })}
        </div>
      </section>

      {/* Current Month Monthly Tasks Card */}
      <section className="rounded-xl border border-zinc-200/80 bg-white p-4">
        <div className="flex items-center justify-between gap-2 pb-2.5 mb-2 border-b border-zinc-100">
          <div className="flex items-center gap-1.5 min-w-0">
            <h2 className="text-[13px] font-semibold text-zinc-900 truncate">
              {formatMonthShort(activeMonthKey)} 먼슬리 할 일
            </h2>
            {monthlySummary.openTasks.length > 0 && (
              <span className="font-mono tabular-nums text-[11px] text-zinc-400 shrink-0">
                • {monthlySummary.openTasks.length}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() =>
              onNavigate({ view: 'monthly', dateKey: activeMonthKey })
            }
            className="inline-flex items-center gap-0.5 text-[11px] font-medium text-zinc-400 hover:text-zinc-900 transition-colors whitespace-nowrap shrink-0"
          >
            <span>전체</span>
            <ArrowUpRight className="w-3 h-3" />
          </button>
        </div>

        {monthlySummary.openTasks.length === 0 ? (
          <div className="py-5 text-center">
            <p className="text-xs text-zinc-400">
              {monthlySummary.doneCount > 0
                ? `이번 달 할 일 ${monthlySummary.doneCount}건을 모두 완료했습니다.`
                : '이번 달 등록된 먼슬리 할 일이 없습니다.'}
            </p>
            <button
              type="button"
              onClick={() =>
                onNavigate({ view: 'monthly', dateKey: activeMonthKey })
              }
              className="mt-2 inline-flex items-center gap-1 text-[11px] font-medium text-zinc-600 hover:text-zinc-900 px-2 py-1 rounded-md hover:bg-zinc-100 transition-colors"
            >
              <span>먼슬리 로그에서 추가</span>
              <ArrowUpRight className="w-3 h-3" />
            </button>
          </div>
        ) : (
          <ul className="space-y-0.5 max-h-[38vh] overflow-y-auto pr-0.5">
            {monthlySummary.openTasks.map((task) => {
              const linkedDaily = findLinkedDailyForMonthly(entries, task);
              const isAlreadyInToday = Boolean(
                linkedDaily && linkedDaily.dateKey === todayKey
              );

              return (
                <li
                  key={task.id}
                  className={`group relative flex items-start gap-1 rounded-lg px-1 py-1 hover:bg-zinc-50 transition-colors ${
                    (task.indent ?? 0) === 1 ? 'pl-5' : ''
                  }`}
                >
                  <BulletGlyph
                    type={task.type}
                    status={task.status}
                    interactive
                    onClick={() => void onToggleTask(task)}
                  />
                  <span
                    className={`flex-1 min-w-0 text-[13px] leading-6 break-words ${
                      task.priority
                        ? 'font-medium text-neutral-950'
                        : 'text-zinc-700'
                    }`}
                  >
                    {task.priority && (
                      <span className="font-semibold text-amber-600 mr-1">
                        *
                      </span>
                    )}
                    {task.content}
                  </span>

                  {isAlreadyInToday && linkedDaily ? (
                    <button
                      type="button"
                      onClick={() =>
                        onNavigate({
                          view: 'daily',
                          dateKey: linkedDaily.dateKey,
                          highlightId: linkedDaily.id,
                        })
                      }
                      title="오늘 데일리로 이동"
                      className="shrink-0 mt-0.5 px-1.5 py-0.5 rounded text-[10px] font-medium bg-zinc-100 text-zinc-500 hover:text-zinc-900 transition-colors whitespace-nowrap"
                    >
                      오늘
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void onSendToToday(task)}
                      title="오늘 데일리로 가져오기"
                      aria-label={`${task.content} 오늘로 보내기`}
                      className="hidden group-hover:inline-flex group-focus-within:inline-flex absolute right-1.5 top-1/2 -translate-y-1/2 items-center gap-0.5 px-2 py-0.5 rounded-md border border-zinc-200/90 bg-white/95 shadow-xs text-[11px] font-medium text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 transition-colors whitespace-nowrap"
                    >
                      <span>오늘로</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {monthlySummary.openTasks.length > 0 && monthlySummary.doneCount > 0 && (
          <div className="mt-2.5 pt-2 border-t border-zinc-100 text-[11px] text-zinc-400 tabular-nums">
            완료된 먼슬리 할 일 {monthlySummary.doneCount}건
          </div>
        )}
      </section>
    </aside>
  );
}

export function DailySidePanelSkeleton() {
  return (
    <aside
      aria-hidden="true"
      className="hidden lg:flex lg:flex-col w-[360px] xl:w-[380px] shrink-0 h-screen sticky top-0 border-l border-zinc-200/80 bg-zinc-50/40 px-5 py-6 space-y-5"
    >
      <div className="rounded-xl border border-zinc-200/70 bg-white p-4">
        <div className="h-5 w-24 mx-auto rounded skeleton-shimmer mb-4" />
        <div className="grid grid-cols-7 gap-1.5">
          {Array.from({ length: 35 }).map((_, i) => (
            <div key={i} className="h-8 rounded-md skeleton-shimmer" />
          ))}
        </div>
      </div>
      <div className="rounded-xl border border-zinc-200/70 bg-white p-4 space-y-3">
        <div className="h-4 w-28 rounded skeleton-shimmer" />
        <div className="h-4 w-3/4 rounded skeleton-shimmer" />
        <div className="h-4 w-2/3 rounded skeleton-shimmer" />
        <div className="h-4 w-1/2 rounded skeleton-shimmer" />
      </div>
    </aside>
  );
}
