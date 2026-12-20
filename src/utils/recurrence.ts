import {
  addDays,
  differenceInCalendarWeeks,
  format,
  getDate,
  getDay,
  getDaysInMonth,
  startOfWeek,
} from 'date-fns';
import type {
  JournalEntry,
  RecurrenceFrequency,
  RecurrenceRuleConfig,
  RecurrenceRuleEntry,
} from '../types/journal';

export const RECURRENCE_RULE_DATE_KEY = '__recurrence__';
export const RECURRENCE_HORIZON_DAYS = 31;

/** Korean weekday ordering Mon(1) -> Sun(0) for UI & summary display */
export const WEEKDAY_ORDER: Array<{ day: number; label: string }> = [
  { day: 1, label: '월' },
  { day: 2, label: '화' },
  { day: 3, label: '수' },
  { day: 4, label: '목' },
  { day: 5, label: '금' },
  { day: 6, label: '토' },
  { day: 0, label: '일' },
];

const WEEKDAY_LABEL_BY_DAY: Record<number, string> = {
  0: '일',
  1: '월',
  2: '화',
  3: '수',
  4: '목',
  5: '금',
  6: '토',
};

const WEEKDAY_SORT_INDEX: Record<number, number> = {
  1: 0,
  2: 1,
  3: 2,
  4: 3,
  5: 4,
  6: 5,
  0: 6,
};

export function parseLocalDateKey(dateKey: string): Date {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function isValidFullDateKey(value: string | null | undefined): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

export function isRecurrenceRuleDoc(
  entry: JournalEntry
): entry is RecurrenceRuleEntry {
  return Boolean(entry.isRecurrenceRule && entry.recurrenceRule);
}

export function isFutureRecurringTask(
  entry: JournalEntry,
  todayKey: string
): boolean {
  return (
    entry.scope === 'daily' &&
    Boolean(entry.recurrenceRuleId) &&
    entry.dateKey > todayKey
  );
}

export function buildRecurringInstanceId(
  ruleId: string,
  dateKey: string
): string {
  return `${ruleId}__${dateKey}`;
}

export function getHorizonEndDateKey(
  anchorDateKey: string,
  horizonDays = RECURRENCE_HORIZON_DAYS
): string {
  return format(addDays(parseLocalDateKey(anchorDateKey), horizonDays), 'yyyy-MM-dd');
}

export function normalizeWeekdays(weekdays: number[] | undefined, fallbackDay: number): number[] {
  const valid = Array.from(
    new Set(
      (weekdays ?? []).filter(
        (d) => Number.isInteger(d) && d >= 0 && d <= 6
      )
    )
  );
  if (valid.length === 0) {
    return [fallbackDay];
  }
  return valid.sort((a, b) => WEEKDAY_SORT_INDEX[a] - WEEKDAY_SORT_INDEX[b]);
}

export function getDefaultRecurrenceConfig(
  anchorDateKey: string,
  frequency: RecurrenceFrequency = 'daily'
): RecurrenceRuleConfig {
  const date = parseLocalDateKey(anchorDateKey);
  const dayOfWeek = getDay(date);
  const dayOfMonth = getDate(date);
  const lastDay = getDaysInMonth(date);

  return {
    frequency,
    interval: 1,
    weekdays: [dayOfWeek],
    monthDay: dayOfMonth,
    isLastDayOfMonth: dayOfMonth === lastDay && dayOfMonth >= 30 ? false : false,
    startDateKey: anchorDateKey,
    endDateKey: null,
    active: true,
    excludedDateKeys: [],
  };
}

export function sanitizeRecurrenceRuleConfig(
  rule: RecurrenceRuleConfig
): RecurrenceRuleConfig {
  const startDate = parseLocalDateKey(rule.startDateKey);
  const fallbackDay = getDay(startDate);
  const fallbackMonthDay = getDate(startDate);

  const normalizedEnd =
    isValidFullDateKey(rule.endDateKey) && rule.endDateKey >= rule.startDateKey
      ? rule.endDateKey
      : null;

  const excluded = Array.from(
    new Set((rule.excludedDateKeys ?? []).filter(isValidFullDateKey))
  ).sort();

  const interval: 1 | 2 = rule.frequency === 'weekly' && rule.interval === 2 ? 2 : 1;
  const weekdays =
    rule.frequency === 'weekly'
      ? normalizeWeekdays(rule.weekdays, fallbackDay)
      : undefined;
  const isLastDayOfMonth =
    rule.frequency === 'monthly' ? Boolean(rule.isLastDayOfMonth) : undefined;
  const rawMonthDay = rule.monthDay ?? fallbackMonthDay;
  const monthDay =
    rule.frequency === 'monthly' && !isLastDayOfMonth
      ? Math.min(31, Math.max(1, Math.round(rawMonthDay)))
      : undefined;

  const cleaned: RecurrenceRuleConfig = {
    frequency: rule.frequency,
    startDateKey: rule.startDateKey,
    endDateKey: normalizedEnd,
    active: Boolean(rule.active),
    excludedDateKeys: excluded,
  };

  if (rule.frequency === 'weekly') {
    cleaned.interval = interval;
    cleaned.weekdays = weekdays;
  } else if (rule.frequency === 'monthly') {
    cleaned.isLastDayOfMonth = Boolean(isLastDayOfMonth);
    if (!isLastDayOfMonth && monthDay !== undefined) {
      cleaned.monthDay = monthDay;
    }
  }

  return cleaned;
}

export function matchesRecurrenceDate(
  rule: RecurrenceRuleConfig,
  dateKey: string
): boolean {
  if (!isValidFullDateKey(dateKey) || !isValidFullDateKey(rule.startDateKey)) {
    return false;
  }
  if (dateKey < rule.startDateKey) {
    return false;
  }
  if (isValidFullDateKey(rule.endDateKey) && dateKey > rule.endDateKey) {
    return false;
  }
  if (rule.excludedDateKeys?.includes(dateKey)) {
    return false;
  }

  const targetDate = parseLocalDateKey(dateKey);
  const dayOfWeek = getDay(targetDate);

  switch (rule.frequency) {
    case 'daily':
      return true;

    case 'weekdays':
      return dayOfWeek >= 1 && dayOfWeek <= 5;

    case 'weekly': {
      const startDate = parseLocalDateKey(rule.startDateKey);
      const allowedDays = normalizeWeekdays(rule.weekdays, getDay(startDate));
      if (!allowedDays.includes(dayOfWeek)) {
        return false;
      }
      if (rule.interval === 2) {
        // Align on Monday (Korean week start) so selected weekdays in the same week fire together
        const startWeek = startOfWeek(startDate, { weekStartsOn: 1 });
        const targetWeek = startOfWeek(targetDate, { weekStartsOn: 1 });
        const weeksDiff = differenceInCalendarWeeks(targetWeek, startWeek, {
          weekStartsOn: 1,
        });
        return weeksDiff >= 0 && weeksDiff % 2 === 0;
      }
      return true;
    }

    case 'monthly': {
      const targetDay = getDate(targetDate);
      const daysInTargetMonth = getDaysInMonth(targetDate);
      if (rule.isLastDayOfMonth) {
        return targetDay === daysInTargetMonth;
      }
      const startDay = getDate(parseLocalDateKey(rule.startDateKey));
      const desiredDay = Math.min(31, Math.max(1, rule.monthDay ?? startDay));
      const clampedDay = Math.min(desiredDay, daysInTargetMonth);
      return targetDay === clampedDay;
    }

    default:
      return false;
  }
}

export function computeMaterializationDates(
  rule: RecurrenceRuleConfig,
  fromDateKey: string,
  toDateKey: string
): string[] {
  if (!rule.active) return [];
  if (!isValidFullDateKey(fromDateKey) || !isValidFullDateKey(toDateKey)) {
    return [];
  }

  const effectiveStart =
    fromDateKey > rule.startDateKey ? fromDateKey : rule.startDateKey;
  const effectiveEnd =
    isValidFullDateKey(rule.endDateKey) && rule.endDateKey < toDateKey
      ? rule.endDateKey
      : toDateKey;

  if (effectiveStart > effectiveEnd) {
    return [];
  }

  const results: string[] = [];
  let cursor = parseLocalDateKey(effectiveStart);
  const endDate = parseLocalDateKey(effectiveEnd);

  // Safety cap (max 400 days) to prevent runaway loops
  for (let i = 0; i < 400 && cursor <= endDate; i += 1) {
    const key = format(cursor, 'yyyy-MM-dd');
    if (matchesRecurrenceDate(rule, key)) {
      results.push(key);
    }
    cursor = addDays(cursor, 1);
  }

  return results;
}

export function formatRecurrenceSummary(
  rule: RecurrenceRuleConfig,
  options?: { includeEndDate?: boolean }
): string {
  const includeEndDate = options?.includeEndDate ?? true;
  let core = '';

  switch (rule.frequency) {
    case 'daily':
      core = '매일';
      break;
    case 'weekdays':
      core = '평일 (월-금)';
      break;
    case 'weekly': {
      const startDay = getDay(parseLocalDateKey(rule.startDateKey));
      const days = normalizeWeekdays(rule.weekdays, startDay);
      const dayText = days.map((d) => WEEKDAY_LABEL_BY_DAY[d]).join('·');
      const prefix = rule.interval === 2 ? '격주' : '매주';
      core = `${prefix} ${dayText}`;
      break;
    }
    case 'monthly': {
      if (rule.isLastDayOfMonth) {
        core = '매월 말일';
      } else {
        const startDay = getDate(parseLocalDateKey(rule.startDateKey));
        const dayNum = Math.min(31, Math.max(1, rule.monthDay ?? startDay));
        core = `매월 ${dayNum}일`;
      }
      break;
    }
  }

  if (includeEndDate && isValidFullDateKey(rule.endDateKey)) {
    const endFormatted = rule.endDateKey.replace(/-/g, '.');
    return `${core} · ${endFormatted}까지`;
  }

  return core;
}

export function sortRecurrenceRules(
  rules: RecurrenceRuleEntry[]
): RecurrenceRuleEntry[] {
  return [...rules].sort((a, b) => {
    if (a.recurrenceRule.active !== b.recurrenceRule.active) {
      return a.recurrenceRule.active ? -1 : 1;
    }
    return b.createdAt - a.createdAt;
  });
}
