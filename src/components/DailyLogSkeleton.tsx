import {
  formatDailyHeading,
  formatDailyWeekday,
  formatMonthShort,
  isTodayKey,
  toMonthKey,
} from '../utils/date';

interface DailyLogSkeletonProps {
  dateKey: string;
}

interface SkeletonRowSpec {
  id: string;
  bullet: 'event' | 'task' | 'note';
  widthClass: string;
  indented?: boolean;
  hasTimeChip?: boolean;
}

const SKELETON_ROWS: SkeletonRowSpec[] = [
  { id: 'r1', bullet: 'event', widthClass: 'w-44 max-w-[58%]', hasTimeChip: true },
  { id: 'r2', bullet: 'task', widthClass: 'w-64 max-w-[78%]' },
  { id: 'r3', bullet: 'note', widthClass: 'w-40 max-w-[52%]', indented: true },
  { id: 'r4', bullet: 'task', widthClass: 'w-56 max-w-[68%]' },
  { id: 'r5', bullet: 'task', widthClass: 'w-48 max-w-[60%]' },
  { id: 'r6', bullet: 'note', widthClass: 'w-52 max-w-[64%]' },
];

export function DailyLogSkeleton({ dateKey }: DailyLogSkeletonProps) {
  const monthKey = toMonthKey(dateKey);
  const isToday = isTodayKey(dateKey);

  return (
    <div
      className="max-w-2xl lg:max-w-6xl mx-auto px-5 py-8 md:px-10 md:py-10"
      role="status"
      aria-live="polite"
      aria-label="기록을 불러오는 중"
    >
      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_320px] xl:grid-cols-[minmax(0,1fr)_340px] lg:gap-10 xl:gap-12 lg:items-start">
        <div className="min-w-0">
          {/* Header matching DailyLogView */}
          <header className="mb-8">
            <div className="flex items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-1.5" aria-hidden="true">
                <div className="w-10 h-10 md:w-8 md:h-8 rounded-lg border border-zinc-100 bg-zinc-50/80" />
                <div className="w-10 h-10 md:w-8 md:h-8 rounded-lg border border-zinc-100 bg-zinc-50/80" />
              </div>
              <div className="inline-flex items-center min-h-[40px] md:min-h-[32px] px-2.5 py-1 text-xs font-medium text-zinc-300 select-none">
                {formatMonthShort(monthKey)} 먼슬리
              </div>
            </div>

            {/* Real date heading prevents layout shift and makes first paint immediate */}
            <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 py-1">
              <h1 className="text-2xl md:text-3xl font-semibold tracking-tight text-zinc-900 tabular-nums">
                {formatDailyHeading(dateKey)}
              </h1>
              <span className="text-base md:text-lg font-normal text-zinc-400">
                {formatDailyWeekday(dateKey)}
              </span>
              {isToday && (
                <span className="text-xs font-medium text-zinc-500">오늘</span>
              )}
            </div>

            <div className="mt-2 flex items-center gap-2.5" aria-hidden="true">
              <div className="h-3.5 w-14 rounded skeleton-shimmer" />
              <div className="h-3.5 w-20 rounded skeleton-shimmer" />
            </div>
          </header>

          {/* RapidInput card skeleton matching exact height */}
          <div className="mb-8" aria-hidden="true">
            <div className="flex items-center gap-2 rounded-lg border border-zinc-200/80 bg-white px-2.5 py-2.5">
              <div className="w-7 h-7 rounded-md skeleton-shimmer shrink-0" />
              <div className="h-4 w-48 max-w-[65%] rounded skeleton-shimmer" />
              <div className="ml-auto w-7 h-7 rounded-md skeleton-shimmer shrink-0" />
            </div>
            <div className="mt-2 h-3 w-56 max-w-[75%] rounded skeleton-shimmer opacity-70" />
          </div>

          {/* Realistic bullet log rows */}
          <div
            className="space-y-1.5 border-t border-zinc-100 pt-3"
            aria-hidden="true"
          >
            {SKELETON_ROWS.map((row) => (
              <div
                key={row.id}
                className={`flex items-center gap-2.5 py-2 px-1.5 ${
                  row.indented ? 'pl-8' : ''
                }`}
              >
                <div className="w-6 h-6 flex items-center justify-center shrink-0">
                  {row.bullet === 'event' ? (
                    <span className="w-2.5 h-2.5 rounded-full border-[1.5px] border-zinc-300" />
                  ) : row.bullet === 'task' ? (
                    <span className="w-1.5 h-1.5 rounded-full bg-zinc-300" />
                  ) : (
                    <span className="w-2.5 h-[1.5px] rounded-full bg-zinc-300" />
                  )}
                </div>

                {row.hasTimeChip && (
                  <div className="h-4 w-11 rounded skeleton-shimmer shrink-0" />
                )}

                <div
                  className={`h-4 rounded skeleton-shimmer ${row.widthClass}`}
                />
              </div>
            ))}
          </div>
        </div>

        {/* Desktop right side-panel skeleton */}
        <aside className="hidden lg:block space-y-5" aria-hidden="true">
          <div className="rounded-xl border border-zinc-200/70 bg-zinc-50/40 p-4">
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
      </div>

      <span className="sr-only">기록을 불러오는 중입니다...</span>
    </div>
  );
}

export function ViewLoadingSkeleton() {
  return (
    <div
      className="max-w-6xl mx-auto px-5 py-8 md:px-10 md:py-10"
      role="status"
      aria-label="화면을 불러오는 중"
    >
      <div className="h-8 w-36 rounded-md skeleton-shimmer mb-6" />
      <div className="space-y-3 border-t border-zinc-100 pt-5" aria-hidden="true">
        <div className="h-4 w-3/4 rounded skeleton-shimmer" />
        <div className="h-4 w-2/3 rounded skeleton-shimmer" />
        <div className="h-4 w-1/2 rounded skeleton-shimmer" />
        <div className="h-4 w-4/5 rounded skeleton-shimmer" />
      </div>
      <span className="sr-only">화면을 불러오는 중입니다...</span>
    </div>
  );
}
