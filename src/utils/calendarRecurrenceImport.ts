import {
  differenceInCalendarDays,
  differenceInCalendarWeeks,
  getDate,
  getDay,
  getDaysInMonth,
  startOfWeek,
} from 'date-fns';
import type {
  JournalEntry,
  RecurrenceRuleConfig,
  RecurrenceRuleEntry,
} from '../types/journal';
import {
  normalizeWeekdays,
  parseLocalDateKey,
  sanitizeRecurrenceRuleConfig,
} from './recurrence';

export interface DetectedCalendarSeries {
  seriesBaseId: string;
  sampleGoogleEventId: string;
  title: string;
  dateKeys: string[];
  entryIds: string[];
  googleEventIds: string[];
  inferredRule: RecurrenceRuleConfig;
  alreadyHasRoutine: boolean;
}

const RECURRING_ID_PATTERN = /^(.+)_(\d{4}-\d{2}-\d{2})$/;

export function normalizeRawGoogleId(rawId: string): string {
  return rawId.trim().replace(/@google\.com$/i, '');
}

/**
 * Extracts the series base ID from an Apps Script recurring event ID (`<baseId>_YYYY-MM-DD`).
 * Returns null for non-recurring single events.
 */
export function extractRecurringSeriesBaseId(
  googleEventId: string | null | undefined
): string | null {
  if (!googleEventId) return null;
  const norm = normalizeRawGoogleId(googleEventId);
  const match = norm.match(RECURRING_ID_PATTERN);
  return match ? match[1] : null;
}

function chooseStartDateKey(
  sortedDateKeys: string[],
  todayKey: string,
  preserveBiweeklyAnchor: boolean
): string {
  const firstUpcoming = sortedDateKeys.find((d) => d >= todayKey);
  if (firstUpcoming) return firstUpcoming;
  if (preserveBiweeklyAnchor && sortedDateKeys.length > 0) {
    return sortedDateKeys[sortedDateKeys.length - 1];
  }
  return todayKey;
}

/**
 * Infers a RecurrenceRuleConfig (daily / weekdays / weekly / biweekly / monthly)
 * from a sorted list of occurrence dateKeys.
 */
export function inferRecurrenceFromDates(
  rawDateKeys: string[],
  todayKey: string
): RecurrenceRuleConfig {
  const dateKeys = Array.from(new Set(rawDateKeys)).sort();
  if (dateKeys.length === 0) {
    return sanitizeRecurrenceRuleConfig({
      frequency: 'weekly',
      interval: 1,
      weekdays: [getDay(parseLocalDateKey(todayKey))],
      startDateKey: todayKey,
      endDateKey: null,
      active: true,
    });
  }

  const dates = dateKeys.map(parseLocalDateKey);
  const diffs: number[] = [];
  for (let i = 1; i < dates.length; i += 1) {
    diffs.push(differenceInCalendarDays(dates[i], dates[i - 1]));
  }

  // 1. Daily: consecutive 1-day spacing (>= 3 occurrences)
  if (dateKeys.length >= 3 && diffs.every((d) => d === 1)) {
    return sanitizeRecurrenceRuleConfig({
      frequency: 'daily',
      startDateKey: chooseStartDateKey(dateKeys, todayKey, false),
      endDateKey: null,
      active: true,
    });
  }

  // 2. Weekdays (Mon-Fri): only weekdays present and gaps are strictly 1 or 3 (Fri -> Mon)
  const weekdaysSet = new Set(dates.map((d) => getDay(d)));
  const allWeekdaysOnly = Array.from(weekdaysSet).every(
    (day) => day >= 1 && day <= 5
  );
  if (
    dateKeys.length >= 4 &&
    allWeekdaysOnly &&
    weekdaysSet.size >= 4 &&
    diffs.every((d) => d === 1 || d === 3)
  ) {
    return sanitizeRecurrenceRuleConfig({
      frequency: 'weekdays',
      startDateKey: chooseStartDateKey(dateKeys, todayKey, false),
      endDateKey: null,
      active: true,
    });
  }

  // 3. Monthly: distinct months (>= 2 occurrences in different months, avg gap >= 27 days)
  const monthKeys = new Set(dateKeys.map((d) => d.slice(0, 7)));
  if (
    dateKeys.length >= 2 &&
    monthKeys.size === dateKeys.length &&
    diffs.every((d) => d >= 27 && d <= 32)
  ) {
    const allLastDay = dates.every((d) => getDate(d) === getDaysInMonth(d));
    const dayNumbers = dates.map((d) => getDate(d));
    const maxDay = Math.max(...dayNumbers);
    const hasShortMonthLastDay = dates.some(
      (d) => getDaysInMonth(d) < 31 && getDate(d) === getDaysInMonth(d)
    );

    // If every occurrence lands on the month's last day AND day numbers vary (e.g. 30, 31, 28),
    // treat as last day of month.
    if (allLastDay && new Set(dayNumbers).size > 1 && hasShortMonthLastDay) {
      return sanitizeRecurrenceRuleConfig({
        frequency: 'monthly',
        isLastDayOfMonth: true,
        startDateKey: chooseStartDateKey(dateKeys, todayKey, false),
        endDateKey: null,
        active: true,
      });
    }

    // Check if every occurrence matches min(maxDay, daysInMonth)
    const matchesSpecificDay = dates.every(
      (d) => getDate(d) === Math.min(maxDay, getDaysInMonth(d))
    );
    if (matchesSpecificDay) {
      return sanitizeRecurrenceRuleConfig({
        frequency: 'monthly',
        monthDay: maxDay,
        isLastDayOfMonth: false,
        startDateKey: chooseStartDateKey(dateKeys, todayKey, false),
        endDateKey: null,
        active: true,
      });
    }
  }

  // 4. Weekly / Biweekly: check Monday-aligned week gaps
  const anchorWeek = startOfWeek(dates[0], { weekStartsOn: 1 });
  const activeWeekIndices = Array.from(
    new Set(
      dates.map((d) =>
        differenceInCalendarWeeks(
          startOfWeek(d, { weekStartsOn: 1 }),
          anchorWeek,
          { weekStartsOn: 1 }
        )
      )
    )
  ).sort((a, b) => a - b);

  const weekGaps: number[] = [];
  for (let i = 1; i < activeWeekIndices.length; i += 1) {
    weekGaps.push(activeWeekIndices[i] - activeWeekIndices[i - 1]);
  }

  const sortedWeekdays = normalizeWeekdays(
    Array.from(weekdaysSet),
    getDay(dates[0])
  );

  if (weekGaps.length >= 1 && weekGaps.every((g) => g === 2)) {
    return sanitizeRecurrenceRuleConfig({
      frequency: 'weekly',
      interval: 2,
      weekdays: sortedWeekdays,
      // Anchor on an actual series occurrence so biweekly parity matches the calendar
      startDateKey: chooseStartDateKey(dateKeys, todayKey, true),
      endDateKey: null,
      active: true,
    });
  }

  return sanitizeRecurrenceRuleConfig({
    frequency: 'weekly',
    interval: 1,
    weekdays: sortedWeekdays,
    startDateKey: chooseStartDateKey(dateKeys, todayKey, false),
    endDateKey: null,
    active: true,
  });
}

/**
 * Groups synced Google Calendar recurring event entries from Bulletlog into
 * candidate series with inferred recurrence rules.
 */
export function detectCalendarRecurringSeries(
  entries: JournalEntry[],
  existingRules: RecurrenceRuleEntry[],
  todayKey: string
): DetectedCalendarSeries[] {
  const activeRuleTitles = new Set(
    existingRules.map((r) => r.content.trim().toLowerCase())
  );

  const seriesMap = new Map<string, JournalEntry[]>();

  for (const entry of entries) {
    if (entry.scope !== 'daily' || entry.type !== 'event') continue;
    if (!entry.googleEventId) continue;

    const baseId = extractRecurringSeriesBaseId(entry.googleEventId);
    if (!baseId) continue;

    const list = seriesMap.get(baseId) ?? [];
    list.push(entry);
    seriesMap.set(baseId, list);
  }

  const detected: DetectedCalendarSeries[] = [];

  for (const [seriesBaseId, group] of seriesMap.entries()) {
    const sortedGroup = [...group].sort((a, b) =>
      a.dateKey.localeCompare(b.dateKey)
    );
    const latest = sortedGroup[sortedGroup.length - 1];
    const dateKeys = Array.from(new Set(sortedGroup.map((e) => e.dateKey))).sort();
    const title = latest.content.trim();
    if (!title) continue;

    // Pick a sample event ID (prefer an upcoming one if present)
    const sampleEntry =
      sortedGroup.find((e) => e.dateKey >= todayKey) ?? latest;

    const inferredRule = inferRecurrenceFromDates(dateKeys, todayKey);

    detected.push({
      seriesBaseId,
      sampleGoogleEventId: sampleEntry.googleEventId!,
      title,
      dateKeys,
      entryIds: sortedGroup.map((e) => e.id),
      googleEventIds: sortedGroup
        .map((e) => e.googleEventId)
        .filter((id): id is string => Boolean(id)),
      inferredRule,
      alreadyHasRoutine: activeRuleTitles.has(title.toLowerCase()),
    });
  }

  return detected.sort((a, b) => {
    if (a.alreadyHasRoutine !== b.alreadyHasRoutine) {
      return a.alreadyHasRoutine ? 1 : -1;
    }
    if (b.dateKeys.length !== a.dateKeys.length) {
      return b.dateKeys.length - a.dateKeys.length;
    }
    return a.title.localeCompare(b.title, 'ko');
  });
}
