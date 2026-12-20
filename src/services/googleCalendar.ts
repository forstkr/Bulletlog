import {
  addDays,
  addMonths,
  endOfMonth,
  startOfMonth,
  subDays,
  subMonths,
} from 'date-fns';
import { auth } from '../config/firebase';
import type { JournalEntry } from '../types/journal';

const GCAL_SCRIPT_URL = (import.meta.env.VITE_GCAL_SCRIPT_URL ?? '').trim();

export class CalendarAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CalendarAuthError';
  }
}

export class CalendarSeriesDeleteUnsupportedError extends Error {
  constructor(message = 'Apps Script에 반복 일정 삭제(deleteSeries) 업데이트가 필요합니다.') {
    super(message);
    this.name = 'CalendarSeriesDeleteUnsupportedError';
  }
}

export interface GoogleCalendarEventResult {
  googleEventId: string;
  googleUpdatedAt: string;
}

export interface ParsedGoogleCalendarEvent {
  googleEventId: string;
  googleUpdatedAt: string | null;
  dateKey: string; // 'YYYY-MM-DD'
  eventTime: string | null; // 'HH:mm' or null for all-day
  content: string;
}

interface AppsScriptBaseResponse {
  ok: boolean;
  error?: string;
}

interface AppsScriptEventItem {
  id?: string;
  title?: string;
  dateKey?: string;
  eventTime?: string | null;
  updatedAt?: string | null;
}

interface AppsScriptListResponse extends AppsScriptBaseResponse {
  events?: AppsScriptEventItem[];
}

interface AppsScriptMutateResponse extends AppsScriptBaseResponse {
  id?: string;
  updatedAt?: string;
}

interface AppsScriptDeleteSeriesResponse extends AppsScriptBaseResponse {
  deletedSeries?: boolean;
}

type AppsScriptPayload =
  | {
      idToken: string;
      action: 'list';
      timeMin: string;
      timeMax: string;
    }
  | {
      idToken: string;
      action: 'create';
      title: string;
      dateKey: string;
      eventTime: string | null;
    }
  | {
      idToken: string;
      action: 'update';
      googleEventId: string;
      title: string;
      dateKey: string;
      eventTime: string | null;
    }
  | {
      idToken: string;
      action: 'delete';
      googleEventId: string;
    }
  | {
      idToken: string;
      action: 'deleteSeries';
      seriesBaseId: string;
      sampleGoogleEventId: string | null;
    };

export function isFullDateKey(dateKey: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(dateKey);
}

function normalizeEventTime(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const match = trimmed.match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  if (!match) return null;
  return `${match[1].padStart(2, '0')}:${match[2]}`;
}

/**
 * Google Calendar bidirectional sync client via Google Apps Script Web App.
 * Uses Firebase ID Token in POST body with `text/plain;charset=utf-8` to avoid CORS preflight.
 */
export class GoogleCalendarService {
  isConfigured(): boolean {
    return Boolean(GCAL_SCRIPT_URL);
  }

  private async getIdToken(): Promise<string> {
    const currentUser = auth?.currentUser;
    if (!currentUser) {
      throw new CalendarAuthError('로그인이 필요합니다.');
    }
    try {
      const idToken = await currentUser.getIdToken();
      if (!idToken) {
        throw new CalendarAuthError('Firebase ID 토큰을 가져올 수 없습니다.');
      }
      return idToken;
    } catch (err) {
      if (err instanceof CalendarAuthError) throw err;
      throw new CalendarAuthError('인증 토큰 갱신에 실패했습니다.');
    }
  }

  private async postAction<T extends AppsScriptBaseResponse>(
    payload: AppsScriptPayload
  ): Promise<T> {
    if (!GCAL_SCRIPT_URL) {
      throw new Error('VITE_GCAL_SCRIPT_URL 환경변수가 설정되지 않았습니다.');
    }

    // IMPORTANT: Keep Content-Type as text/plain;charset=utf-8 to bypass CORS OPTIONS preflight on Apps Script
    const response = await fetch(GCAL_SCRIPT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new Error(`캘린더 중계 서버 오류 (${response.status}): ${detail}`);
    }

    const data = (await response.json()) as T;
    if (!data || !data.ok) {
      const msg = data?.error || '구글 캘린더 요청 처리에 실패했습니다.';
      if (
        msg.toLowerCase().includes('unauthorized') ||
        msg.toLowerCase().includes('invalid token') ||
        msg.toLowerCase().includes('auth')
      ) {
        throw new CalendarAuthError(msg);
      }
      throw new Error(msg);
    }

    return data;
  }

  /**
   * Inbound: Fetch events from Google Calendar within ±2 months of current month.
   */
  async listRecentEvents(
    referenceDate = new Date()
  ): Promise<ParsedGoogleCalendarEvent[]> {
    const idToken = await this.getIdToken();
    const timeMin = subDays(
      startOfMonth(subMonths(referenceDate, 2)),
      1
    ).toISOString();
    const timeMax = addDays(
      endOfMonth(addMonths(referenceDate, 2)),
      1
    ).toISOString();

    const data = await this.postAction<AppsScriptListResponse>({
      idToken,
      action: 'list',
      timeMin,
      timeMax,
    });

    const parsedEvents: ParsedGoogleCalendarEvent[] = [];
    for (const item of data.events ?? []) {
      if (!item || typeof item.id !== 'string' || !item.id.trim()) continue;
      if (typeof item.dateKey !== 'string' || !isFullDateKey(item.dateKey)) {
        continue;
      }

      parsedEvents.push({
        googleEventId: item.id,
        googleUpdatedAt:
          typeof item.updatedAt === 'string' && item.updatedAt.trim()
            ? item.updatedAt
            : null,
        dateKey: item.dateKey,
        eventTime: normalizeEventTime(item.eventTime),
        content:
          typeof item.title === 'string' && item.title.trim()
            ? item.title.trim()
            : '(제목 없음)',
      });
    }

    return parsedEvents;
  }

  /**
   * Outbound: Create a Google Calendar event for a ○ event entry.
   */
  async createEvent(entry: JournalEntry): Promise<GoogleCalendarEventResult> {
    if (entry.type !== 'event' || !isFullDateKey(entry.dateKey)) {
      throw new Error(
        '특정 날짜가 지정된 일정(○)만 구글 캘린더에 등록할 수 있습니다.'
      );
    }

    const idToken = await this.getIdToken();
    const data = await this.postAction<AppsScriptMutateResponse>({
      idToken,
      action: 'create',
      title: entry.content,
      dateKey: entry.dateKey,
      eventTime: entry.eventTime || null,
    });

    if (!data.id) {
      throw new Error('구글 캘린더 응답에 이벤트 ID가 없습니다.');
    }

    return {
      googleEventId: data.id,
      googleUpdatedAt: data.updatedAt ?? new Date().toISOString(),
    };
  }

  /**
   * Outbound: Update an existing Google Calendar event when edited.
   */
  async updateEvent(entry: JournalEntry): Promise<GoogleCalendarEventResult> {
    if (
      !entry.googleEventId ||
      entry.type !== 'event' ||
      !isFullDateKey(entry.dateKey)
    ) {
      throw new Error('구글 캘린더와 연결된 일정(○)만 수정할 수 있습니다.');
    }

    const idToken = await this.getIdToken();
    const data = await this.postAction<AppsScriptMutateResponse>({
      idToken,
      action: 'update',
      googleEventId: entry.googleEventId,
      title: entry.content,
      dateKey: entry.dateKey,
      eventTime: entry.eventTime || null,
    });

    return {
      googleEventId: data.id ?? entry.googleEventId,
      googleUpdatedAt: data.updatedAt ?? new Date().toISOString(),
    };
  }

  /**
   * Outbound: Delete a Google Calendar event when removed from Bulletlog.
   */
  async deleteEvent(googleEventId: string): Promise<void> {
    if (!googleEventId) return;

    const idToken = await this.getIdToken();
    await this.postAction<AppsScriptBaseResponse>({
      idToken,
      action: 'delete',
      googleEventId,
    });
  }

  /**
   * Outbound: Delete an entire Google Calendar recurring event series via Apps Script.
   * Throws CalendarSeriesDeleteUnsupportedError if the deployed Apps Script does not yet support `deleteSeries`.
   */
  async deleteEventSeries(
    seriesBaseId: string,
    sampleGoogleEventId: string | null
  ): Promise<{ deletedSeries: boolean }> {
    if (!seriesBaseId) return { deletedSeries: false };

    const idToken = await this.getIdToken();
    try {
      const data = await this.postAction<AppsScriptDeleteSeriesResponse>({
        idToken,
        action: 'deleteSeries',
        seriesBaseId,
        sampleGoogleEventId,
      });
      return { deletedSeries: Boolean(data.deletedSeries) };
    } catch (err) {
      if (
        err instanceof Error &&
        err.message.toLowerCase().includes('unknown action')
      ) {
        throw new CalendarSeriesDeleteUnsupportedError();
      }
      throw err;
    }
  }
}

export const googleCalendarService = new GoogleCalendarService();
