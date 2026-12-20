import {
  CalendarCheck2,
  CopyMinus,
  HelpCircle,
  RefreshCw,
  Repeat,
} from 'lucide-react';

interface CalendarSyncBarProps {
  isCalendarConfigured: boolean;
  isSyncing: boolean;
  lastSyncedTime: string | null;
  duplicateCount: number;
  isDeduplicating: boolean;
  activeRecurrenceCount: number;
  onSync: () => Promise<void>;
  onDeduplicate: () => Promise<void>;
  onOpenRecurrenceManager: () => void;
  onOpenGuide: () => void;
}

export function CalendarSyncBar({
  isCalendarConfigured,
  isSyncing,
  lastSyncedTime,
  duplicateCount,
  isDeduplicating,
  activeRecurrenceCount,
  onSync,
  onDeduplicate,
  onOpenRecurrenceManager,
  onOpenGuide,
}: CalendarSyncBarProps) {
  return (
    <div className="max-w-6xl mx-auto px-5 pt-4 md:px-10 md:pt-5 flex items-center justify-end gap-2">
      {(isCalendarConfigured || duplicateCount > 0) && (
        <div className="flex items-center gap-2 flex-wrap justify-end">
          {isCalendarConfigured && lastSyncedTime && (
            <span className="hidden sm:inline-flex items-center gap-1 text-xs text-zinc-400 tabular-nums whitespace-nowrap mr-0.5">
              <CalendarCheck2 className="w-3.5 h-3.5 text-zinc-400" />
              <span>{lastSyncedTime} 동기화됨</span>
            </span>
          )}

          {duplicateCount > 0 && (
            <button
              type="button"
              onClick={() => void onDeduplicate()}
              disabled={isDeduplicating}
              aria-label={`중복 일정 ${duplicateCount}개 정리`}
              className="inline-flex items-center gap-1.5 min-h-[40px] md:min-h-[32px] px-3 py-1 rounded-lg border border-amber-200 bg-amber-50/70 text-xs font-medium text-amber-800 hover:bg-amber-100/70 hover:border-amber-300 active:bg-amber-100 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 tabular-nums"
            >
              <CopyMinus className="w-3.5 h-3.5 shrink-0" />
              <span>
                {isDeduplicating ? '정리 중...' : `중복 정리 (${duplicateCount})`}
              </span>
            </button>
          )}

          {isCalendarConfigured && (
            <button
              type="button"
              onClick={() => void onSync()}
              disabled={isSyncing}
              aria-label="구글 캘린더 동기화"
              className="inline-flex items-center gap-1.5 min-h-[40px] md:min-h-[32px] px-3 py-1 rounded-lg border border-zinc-200 bg-white text-xs font-medium text-zinc-600 hover:text-zinc-900 hover:border-zinc-300 hover:bg-zinc-50 active:bg-zinc-100 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 shrink-0 ${isSyncing ? 'animate-spin' : ''}`}
              />
              <span>{isSyncing ? '동기화 중...' : '동기화'}</span>
            </button>
          )}
        </div>
      )}

      {/* Mobile-only recurring routines manager button */}
      <button
        type="button"
        onClick={onOpenRecurrenceManager}
        aria-label="반복 루틴 관리"
        title="반복 루틴"
        className="md:hidden inline-flex items-center gap-1.5 min-h-[40px] px-2.5 rounded-lg border border-zinc-200 bg-white text-xs font-medium text-zinc-600 active:bg-zinc-100 transition-colors shrink-0 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
      >
        <Repeat className="w-3.5 h-3.5 shrink-0" />
        <span>반복</span>
        {activeRecurrenceCount > 0 && (
          <span className="font-mono tabular-nums text-[11px] text-zinc-400">
            {activeRecurrenceCount}
          </span>
        )}
      </button>

      {/* Mobile-only usage guide button (>=40x40px touch target) */}
      <button
        type="button"
        onClick={onOpenGuide}
        aria-label="불렛저널 사용법 가이드"
        title="사용법"
        className="md:hidden inline-flex items-center justify-center w-10 h-10 rounded-lg border border-zinc-200 bg-white text-zinc-600 active:bg-zinc-100 transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
      >
        <HelpCircle className="w-4 h-4" />
      </button>
    </div>
  );
}
