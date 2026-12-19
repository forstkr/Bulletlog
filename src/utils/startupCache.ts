import type { JournalEntry } from '../types/journal';

const AUTH_EMAIL_KEY = 'bulletlog_startup_auth_email_v1';
const ENTRIES_CACHE_KEY = 'bulletlog_startup_entries_v1';

interface CachedEntriesPayload {
  email: string;
  savedAt: number;
  entries: JournalEntry[];
}

function normalizeEmail(email: string | null | undefined): string | null {
  if (!email) return null;
  const trimmed = email.trim().toLowerCase();
  return trimmed.length > 0 ? trimmed : null;
}

function isValidCachedEntry(candidate: unknown): candidate is JournalEntry {
  if (!candidate || typeof candidate !== 'object') return false;
  const item = candidate as Record<string, unknown>;
  return (
    typeof item.id === 'string' &&
    (item.scope === 'future' ||
      item.scope === 'monthly' ||
      item.scope === 'daily') &&
    typeof item.dateKey === 'string' &&
    (item.type === 'task' || item.type === 'event' || item.type === 'note') &&
    typeof item.status === 'string' &&
    typeof item.content === 'string' &&
    typeof item.order === 'number' &&
    typeof item.createdAt === 'number' &&
    typeof item.updatedAt === 'number'
  );
}

export function readCachedAuthEmail(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return normalizeEmail(window.localStorage.getItem(AUTH_EMAIL_KEY));
  } catch {
    return null;
  }
}

export function writeCachedAuthEmail(email: string | null | undefined): void {
  if (typeof window === 'undefined') return;
  const normalized = normalizeEmail(email);
  try {
    if (normalized) {
      window.localStorage.setItem(AUTH_EMAIL_KEY, normalized);
    } else {
      window.localStorage.removeItem(AUTH_EMAIL_KEY);
    }
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

export function readCachedEntries(
  expectedEmail: string | null | undefined
): JournalEntry[] | null {
  if (typeof window === 'undefined') return null;
  const normalizedExpected = normalizeEmail(expectedEmail);
  if (!normalizedExpected) return null;

  try {
    const raw = window.localStorage.getItem(ENTRIES_CACHE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const payload = parsed as Partial<CachedEntriesPayload>;
    if (
      normalizeEmail(payload.email) !== normalizedExpected ||
      !Array.isArray(payload.entries)
    ) {
      return null;
    }
    return payload.entries.filter(isValidCachedEntry);
  } catch {
    return null;
  }
}

export function writeCachedEntries(
  email: string | null | undefined,
  entries: JournalEntry[]
): void {
  if (typeof window === 'undefined') return;
  const normalized = normalizeEmail(email);
  if (!normalized) return;

  try {
    const payload: CachedEntriesPayload = {
      email: normalized,
      savedAt: Date.now(),
      entries,
    };
    window.localStorage.setItem(ENTRIES_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

export function clearStartupCache(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(AUTH_EMAIL_KEY);
    window.localStorage.removeItem(ENTRIES_CACHE_KEY);
  } catch {
    // Ignore storage access errors
  }
}
