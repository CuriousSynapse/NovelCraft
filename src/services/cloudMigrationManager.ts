import type { SupabaseClient } from '@supabase/supabase-js';
import type { IAssetRepository } from './storage/assetRepository';
import type { LocalStorageLike } from './workspaceBackupService';
import {
  executeWorkspaceMigration,
  MigrationExecutionMode,
  MigrationExecutionResult,
  MigrationProgressEvent,
  MigrationTargetItem,
} from './cloudMigrationService';
import { ISyncStateStore, MigrationStateRecord, syncStateStore } from './syncStateStore';

export interface BackgroundMigrationSnapshot {
  userId: string | null;
  isRunning: boolean;
  mode: MigrationExecutionMode | null;
  progress: MigrationProgressEvent | null;
  result: MigrationExecutionResult | null;
  persistedState: MigrationStateRecord | null;
  error: string | null;
  startedAt: number | null;
  finishedAt: number | null;
}

export type BackgroundMigrationListener = (state: BackgroundMigrationSnapshot) => void;

export interface StartBackgroundMigrationParams {
  userId: string;
  mode: MigrationExecutionMode;
  reuseExistingSnapshot?: boolean;
  targetItems?: MigrationTargetItem[];
  repo?: IAssetRepository;
  syncStore?: ISyncStateStore;
  storage?: LocalStorageLike | null;
  client?: SupabaseClient;
  retryBaseDelayMs?: number;
  inlinePayloadSoftLimitBytes?: number;
}

/**
 * Singleton background migration controller decoupled from modal mount lifecycle:
 * - Closing the migration modal NEVER cancels or interrupts an active migration job.
 * - Prevents duplicate concurrent migration jobs for the same or any active run.
 * - Persists failure details and results in `sync_meta` so they survive modal close & page refresh.
 */
export class CloudMigrationManager {
  private state: BackgroundMigrationSnapshot = {
    userId: null,
    isRunning: false,
    mode: null,
    progress: null,
    result: null,
    persistedState: null,
    error: null,
    startedAt: null,
    finishedAt: null,
  };

  private activePromise: Promise<MigrationExecutionResult> | null = null;
  private listeners = new Set<BackgroundMigrationListener>();
  private onWorkspaceUpdatedCallback: (() => Promise<void> | void) | null = null;
  private onMigrationSettledCallback:
    | ((result: MigrationExecutionResult | null, error: string | null) => Promise<void> | void)
    | null = null;

  getState(): BackgroundMigrationSnapshot {
    return this.state;
  }

  subscribe(listener: BackgroundMigrationListener): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => {
      this.listeners.delete(listener);
    };
  }

  setCallbacks(callbacks: {
    onWorkspaceUpdated?: (() => Promise<void> | void) | null;
    onMigrationSettled?:
      | ((result: MigrationExecutionResult | null, error: string | null) => Promise<void> | void)
      | null;
  }): void {
    if (callbacks.onWorkspaceUpdated !== undefined) {
      this.onWorkspaceUpdatedCallback = callbacks.onWorkspaceUpdated;
    }
    if (callbacks.onMigrationSettled !== undefined) {
      this.onMigrationSettledCallback = callbacks.onMigrationSettled;
    }
  }

  private emit(patch: Partial<BackgroundMigrationSnapshot>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) {
      try {
        listener(this.state);
      } catch (err) {
        console.error('[NovelCraft MigrationManager] Listener error:', err);
      }
    }
  }

  /**
   * Restores any persisted migration state / failure details from IndexedDB `sync_meta`
   * (e.g. after closing the modal or refreshing the browser) without interrupting an active run.
   */
  async hydratePersistedState(
    userId: string,
    store: ISyncStateStore = syncStateStore
  ): Promise<BackgroundMigrationSnapshot> {
    if (this.state.isRunning && this.state.userId === userId) {
      return this.state;
    }

    const persisted = await store.getMigrationState(userId);
    if (!persisted) {
      if (this.state.userId !== userId && !this.state.isRunning) {
        this.emit({
          userId,
          mode: null,
          progress: null,
          result: null,
          persistedState: null,
          error: null,
          startedAt: null,
          finishedAt: null,
        });
      }
      return this.state;
    }

    const restoredResult =
      persisted.lastResult && typeof persisted.lastResult === 'object'
        ? (persisted.lastResult as MigrationExecutionResult)
        : null;

    this.emit({
      userId,
      mode: persisted.mode,
      persistedState: persisted,
      result: restoredResult,
      error: persisted.status === 'partial_failure' && !restoredResult ? persisted.lastError : null,
    });
    return this.state;
  }

  /**
   * Starts a background migration job if one is not already running.
   * Calling `startMigration` while a job is already in flight returns the existing
   * promise instead of launching a duplicate concurrent job.
   */
  startMigration(params: StartBackgroundMigrationParams): Promise<MigrationExecutionResult> {
    if (this.state.isRunning && this.activePromise) {
      return this.activePromise;
    }

    const store = params.syncStore || syncStateStore;
    const startedAt = Date.now();

    this.emit({
      userId: params.userId,
      isRunning: true,
      mode: params.mode,
      progress: {
        phase: 'snapshot',
        percent: 2,
        message: 'Preparing cloud workspace migration...',
      },
      result: null,
      error: null,
      startedAt,
      finishedAt: null,
    });

    const runPromise = (async (): Promise<MigrationExecutionResult> => {
      try {
        const res = await executeWorkspaceMigration({
          userId: params.userId,
          mode: params.mode,
          reuseExistingSnapshot: params.reuseExistingSnapshot,
          targetItems: params.targetItems,
          repo: params.repo,
          syncStore: store,
          storage: params.storage,
          client: params.client,
          retryBaseDelayMs: params.retryBaseDelayMs,
          inlinePayloadSoftLimitBytes: params.inlinePayloadSoftLimitBytes,
          onProgress: (ev) => {
            this.emit({ progress: ev });
          },
        });

        const persisted = await store.getMigrationState(params.userId).catch(() => null);
        this.emit({
          isRunning: false,
          result: res,
          persistedState: persisted,
          error: null,
          finishedAt: Date.now(),
        });

        if (res.downloadedRecords > 0 || res.downloadedBlobs > 0) {
          await this.onWorkspaceUpdatedCallback?.();
        }
        await this.onMigrationSettledCallback?.(res, null);

        return res;
      } catch (err: any) {
        const errMsg =
          err?.message || 'Migration failed unexpectedly. Your local workspace is intact.';
        const persisted = await store.getMigrationState(params.userId).catch(() => null);
        this.emit({
          isRunning: false,
          persistedState: persisted,
          error: errMsg,
          finishedAt: Date.now(),
        });
        await this.onMigrationSettledCallback?.(null, errMsg);
        throw err;
      } finally {
        this.activePromise = null;
      }
    })();

    this.activePromise = runPromise;
    return runPromise;
  }

  /**
   * Resets local in-memory state on sign-out (only when no job is actively running).
   */
  resetForSignedOut(): void {
    if (this.state.isRunning) return;
    this.emit({
      userId: null,
      isRunning: false,
      mode: null,
      progress: null,
      result: null,
      persistedState: null,
      error: null,
      startedAt: null,
      finishedAt: null,
    });
  }
}

export const cloudMigrationManager = new CloudMigrationManager();
