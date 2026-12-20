import {
  CalendarArrowDown,
  Pause,
  Pencil,
  Play,
  Plus,
  Repeat,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type {
  ConvertCalendarSeriesItem,
  ConvertCalendarSeriesResult,
} from '../hooks/useJournal';
import type {
  JournalEntry,
  RecurrenceRuleConfig,
  RecurrenceRuleEntry,
} from '../types/journal';
import { getTodayKey } from '../utils/date';
import { formatRecurrenceSummary } from '../utils/recurrence';
import { CalendarImportModal } from './CalendarImportModal';
import { RecurrenceConfigModal } from './RecurrenceConfigModal';

interface RecurrenceManagerModalProps {
  isOpen: boolean;
  entries: JournalEntry[];
  rules: RecurrenceRuleEntry[];
  isCalendarConfigured: boolean;
  isCalendarSyncing: boolean;
  initialEditRuleId?: string | null;
  onRefreshCalendar: () => Promise<void>;
  onConvertCalendarSeries: (
    items: ConvertCalendarSeriesItem[],
    options: { deleteFromCalendar: boolean }
  ) => Promise<ConvertCalendarSeriesResult>;
  onCreateRule: (params: {
    anchorDateKey: string;
    content: string;
    priority: boolean;
    rule: RecurrenceRuleConfig;
  }) => Promise<void>;
  onUpdateRule: (
    ruleId: string,
    params: {
      content: string;
      priority: boolean;
      rule: RecurrenceRuleConfig;
    }
  ) => Promise<void>;
  onToggleActive: (ruleId: string) => Promise<void>;
  onDeleteRule: (ruleId: string) => Promise<void>;
  onClose: () => void;
}

export function RecurrenceManagerModal({
  isOpen,
  entries,
  rules,
  isCalendarConfigured,
  isCalendarSyncing,
  initialEditRuleId,
  onRefreshCalendar,
  onConvertCalendarSeries,
  onCreateRule,
  onUpdateRule,
  onToggleActive,
  onDeleteRule,
  onClose,
}: RecurrenceManagerModalProps) {
  const [creating, setCreating] = useState(false);
  const [importingFromCalendar, setImportingFromCalendar] = useState(false);
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setCreating(false);
      setImportingFromCalendar(false);
      setEditingRuleId(null);
      setConfirmDeleteId(null);
      return;
    }
    if (initialEditRuleId) {
      setEditingRuleId(initialEditRuleId);
    }
  }, [isOpen, initialEditRuleId]);

  useEffect(() => {
    if (!isOpen || creating || editingRuleId || importingFromCalendar) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, creating, editingRuleId, importingFromCalendar, onClose]);

  if (!isOpen) return null;

  const todayKey = getTodayKey();
  const editingRule = editingRuleId
    ? rules.find((r) => r.id === editingRuleId) ?? null
    : null;
  const activeCount = rules.filter((r) => r.recurrenceRule.active).length;

  const handleToggle = async (ruleId: string) => {
    if (busyId) return;
    setBusyId(ruleId);
    try {
      await onToggleActive(ruleId);
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (ruleId: string) => {
    if (busyId) return;
    setBusyId(ruleId);
    try {
      await onDeleteRule(ruleId);
      setConfirmDeleteId(null);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-zinc-900/35 backdrop-blur-[1px] p-0 sm:p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="recurrence-manager-title"
        onClick={onClose}
      >
        <div
          className="w-full sm:max-w-lg rounded-t-2xl sm:rounded-xl border border-zinc-200 bg-white shadow-xl overflow-hidden flex flex-col max-h-[82dvh]"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-2 px-5 py-4 border-b border-zinc-100 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <Repeat className="w-4 h-4 text-zinc-500 shrink-0" />
              <h2
                id="recurrence-manager-title"
                className="text-sm font-semibold text-zinc-900 truncate"
              >
                반복 루틴 관리
              </h2>
              {rules.length > 0 && (
                <span className="text-xs text-zinc-400 tabular-nums shrink-0">
                  {activeCount}개
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {isCalendarConfigured && (
                <button
                  type="button"
                  onClick={() => setImportingFromCalendar(true)}
                  className="inline-flex items-center gap-1 min-h-[34px] px-2.5 py-1 rounded-lg border border-zinc-200 bg-white text-xs font-medium text-zinc-700 hover:bg-zinc-50 hover:text-zinc-900 transition-colors whitespace-nowrap"
                >
                  <CalendarArrowDown className="w-3.5 h-3.5 shrink-0" />
                  <span>캘린더 가져오기</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setCreating(true)}
                className="inline-flex items-center gap-1 min-h-[34px] px-2.5 py-1 rounded-lg bg-zinc-900 text-xs font-medium text-white hover:bg-zinc-800 transition-colors whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>새 루틴</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="닫기"
                className="flex items-center justify-center w-8 h-8 rounded-lg text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Rules list */}
          <div className="flex-1 overflow-y-auto px-5 py-4">
            {rules.length === 0 ? (
              <div className="py-12 px-4 text-center">
                <p className="text-sm font-medium text-zinc-700">
                  등록된 반복 루틴이 아직 없습니다.
                </p>
                <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
                  매일·매주·매월 반복되는 할 일을 등록해 두면 앞으로 1개월치
                  데일리 로그와 위젯에 자동으로 채워집니다.
                </p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  {isCalendarConfigured && (
                    <button
                      type="button"
                      onClick={() => setImportingFromCalendar(true)}
                      className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-2 rounded-lg border border-zinc-200 bg-white text-xs font-medium text-zinc-700 hover:bg-zinc-50 transition-colors"
                    >
                      <CalendarArrowDown className="w-3.5 h-3.5" />
                      <span>캘린더에서 가져오기</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setCreating(true)}
                    className="inline-flex items-center gap-1.5 min-h-[38px] px-4 py-2 rounded-lg bg-zinc-900 text-xs font-medium text-white hover:bg-zinc-800 transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>첫 반복 루틴 만들기</span>
                  </button>
                </div>
              </div>
            ) : (
              <ul className="space-y-2.5">
                {rules.map((ruleDoc) => {
                  const isActive = ruleDoc.recurrenceRule.active;
                  const isBusy = busyId === ruleDoc.id;
                  const isConfirmingDelete = confirmDeleteId === ruleDoc.id;
                  const summary = formatRecurrenceSummary(
                    ruleDoc.recurrenceRule
                  );

                  return (
                    <li
                      key={ruleDoc.id}
                      className={`rounded-xl border p-3.5 transition-colors ${
                        isActive
                          ? 'border-zinc-200 bg-white'
                          : 'border-zinc-200/70 bg-zinc-50/70'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span
                              className={`text-sm font-medium break-words ${
                                isActive ? 'text-zinc-900' : 'text-zinc-500'
                              }`}
                            >
                              {ruleDoc.priority && (
                                <span
                                  className={`mr-1 font-semibold ${
                                    isActive
                                      ? 'text-amber-600'
                                      : 'text-zinc-400'
                                  }`}
                                >
                                  *
                                </span>
                              )}
                              {ruleDoc.content}
                            </span>
                            {!isActive && (
                              <span className="inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium bg-zinc-200/80 text-zinc-600">
                                일시정지
                              </span>
                            )}
                          </div>
                          <p className="mt-1 text-xs text-zinc-500 tabular-nums">
                            {summary}
                          </p>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleToggle(ruleDoc.id)}
                            title={isActive ? '일시정지' : '다시 시작'}
                            aria-label={isActive ? '일시정지' : '다시 시작'}
                            className="flex items-center justify-center w-8 h-8 rounded-lg border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 disabled:opacity-50 transition-colors"
                          >
                            {isActive ? (
                              <Pause className="w-3.5 h-3.5" />
                            ) : (
                              <Play className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setConfirmDeleteId(null);
                              setEditingRuleId(ruleDoc.id);
                            }}
                            title="규칙 편집"
                            aria-label="규칙 편집"
                            className="flex items-center justify-center w-8 h-8 rounded-lg border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 disabled:opacity-50 transition-colors"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              setConfirmDeleteId((prev) =>
                                prev === ruleDoc.id ? null : ruleDoc.id
                              )
                            }
                            title="규칙 삭제"
                            aria-label="규칙 삭제"
                            className="flex items-center justify-center w-8 h-8 rounded-lg border border-zinc-200 bg-white text-red-600 hover:bg-red-50 hover:border-red-200 disabled:opacity-50 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {isConfirmingDelete && (
                        <div className="mt-3 pt-2.5 border-t border-zinc-100 flex flex-wrap items-center justify-between gap-2">
                          <p className="text-[11px] text-zinc-500">
                            과거·완료 기록은 남고, 오늘 이후 미완료 항목만
                            정리됩니다.
                          </p>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2.5 py-1 rounded-md border border-zinc-200 bg-white text-[11px] font-medium text-zinc-600 hover:bg-zinc-100"
                            >
                              취소
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleDelete(ruleDoc.id)}
                              className="px-2.5 py-1 rounded-md bg-red-600 text-[11px] font-medium text-white hover:bg-red-700 disabled:opacity-50"
                            >
                              {isBusy ? '삭제 중...' : '반복 중단 및 삭제'}
                            </button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Subtle explanatory footer */}
          <div className="px-5 py-3 border-t border-zinc-100 bg-zinc-50/50 text-[11px] text-zinc-400 pb-safe">
            데일리 로그에서 개별 수정·삭제하면 그날 1개만 바뀌며, 전체 규칙
            변경은 여기서 관리할 수 있습니다.
          </div>
        </div>
      </div>

      {/* Create new rule modal */}
      <RecurrenceConfigModal
        isOpen={creating}
        title="새 반복 루틴"
        anchorDateKey={todayKey}
        showContentEditor
        confirmLabel="루틴 추가"
        onConfirm={async ({ content, priority, rule }) => {
          await onCreateRule({
            anchorDateKey: todayKey,
            content,
            priority,
            rule,
          });
        }}
        onClose={() => setCreating(false)}
      />

      {/* Edit existing rule modal */}
      <RecurrenceConfigModal
        isOpen={Boolean(editingRule)}
        title="반복 규칙 편집"
        anchorDateKey={editingRule?.recurrenceRule.startDateKey ?? todayKey}
        initialRule={editingRule?.recurrenceRule ?? null}
        showContentEditor
        initialContent={editingRule?.content ?? ''}
        initialPriority={Boolean(editingRule?.priority)}
        confirmLabel="규칙 저장"
        onConfirm={async ({ content, priority, rule }) => {
          if (!editingRule) return;
          await onUpdateRule(editingRule.id, { content, priority, rule });
        }}
        onClose={() => setEditingRuleId(null)}
      />

      {/* Import recurring series from Google Calendar */}
      {isCalendarConfigured && (
        <CalendarImportModal
          isOpen={importingFromCalendar}
          entries={entries}
          existingRules={rules}
          isCalendarSyncing={isCalendarSyncing}
          onRefreshCalendar={onRefreshCalendar}
          onConvert={onConvertCalendarSeries}
          onClose={() => setImportingFromCalendar(false)}
        />
      )}
    </>
  );
}
