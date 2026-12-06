export interface CalendarSyncQueueHandlers {
  onUpsert: (entryId: string) => Promise<void>;
  onDelete: (
    entryId: string,
    fallbackGoogleEventId: string | null
  ) => Promise<void>;
}

interface EntryQueueState {
  running: boolean;
  pendingUpsert: boolean;
  pendingDelete: { fallbackGoogleEventId: string | null } | null;
  idleResolvers: Array<() => void>;
}

/**
 * Per-entry serialized & coalescing queue for outbound Google Calendar mutations.
 *
 * Guarantees:
 * - At most one outbound Google Calendar API request runs at a time per `entryId`.
 * - Repeated rapid edits for the same `entryId` coalesce into a single follow-up
 *   `onUpsert` that reads the latest entry state (including any `googleEventId`
 *   returned by the in-flight request).
 * - A delete / type-change-away-from-event cancels any pending `upsert` and waits
 *   for an in-flight `upsert` to finish so it can delete the newly created remote ID.
 * - Exposes a monotonic `epoch` and `waitForAllIdle()` so inbound sync never races
 *   against outbound mutations or applies stale snapshots.
 */
export class CalendarSyncQueue {
  private readonly states = new Map<string, EntryQueueState>();
  private readonly globalIdleResolvers: Array<() => void> = [];
  private epoch = 0;
  private handlers: CalendarSyncQueueHandlers;

  constructor(handlers: CalendarSyncQueueHandlers) {
    this.handlers = handlers;
  }

  setHandlers(handlers: CalendarSyncQueueHandlers): void {
    this.handlers = handlers;
  }

  getEpoch(): number {
    return this.epoch;
  }

  hasInFlight(entryId: string): boolean {
    const state = this.states.get(entryId);
    return Boolean(
      state && (state.running || state.pendingUpsert || state.pendingDelete)
    );
  }

  hasAnyInFlight(): boolean {
    return this.states.size > 0;
  }

  waitForEntry(entryId: string): Promise<void> {
    const state = this.states.get(entryId);
    if (!state) return Promise.resolve();
    return new Promise<void>((resolve) => {
      state.idleResolvers.push(resolve);
    });
  }

  waitForAllIdle(): Promise<void> {
    if (this.states.size === 0) return Promise.resolve();
    return new Promise<void>((resolve) => {
      this.globalIdleResolvers.push(resolve);
    });
  }

  enqueueUpsert(entryId: string): Promise<void> {
    this.epoch += 1;
    const state = this.getOrCreateState(entryId);
    state.pendingDelete = null;
    state.pendingUpsert = true;

    if (!state.running) {
      void this.drain(entryId, state);
    }

    return this.waitForEntry(entryId);
  }

  enqueueDelete(
    entryId: string,
    fallbackGoogleEventId: string | null
  ): Promise<void> {
    this.epoch += 1;
    const state = this.getOrCreateState(entryId);
    state.pendingUpsert = false;
    state.pendingDelete = { fallbackGoogleEventId };

    if (!state.running) {
      void this.drain(entryId, state);
    }

    return this.waitForEntry(entryId);
  }

  private getOrCreateState(entryId: string): EntryQueueState {
    let state = this.states.get(entryId);
    if (!state) {
      state = {
        running: false,
        pendingUpsert: false,
        pendingDelete: null,
        idleResolvers: [],
      };
      this.states.set(entryId, state);
    }
    return state;
  }

  private async drain(entryId: string, state: EntryQueueState): Promise<void> {
    state.running = true;

    try {
      while (state.pendingUpsert || state.pendingDelete) {
        if (state.pendingDelete) {
          const { fallbackGoogleEventId } = state.pendingDelete;
          state.pendingDelete = null;
          try {
            await this.handlers.onDelete(entryId, fallbackGoogleEventId);
          } catch (err) {
            console.error('Queued calendar delete handler failed:', err);
          }
        } else if (state.pendingUpsert) {
          state.pendingUpsert = false;
          try {
            await this.handlers.onUpsert(entryId);
          } catch (err) {
            console.error('Queued calendar upsert handler failed:', err);
          }
        }
      }
    } finally {
      state.running = false;
      this.epoch += 1;

      if (state.pendingUpsert || state.pendingDelete) {
        void this.drain(entryId, state);
        return;
      }

      this.states.delete(entryId);
      const entryResolvers = state.idleResolvers.splice(0);
      for (const resolve of entryResolvers) {
        resolve();
      }

      if (this.states.size === 0 && this.globalIdleResolvers.length > 0) {
        const globalResolvers = this.globalIdleResolvers.splice(0);
        for (const resolve of globalResolvers) {
          resolve();
        }
      }
    }
  }
}
