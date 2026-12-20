import {
  AlertCircle,
  CalendarArrowDown,
  Check,
  Pencil,
  RefreshCw,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type {
  ConvertCalendarSeriesItem,
  ConvertCalendarSeriesResult,
} from '../hooks/useJournal';
import type {
  JournalEntry,
  RecurrenceRuleConfig,
  RecurrenceRuleEntry,
} from '../types/journal';
import {
  type DetectedCalendarSeries,
  detectCalendarRecurringSeries,
} from '../utils/calendarRecurrenceImport';
import { getTodayKey } from '../utils/date';
import { formatRecurrenceSummary } from '../utils/recurrence';
import { RecurrenceConfigModal } from './RecurrenceConfigModal';

interface CalendarImportModalProps {
  isOpen: boolean;
  entries: JournalEntry[];
  existingRules: RecurrenceRuleEntry[];
  isCalendarSyncing: boolean;
  onRefreshCalendar: () => Promise<void>;
  onConvert: (
    items: ConvertCalendarSeriesItem[],
    options: { deleteFromCalendar: boolean }
  ) => Promise<ConvertCalendarSeriesResult>;
  onClose: () => void;
}

export function CalendarImportModal({
  isOpen,
  entries,
  existingRules,
  isCalendarSyncing,
  onRefreshCalendar,
  onConvert,
  onClose,
}: CalendarImportModalProps) {
  const todayKey = getTodayKey();

  const detectedSeries = useMemo(
    () => detectCalendarRecurringSeries(entries, existingRules, todayKey),
    [entries, existingRules, todayKey]
  );

  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [customRules, setCustomRules] = useState<
    Record<string, RecurrenceRuleConfig>
  >({});
  const [editingSeriesId, setEditingSeriesId] = useState<string | null>(null);
  const [deleteFromCalendar, setDeleteFromCalendar] = useState(true);
  const [isConverting, setIsConverting] = useState(false);
  const [warningMessage, setWarningMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setSelectedIds(new Set());
      setCustomRules({});
      setEditingSeriesId(null);
      setDeleteFromCalendar(true);
      setIsConverting(false);
      setWarningMessage(null);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || editingSeriesId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isConverting) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, editingSeriesId, isConverting, onClose]);

  if (!isOpen) return null;

  const editingSeries: DetectedCalendarSeries | null = editingSeriesId
    ? detectedSeries.find((s) => s.seriesBaseId === editingSeriesId) ?? null
    : null;

  const selectableSeries = detectedSeries.filter((s) => !s.alreadyHasRoutine);
  const allSelectableChecked =
    selectableSeries.length > 0 &&
    selectableSeries.every((s) => selectedIds.has(s.seriesBaseId));

  const toggleSeries = (seriesBaseId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(seriesBaseId)) {
        next.delete(seriesBaseId);
      } else {
        next.add(seriesBaseId);
      }
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (allSelectableChecked) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(selectableSeries.map((s) => s.seriesBaseId)));
    }
  };

  const getEffectiveRule = (series: DetectedCalendarSeries) =>
    customRules[series.seriesBaseId] ?? series.inferredRule;

  const selectedList = detectedSeries.filter((s) =>
    selectedIds.has(s.seriesBaseId)
  );

  const handleConvert = async () => {
    if (selectedList.length === 0 || isConverting) return;
    setIsConverting(true);
    setWarningMessage(null);
    try {
      const payload: ConvertCalendarSeriesItem[] = selectedList.map((s) => ({
        seriesBaseId: s.seriesBaseId,
        sampleGoogleEventId: s.sampleGoogleEventId,
        title: s.title,
        entryIds: s.entryIds,
        googleEventIds: s.googleEventIds,
        rule: getEffectiveRule(s),
      }));
      const res = await onConvert(payload, { deleteFromCalendar });
      if (res.appsScriptUpdateNeeded) {
        setWarningMessage(
          `반복 할 일 ${res.createdRuleCount}개는 생성되었지만, 구글 캘린더 원본 삭제를 위해 Apps Script에 deleteSeries 업데이트가 필요합니다.`
        );
        setSelectedIds(new Set());
      } else if (res.calendarDeleteErrorCount > 0) {
        setWarningMessage(
          `반복 할 일 ${res.createdRuleCount}개를 생성했습니다. 일부 캘린더 일정(${res.calendarDeleteErrorCount}건) 삭제 중 오류가 발생했습니다.`
        );
        setSelectedIds(new Set());
      } else {
        onClose();
      }
    } finally {
      setIsConverting(false);
    }
  };

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-zinc-900/35 backdrop-blur-[1px] p-0 sm:p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="calendar-import-title"
        onClick={() => {
          if (!isConverting) onClose();
        }}
      >
        <div
          className="w-full sm:max-w-lg rounded-t-2xl sm:rounded-xl border border-zinc-200 bg-white shadow-xl overflow-hidden flex flex-col max-h-[85dvh]"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-zinc-100 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <CalendarArrowDown className="w-4 h-4 text-zinc-500 shrink-0" />
              <h2
                id="calendar-import-title"
                className="text-sm font-semibold text-zinc-900 truncate"
              >
                캘린더 반복 일정 가져오기
              </h2>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => void onRefreshCalendar()}
                disabled={isCalendarSyncing || isConverting}
                className="inline-flex items-center gap-1 min-h-[32px] px-2.5 py-1 rounded-lg border border-zinc-200 bg-white text-xs font-medium text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900 disabled:opacity-50 transition-colors"
              >
                <RefreshCw
                  className={`w-3 h-3 ${isCalendarSyncing ? 'animate-spin' : ''}`}
                />
                <span>새로고침</span>
              </button>
              <button
                type="button"
                disabled={isConverting}
                onClick={onClose}
                aria-label="닫기"
                className="flex items-center justify-center w-8 h-8 rounded-lg text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 disabled:opacity-50 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Warning notice if Apps Script needs update */}
          {warningMessage && (
            <div className="mx-5 mt-3 rounded-lg border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 flex items-start gap-2 text-xs text-amber-800">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
              <p className="leading-relaxed">{warningMessage}</p>
            </div>
          )}

          {/* Body */}
          <div className="flex-1 overflow-y-auto px-5 py-4">
            {detectedSeries.length === 0 ? (
              <div className="py-12 px-4 text-center">
                <p className="text-sm font-medium text-zinc-700">
                  감지된 구글 캘린더 반복 일정이 없습니다.
                </p>
                <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
                  오른쪽 위의 <strong>새로고침</strong>을 눌러 구글 캘린더를
                  동기화한 뒤 다시 확인해 보세요.
                </p>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2 mb-3">
                  <p className="text-xs text-zinc-500">
                    반복 할 일(•)로 바꿀 집안일 등을 선택하세요.
                  </p>
                  {selectableSeries.length > 0 && (
                    <button
                      type="button"
                      onClick={toggleSelectAll}
                      className="text-xs font-medium text-zinc-600 hover:text-zinc-900 whitespace-nowrap"
                    >
                      {allSelectableChecked ? '선택 해제' : '모두 선택'}
                    </button>
                  )}
                </div>

                <ul className="space-y-2">
                  {detectedSeries.map((series) => {
                    const checked = selectedIds.has(series.seriesBaseId);
                    const rule = getEffectiveRule(series);
                    const summary = formatRecurrenceSummary(rule, {
                      includeEndDate: false,
                    });

                    return (
                      <li
                        key={series.seriesBaseId}
                        className={`rounded-xl border p-3 transition-colors ${
                          checked
                            ? 'border-zinc-900 bg-zinc-50/80'
                            : 'border-zinc-200 bg-white hover:border-zinc-300'
                        }`}
                      >
                        <div className="flex items-start gap-3">
                          <button
                            type="button"
                            role="checkbox"
                            aria-checked={checked}
                            aria-label={`${series.title} 선택`}
                            onClick={() => toggleSeries(series.seriesBaseId)}
                            className={`mt-0.5 flex items-center justify-center w-5 h-5 rounded border shrink-0 transition-colors ${
                              checked
                                ? 'border-zinc-900 bg-zinc-900 text-white'
                                : 'border-zinc-300 bg-white hover:border-zinc-500'
                            }`}
                          >
                            {checked && <Check className="w-3.5 h-3.5" />}
                          </button>

                          <div
                            className="min-w-0 flex-1 cursor-pointer"
                            onClick={() => toggleSeries(series.seriesBaseId)}
                          >
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-sm font-medium text-zinc-900 break-words">
                                {series.title}
                              </span>
                              {series.alreadyHasRoutine && (
                                <span className="inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium bg-zinc-100 text-zinc-500">
                                  이미 루틴 있음
                                </span>
                              )}
                            </div>
                            <div className="mt-1 flex items-center gap-2 text-xs text-zinc-500 tabular-nums flex-wrap">
                              <span className="font-medium text-zinc-700">
                                {summary}
                              </span>
                              <span className="text-zinc-300">·</span>
                              <span>캘린더 {series.dateKeys.length}건 감지</span>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() =>
                              setEditingSeriesId(series.seriesBaseId)
                            }
                            className="inline-flex items-center gap-1 min-h-[30px] px-2 py-1 rounded-md border border-zinc-200 bg-white text-[11px] font-medium text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 shrink-0 transition-colors whitespace-nowrap"
                          >
                            <Pencil className="w-3 h-3" />
                            <span>주기 수정</span>
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </div>

          {/* Footer */}
          <div className="px-5 py-3.5 border-t border-zinc-100 bg-zinc-50/60 space-y-3 pb-safe shrink-0">
            <label className="flex items-center gap-2.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={deleteFromCalendar}
                onChange={(e) => setDeleteFromCalendar(e.target.checked)}
                disabled={isConverting}
                className="w-4 h-4 rounded border-zinc-300 accent-zinc-900"
              />
              <span className="text-xs text-zinc-700">
                변환 후 기존 구글 캘린더 반복 일정 자동 삭제
              </span>
            </label>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={isConverting}
                onClick={onClose}
                className="min-h-[38px] px-3.5 py-1.5 rounded-lg border border-zinc-200 bg-white text-xs font-medium text-zinc-600 hover:bg-zinc-100 disabled:opacity-50 transition-colors"
              >
                닫기
              </button>
              <button
                type="button"
                disabled={selectedList.length === 0 || isConverting}
                onClick={() => void handleConvert()}
                className="min-h-[38px] px-4 py-1.5 rounded-lg bg-zinc-900 text-xs font-medium text-white hover:bg-zinc-800 disabled:opacity-45 transition-colors"
              >
                {isConverting
                  ? '변환 중...'
                  : selectedList.length > 0
                    ? `선택한 ${selectedList.length}개 반복 할 일로 변환`
                    : '반복 할 일로 변환'}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Adjust detected recurrence pattern before converting */}
      <RecurrenceConfigModal
        isOpen={Boolean(editingSeries)}
        title="가져올 주기 수정"
        subtitle={editingSeries?.title}
        anchorDateKey={
          editingSeries
            ? getEffectiveRule(editingSeries).startDateKey
            : todayKey
        }
        initialRule={editingSeries ? getEffectiveRule(editingSeries) : null}
        confirmLabel="주기 적용"
        onConfirm={({ rule }) => {
          if (!editingSeries) return;
          setCustomRules((prev) => ({
            ...prev,
            [editingSeries.seriesBaseId]: rule,
          }));
          setSelectedIds((prev) => {
            const next = new Set(prev);
            next.add(editingSeries.seriesBaseId);
            return next;
          });
        }}
        onClose={() => setEditingSeriesId(null)}
      />
    </>
  );
}
