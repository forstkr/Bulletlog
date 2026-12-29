import { Repeat, Star, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type {
  RecurrenceFrequency,
  RecurrenceRuleConfig,
} from '../types/journal';
import {
  WEEKDAY_ORDER,
  formatRecurrenceSummary,
  getDefaultRecurrenceConfig,
  parseLocalDateKey,
  sanitizeRecurrenceRuleConfig,
} from '../utils/recurrence';

interface RecurrenceConfigModalProps {
  isOpen: boolean;
  title?: string;
  subtitle?: string;
  anchorDateKey: string;
  initialRule?: RecurrenceRuleConfig | null;
  showContentEditor?: boolean;
  initialContent?: string;
  initialPriority?: boolean;
  confirmLabel?: string;
  showClearButton?: boolean;
  onConfirm: (result: {
    rule: RecurrenceRuleConfig;
    content: string;
    priority: boolean;
  }) => void | Promise<void>;
  onClear?: () => void;
  onClose: () => void;
}

const FREQUENCY_OPTIONS: Array<{
  value: RecurrenceFrequency;
  label: string;
}> = [
  { value: 'daily', label: '매일' },
  { value: 'weekdays', label: '평일' },
  { value: 'weekly', label: '매주' },
  { value: 'monthly', label: '매월' },
];

const MONTH_DAYS = Array.from({ length: 31 }, (_, i) => i + 1);

export function RecurrenceConfigModal({
  isOpen,
  title = '반복 설정',
  subtitle,
  anchorDateKey,
  initialRule,
  showContentEditor = false,
  initialContent = '',
  initialPriority = false,
  confirmLabel = '적용',
  showClearButton = false,
  onConfirm,
  onClear,
  onClose,
}: RecurrenceConfigModalProps) {
  const [content, setContent] = useState(initialContent);
  const [priority, setPriority] = useState(initialPriority);
  const [frequency, setFrequency] = useState<RecurrenceFrequency>('daily');
  const [interval, setInterval] = useState<1 | 2>(1);
  const [weekdays, setWeekdays] = useState<number[]>([]);
  const [monthDay, setMonthDay] = useState<number>(1);
  const [isLastDayOfMonth, setIsLastDayOfMonth] = useState(false);
  const [startDateKey, setStartDateKey] = useState(anchorDateKey);
  const [endDateKey, setEndDateKey] = useState('');
  const [active, setActive] = useState(true);
  const [excludedDateKeys, setExcludedDateKeys] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const isComposingRef = useRef(false);
  const isSavingRef = useRef(false);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (!isOpen) {
      wasOpenRef.current = false;
      isComposingRef.current = false;
      isSavingRef.current = false;
      setSaving(false);
      return;
    }

    if (wasOpenRef.current) return;
    wasOpenRef.current = true;

    const base = initialRule
      ? sanitizeRecurrenceRuleConfig(initialRule)
      : getDefaultRecurrenceConfig(anchorDateKey, 'daily');
    const anchorDate = parseLocalDateKey(base.startDateKey || anchorDateKey);

    setContent(initialContent);
    setPriority(Boolean(initialPriority));
    setFrequency(base.frequency);
    setInterval(base.interval === 2 ? 2 : 1);
    setWeekdays(
      base.weekdays && base.weekdays.length > 0
        ? base.weekdays
        : [anchorDate.getDay()]
    );
    setMonthDay(base.monthDay ?? anchorDate.getDate());
    setIsLastDayOfMonth(Boolean(base.isLastDayOfMonth));
    setStartDateKey(base.startDateKey || anchorDateKey);
    setEndDateKey(base.endDateKey ?? '');
    setActive(base.active);
    setExcludedDateKeys(base.excludedDateKeys ?? []);
    isComposingRef.current = false;
    isSavingRef.current = false;
    setSaving(false);
  }, [isOpen, initialRule, anchorDateKey, initialContent, initialPriority]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const draftRule = sanitizeRecurrenceRuleConfig({
    frequency,
    interval,
    weekdays,
    monthDay,
    isLastDayOfMonth,
    startDateKey,
    endDateKey: endDateKey.trim() || null,
    active,
    excludedDateKeys,
  });

  const summaryText = formatRecurrenceSummary(draftRule);
  const canSubmit = !showContentEditor || content.trim().length > 0;

  const toggleWeekday = (day: number) => {
    setWeekdays((prev) => {
      if (prev.includes(day)) {
        // Keep at least one weekday selected
        if (prev.length <= 1) return prev;
        return prev.filter((d) => d !== day);
      }
      return [...prev, day];
    });
  };

  const handleConfirm = async () => {
    if (!canSubmit || isSavingRef.current) return;
    isSavingRef.current = true;
    setSaving(true);
    try {
      await onConfirm({
        rule: draftRule,
        content: content.trim(),
        priority,
      });
      onClose();
    } catch (err) {
      isSavingRef.current = false;
      setSaving(false);
      throw err;
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-zinc-900/35 backdrop-blur-[1px] p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="recurrence-config-title"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-md rounded-t-2xl sm:rounded-xl border border-zinc-200 bg-white shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-zinc-100">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Repeat className="w-4 h-4 text-zinc-500 shrink-0" />
              <h2
                id="recurrence-config-title"
                className="text-sm font-semibold text-zinc-900"
              >
                {title}
              </h2>
            </div>
            {subtitle && (
              <p className="mt-0.5 text-xs text-zinc-500 truncate">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="닫기"
            className="flex items-center justify-center w-8 h-8 rounded-lg text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="px-5 py-4 space-y-5 max-h-[75dvh] overflow-y-auto">
          {showContentEditor && (
            <div>
              <label
                htmlFor="recurrence-content-input"
                className="block text-xs font-medium text-zinc-500 mb-1.5"
              >
                할 일 내용
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  id="recurrence-content-input"
                  type="text"
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  onCompositionStart={() => {
                    isComposingRef.current = true;
                  }}
                  onCompositionEnd={() => {
                    isComposingRef.current = false;
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      if (
                        isComposingRef.current ||
                        e.nativeEvent.isComposing ||
                        e.keyCode === 229
                      ) {
                        return;
                      }
                      e.preventDefault();
                      void handleConfirm();
                    }
                  }}
                  placeholder="예: 영양제 먹기, 화장실 청소"
                  autoFocus
                  className="flex-1 min-w-0 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setPriority((prev) => !prev)}
                  aria-pressed={priority}
                  title="중요 표시(*)"
                  className={`inline-flex items-center justify-center w-10 h-10 rounded-lg border transition-colors shrink-0 ${
                    priority
                      ? 'border-amber-200 bg-amber-50 text-amber-600'
                      : 'border-zinc-200 bg-white text-zinc-400 hover:text-zinc-700 hover:bg-zinc-50'
                  }`}
                >
                  <Star
                    className={`w-4 h-4 ${priority ? 'fill-amber-400' : ''}`}
                  />
                </button>
              </div>
            </div>
          )}

          {/* Frequency selector */}
          <div>
            <span className="block text-xs font-medium text-zinc-500 mb-2">
              반복 주기
            </span>
            <div
              role="group"
              aria-label="반복 주기 선택"
              className="grid grid-cols-4 gap-1.5"
            >
              {FREQUENCY_OPTIONS.map((opt) => {
                const selected = frequency === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setFrequency(opt.value)}
                    aria-pressed={selected}
                    className={`min-h-[38px] rounded-lg border text-xs font-medium transition-colors ${
                      selected
                        ? 'border-zinc-900 bg-zinc-900 text-white'
                        : 'border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Weekly options */}
          {frequency === 'weekly' && (
            <div className="space-y-3">
              <div>
                <span className="block text-xs font-medium text-zinc-500 mb-2">
                  반복 요일 (복수 선택 가능)
                </span>
                <div className="grid grid-cols-7 gap-1.5">
                  {WEEKDAY_ORDER.map(({ day, label }) => {
                    const selected = weekdays.includes(day);
                    return (
                      <button
                        key={day}
                        type="button"
                        onClick={() => toggleWeekday(day)}
                        aria-pressed={selected}
                        className={`h-9 rounded-lg border text-xs font-medium transition-colors ${
                          selected
                            ? 'border-zinc-900 bg-zinc-900 text-white'
                            : 'border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 rounded-lg border border-zinc-200/80 bg-zinc-50/70 px-3 py-2.5">
                <span className="text-xs font-medium text-zinc-700">
                  격주 반복 (2주마다)
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={interval === 2}
                  onClick={() => setInterval((prev) => (prev === 2 ? 1 : 2))}
                  className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                    interval === 2 ? 'bg-zinc-900' : 'bg-zinc-300'
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform ${
                      interval === 2 ? 'translate-x-[18px]' : 'translate-x-[3px]'
                    }`}
                  />
                </button>
              </div>
            </div>
          )}

          {/* Monthly options */}
          {frequency === 'monthly' && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setIsLastDayOfMonth(false)}
                  aria-pressed={!isLastDayOfMonth}
                  className={`min-h-[38px] rounded-lg border text-xs font-medium transition-colors ${
                    !isLastDayOfMonth
                      ? 'border-zinc-900 bg-zinc-900 text-white'
                      : 'border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50'
                  }`}
                >
                  특정 날짜
                </button>
                <button
                  type="button"
                  onClick={() => setIsLastDayOfMonth(true)}
                  aria-pressed={isLastDayOfMonth}
                  className={`min-h-[38px] rounded-lg border text-xs font-medium transition-colors ${
                    isLastDayOfMonth
                      ? 'border-zinc-900 bg-zinc-900 text-white'
                      : 'border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50'
                  }`}
                >
                  매월 말일
                </button>
              </div>

              {!isLastDayOfMonth && (
                <div className="flex items-center justify-between gap-3 rounded-lg border border-zinc-200/80 bg-zinc-50/70 px-3 py-2">
                  <label
                    htmlFor="recurrence-month-day"
                    className="text-xs font-medium text-zinc-700"
                  >
                    매월 며칠에 반복할까요?
                  </label>
                  <select
                    id="recurrence-month-day"
                    value={monthDay}
                    onChange={(e) => setMonthDay(Number(e.target.value))}
                    className="rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-900 tabular-nums focus:border-zinc-500 focus:outline-none"
                  >
                    {MONTH_DAYS.map((d) => (
                      <option key={d} value={d}>
                        매월 {d}일
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {!isLastDayOfMonth && monthDay >= 29 && (
                <p className="text-[11px] text-zinc-400">
                  2월 등 날짜가 짧은 달에는 자동으로 그 달의 마지막 날에 생성됩니다.
                </p>
              )}
            </div>
          )}

          {/* Optional end date */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label
                htmlFor="recurrence-end-date"
                className="text-xs font-medium text-zinc-500"
              >
                종료일 (선택)
              </label>
              {endDateKey && (
                <button
                  type="button"
                  onClick={() => setEndDateKey('')}
                  className="text-[11px] font-medium text-zinc-500 hover:text-zinc-900"
                >
                  종료일 없애기
                </button>
              )}
            </div>
            <input
              id="recurrence-end-date"
              type="date"
              value={endDateKey}
              min={startDateKey}
              onChange={(e) => setEndDateKey(e.target.value)}
              className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs text-zinc-800 tabular-nums focus:border-zinc-500 focus:outline-none"
            />
            {!endDateKey && (
              <p className="mt-1 text-[11px] text-zinc-400">
                비워 두면 앞으로 1개월치씩 계속 자동 생성됩니다.
              </p>
            )}
          </div>

          {/* Live preview */}
          <div className="rounded-lg bg-zinc-50 border border-zinc-200/70 px-3.5 py-2.5 flex items-center justify-between gap-2">
            <span className="text-[11px] text-zinc-400">설정 요약</span>
            <span className="text-xs font-medium text-zinc-800 tabular-nums">
              {summaryText}
            </span>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-2 px-5 py-3.5 border-t border-zinc-100 bg-zinc-50/50 pb-safe">
          <div>
            {showClearButton && onClear && (
              <button
                type="button"
                onClick={() => {
                  onClear();
                  onClose();
                }}
                className="min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-500 hover:bg-zinc-200/70 hover:text-zinc-900 transition-colors"
              >
                반복 해제
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[36px] px-3.5 py-1.5 rounded-lg border border-zinc-200 bg-white text-xs font-medium text-zinc-600 hover:bg-zinc-100 transition-colors"
            >
              취소
            </button>
            <button
              type="button"
              onClick={() => void handleConfirm()}
              disabled={!canSubmit || saving}
              className="min-h-[36px] px-4 py-1.5 rounded-lg bg-zinc-900 text-xs font-medium text-white hover:bg-zinc-800 disabled:opacity-45 transition-colors"
            >
              {saving ? '저장 중...' : confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
