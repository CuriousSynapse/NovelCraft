import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  BackgroundAsset,
  BookRecord,
  CharacterAsset,
  CustomFontAsset,
  DiaryEntry,
  ImportedSourceRecord,
  ImportedStoryRecord,
  InteractionAsset,
  MapLocationRecord,
  MapMarkerRecord,
  SceneConfig,
  WorldMapRecord,
} from '../types/vn';
import { assetRepository, IAssetRepository } from './storage/assetRepository';
import type { LocalStorageLike } from './workspaceBackupService';
import { deleteDiaryEntryRecord, getAllDiaryEntries, saveDiaryEntryRecord } from './diaryService';
import { CUSTOM_FONTS_FALLBACK_SETTING_KEY, listCustomFonts } from './customFontService';
import {
  deleteInteractionAsset,
  listAllInteractionAssets,
  saveInteractionAssetRecord,
} from './interactionAssetService';
import {
  deleteMapLocationRecordOnly,
  deleteMapMarkerRecordOnly,
  deleteWorldMapRecordOnly,
  getMapLocationById,
  getMapMarkerById,
  getWorldMapById,
  saveMapLocationRecord,
  saveMapMarkerRecord,
  saveWorldMapRecord,
} from './worldMapService';
import {
  isLocalStorageKeySyncable,
  isSettingKeySyncable,
  mergeRemoteBookPreservingLocalSecrets,
  mergeRemoteSettingPreservingLocalSecrets,
  sanitizeBookForCloud,
  sanitizeSettingForCloud,
} from './syncSecretSanitizer';
import {
  ALL_CLOUD_SYNC_ENTITY_TYPES,
  CloudEntityRow,
  CloudSyncEntityType,
  cloudSyncRepository,
  computeCanonicalContentHash,
} from './cloudSyncRepository';
import { cloudStorageService } from './cloudStorageService';
import {
  AccountSyncMetaRecord,
  ISyncStateStore,
  makeAccountMetaKey,
  makeConflictId,
  makeEntityMetaKey,
  makeQueueKey,
  SyncConflictRecord,
  SyncQueueItem,
  syncStateStore,
  SyncTrackedEntityType,
} from './syncStateStore';
import {
  LocalMutationEvent,
  runWithSyncTrackingSuppressed,
  syncMutationBus,
} from './syncChangeTracker';
import {
  collectSyncableLocalPreferences,
  createPreMigrationRecoverySnapshot,
} from './cloudMigrationService';

export type SyncStatusKind =
  | 'local_only'
  | 'needs_migration'
  | 'synced'
  | 'syncing'
  | 'offline'
  | 'pending'
  | 'conflict'
  | 'error';

export type ConflictResolutionStrategy = 'keep_local' | 'keep_remote' | 'keep_both';

export interface CloudSyncStatusSnapshot {
  status: SyncStatusKind;
  userId: string | null;
  isOnline: boolean;
  pendingCount: number;
  conflictCount: number;
  lastSyncAt: string | null;
  lastError: string | null;
  activeMessage: string | null;
}

export interface SyncCycleResult {
  ok: boolean;
  skippedReason?: 'not_signed_in' | 'not_migrated' | 'offline' | 'already_syncing';
  pushedUpserts: number;
  pushedDeletes: number;
  pushedBlobs: number;
  pulledUpserts: number;
  pulledDeletes: number;
  pulledBlobs: number;
  conflictsDetected: number;
  failedItems: Array<{ queueKey: string; error: string }>;
  remoteAppliedCount: number;
  lastSyncAt: string | null;
}

export interface ResolveConflictResult {
  ok: boolean;
  strategy: ConflictResolutionStrategy;
  createdCopyId?: string;
  error?: string;
}

export type SyncStatusListener = (status: CloudSyncStatusSnapshot) => void;

export const DUPLICABLE_CONFLICT_ENTITY_TYPES = new Set<CloudSyncEntityType>([
  'books',
  'stories',
  'imported_sources',
  'characters',
  'backgrounds',
  'scenes',
  'diary_entries',
  'interactions',
  'world_maps',
  'map_locations',
  'map_markers',
]);

export interface CloudSyncEngineOptions {
  repo?: IAssetRepository;
  syncStore?: ISyncStateStore;
  storage?: LocalStorageLike | null;
  clientProvider?: () => SupabaseClient | null;
  isOnlineProvider?: () => boolean;
  debounceMs?: number;
  onRemoteChangesApplied?: () => Promise<void> | void;
}

function resolveStorage(storage?: LocalStorageLike | null): LocalStorageLike | null {
  if (storage !== undefined) return storage;
  if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  if (typeof globalThis !== 'undefined' && (globalThis as any).localStorage) {
    return (globalThis as any).localStorage as LocalStorageLike;
  }
  return null;
}

function defaultIsOnline(): boolean {
  if (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean') {
    return navigator.onLine;
  }
  return true;
}

function entityLabel(entityType: CloudSyncEntityType, id: string, payload: any): string {
  if (payload && typeof payload === 'object') {
    if (typeof payload.title === 'string' && payload.title.trim()) return payload.title.trim();
    if (typeof payload.name === 'string' && payload.name.trim()) return payload.name.trim();
    if (typeof payload.fontFamily === 'string' && payload.fontFamily.trim()) {
      return payload.fontFamily.trim();
    }
  }
  return `${entityType}: ${id}`;
}

async function computeNormalizedHash(
  entityType: CloudSyncEntityType,
  id: string,
  payload: any
): Promise<string> {
  let normalized = payload;
  if (entityType === 'books' && payload) {
    normalized = sanitizeBookForCloud(payload as BookRecord);
  } else if (entityType === 'user_settings') {
    normalized = sanitizeSettingForCloud(id, payload);
  }
  return computeCanonicalContentHash(normalized);
}

async function readLocalEntity(
  entityType: CloudSyncEntityType,
  id: string,
  repo: IAssetRepository,
  storage: LocalStorageLike | null
): Promise<any | null> {
  switch (entityType) {
    case 'books':
      return repo.getBook(id);
    case 'stories':
      return repo.getImportedStory(id);
    case 'imported_sources':
      return repo.getImportedSource(id);
    case 'characters':
      return repo.getCharacter(id);
    case 'backgrounds':
      return repo.getBackground(id);
    case 'scenes':
      return repo.getScene(id);
    case 'diary_entries': {
      const all = await getAllDiaryEntries(repo);
      return all.find((d) => d.id === id) ?? null;
    }
    case 'interactions': {
      if (typeof repo.getInteraction === 'function') return repo.getInteraction(id);
      const all = await listAllInteractionAssets(repo);
      return all.find((i) => i.id === id) ?? null;
    }
    case 'custom_fonts': {
      const all = await listCustomFonts(repo);
      return all.find((f) => f.id === id) ?? null;
    }
    case 'world_maps':
      return getWorldMapById(id, repo);
    case 'map_locations':
      return getMapLocationById(id, repo);
    case 'map_markers':
      return getMapMarkerById(id, repo);
    case 'user_settings':
      if (!isSettingKeySyncable(id)) return null;
      return repo.getSetting(id);
    case 'user_preferences':
      if (!storage || !isLocalStorageKeySyncable(id)) return null;
      return storage.getItem(id);
  }
}

async function writeLocalEntitySuppressed(
  entityType: CloudSyncEntityType,
  id: string,
  payload: any,
  repo: IAssetRepository,
  storage: LocalStorageLike | null
): Promise<void> {
  await runWithSyncTrackingSuppressed(async () => {
    switch (entityType) {
      case 'books': {
        const existing = await repo.getBook(id);
        const merged = mergeRemoteBookPreservingLocalSecrets(payload as BookRecord, existing);
        await repo.saveBook(merged);
        return;
      }
      case 'stories':
        await repo.saveImportedStory(payload as ImportedStoryRecord);
        return;
      case 'imported_sources':
        await repo.saveImportedSource(payload as ImportedSourceRecord);
        return;
      case 'characters':
        await repo.saveCharacter(payload as CharacterAsset);
        return;
      case 'backgrounds':
        await repo.saveBackground(payload as BackgroundAsset);
        return;
      case 'scenes':
        await repo.saveScene(payload as SceneConfig);
        return;
      case 'diary_entries': {
        const entry = payload as DiaryEntry;
        if (typeof repo.saveDiaryEntry === 'function') {
          await repo.saveDiaryEntry(entry);
        } else {
          await saveDiaryEntryRecord(entry, repo);
        }
        return;
      }
      case 'interactions': {
        const inter = payload as InteractionAsset;
        if (typeof repo.saveInteraction === 'function') {
          await repo.saveInteraction(inter);
        } else {
          await saveInteractionAssetRecord(inter, undefined, repo);
        }
        return;
      }
      case 'custom_fonts': {
        const font = payload as CustomFontAsset;
        if (typeof repo.saveCustomFont === 'function') {
          await repo.saveCustomFont(font);
        } else {
          const existing = await listCustomFonts(repo);
          const next = existing.filter((f) => f.id !== font.id);
          next.push(font);
          await repo.saveSetting(CUSTOM_FONTS_FALLBACK_SETTING_KEY, next);
        }
        return;
      }
      case 'world_maps':
        await saveWorldMapRecord(payload as WorldMapRecord, repo);
        return;
      case 'map_locations':
        await saveMapLocationRecord(payload as MapLocationRecord, repo);
        return;
      case 'map_markers':
        await saveMapMarkerRecord(payload as MapMarkerRecord, repo);
        return;
      case 'user_settings': {
        if (!isSettingKeySyncable(id)) return;
        const existing = await repo.getSetting(id);
        const merged = mergeRemoteSettingPreservingLocalSecrets(id, payload, existing);
        await repo.saveSetting(id, merged);
        return;
      }
      case 'user_preferences': {
        if (!storage || !isLocalStorageKeySyncable(id)) return;
        const valStr = typeof payload === 'string' ? payload : JSON.stringify(payload);
        storage.setItem(id, valStr);
        return;
      }
    }
  });
}

async function deleteLocalEntitySuppressed(
  entityType: CloudSyncEntityType,
  id: string,
  repo: IAssetRepository,
  storage: LocalStorageLike | null
): Promise<void> {
  await runWithSyncTrackingSuppressed(async () => {
    try {
      switch (entityType) {
        case 'books':
          await repo.deleteBook(id);
          return;
        case 'stories':
          await repo.deleteImportedStory(id);
          return;
        case 'imported_sources':
          await repo.deleteImportedSource(id);
          return;
        case 'characters':
          await repo.deleteCharacter(id);
          return;
        case 'backgrounds': {
          const existing = await repo.getBackground(id);
          if (existing) await repo.deleteBackground(id);
          return;
        }
        case 'scenes':
          await repo.deleteScene(id);
          return;
        case 'diary_entries':
          await deleteDiaryEntryRecord(id, repo);
          return;
        case 'interactions':
          await deleteInteractionAsset(id, repo);
          return;
        case 'custom_fonts':
          if (typeof repo.deleteCustomFont === 'function') {
            await repo.deleteCustomFont(id);
          } else {
            const existing = await listCustomFonts(repo);
            await repo.saveSetting(
              CUSTOM_FONTS_FALLBACK_SETTING_KEY,
              existing.filter((f) => f.id !== id)
            );
          }
          return;
        case 'world_maps':
          await deleteWorldMapRecordOnly(id, repo);
          return;
        case 'map_locations':
          await deleteMapLocationRecordOnly(id, repo);
          return;
        case 'map_markers':
          await deleteMapMarkerRecordOnly(id, repo);
          return;
        case 'user_settings':
          if (isSettingKeySyncable(id) && typeof repo.deleteSetting === 'function') {
            await repo.deleteSetting(id);
          }
          return;
        case 'user_preferences':
          if (storage && isLocalStorageKeySyncable(id)) {
            if (typeof storage.removeItem === 'function') storage.removeItem(id);
            else storage.setItem(id, '');
          }
          return;
      }
    } catch {
      // Deleting an already-absent record locally is safe to ignore
    }
  });
}

function buildDuplicateCopyPayload(
  entityType: CloudSyncEntityType,
  originalId: string,
  payload: any
): { copyId: string; copyPayload: any } {
  const suffix = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
  const copyId = `${originalId}_copy_${suffix}`;
  const clone = structuredClone(payload);
  clone.id = copyId;
  clone.updatedAt = Date.now();
  if (typeof clone.title === 'string' && clone.title.trim()) {
    clone.title = `${clone.title.trim()} (Local Copy)`;
  } else if (typeof clone.name === 'string' && clone.name.trim()) {
    clone.name = `${clone.name.trim()} (Local Copy)`;
  }
  // Keep book/story linkage clear when duplicating a book
  if (entityType === 'books') {
    clone.createdAt = clone.createdAt || Date.now();
    if (clone.worldMapState && Array.isArray(clone.worldMapState.connections)) {
      clone.worldMapState.connections = clone.worldMapState.connections.map((c: any) => ({
        ...c,
        bookId: copyId,
      }));
    }
    if (Array.isArray(clone.plannedEvents)) {
      clone.plannedEvents = clone.plannedEvents.map((ev: any) => ({
        ...ev,
        bookId: copyId,
      }));
    }
  }
  return { copyId, copyPayload: clone };
}

export class CloudSyncEngine {
  private repo: IAssetRepository;
  private syncStore: ISyncStateStore;
  private storage: LocalStorageLike | null;
  private clientProvider?: () => SupabaseClient | null;
  private isOnlineProvider: () => boolean;
  private debounceMs: number;
  private onRemoteChangesApplied?: () => Promise<void> | void;

  private activeUserId: string | null = null;
  private isSyncing = false;
  private activeSyncPromise: Promise<SyncCycleResult> | null = null;
  private resyncRequested = false;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private mutationUnsubscribe: (() => void) | null = null;
  private listeners = new Set<SyncStatusListener>();

  private status: CloudSyncStatusSnapshot;

  constructor(options: CloudSyncEngineOptions = {}) {
    this.repo = options.repo || assetRepository;
    this.syncStore = options.syncStore || syncStateStore;
    this.storage = resolveStorage(options.storage);
    this.clientProvider = options.clientProvider;
    this.isOnlineProvider = options.isOnlineProvider || defaultIsOnline;
    this.debounceMs = options.debounceMs ?? 2500;
    this.onRemoteChangesApplied = options.onRemoteChangesApplied;

    this.status = {
      status: 'local_only',
      userId: null,
      isOnline: this.isOnlineProvider(),
      pendingCount: 0,
      conflictCount: 0,
      lastSyncAt: null,
      lastError: null,
      activeMessage: null,
    };
  }

  private getClient(): SupabaseClient | undefined {
    return this.clientProvider ? this.clientProvider() ?? undefined : undefined;
  }

  private emitStatus(patch: Partial<CloudSyncStatusSnapshot>): void {
    this.status = { ...this.status, ...patch };
    for (const listener of this.listeners) {
      try {
        listener(this.status);
      } catch (err) {
        console.error('[NovelCraft SyncEngine] Status listener error:', err);
      }
    }
  }

  getStatus(): CloudSyncStatusSnapshot {
    return this.status;
  }

  subscribe(listener: SyncStatusListener): () => void {
    this.listeners.add(listener);
    listener(this.status);
    return () => {
      this.listeners.delete(listener);
    };
  }

  setRemoteChangesCallback(cb?: () => Promise<void> | void): void {
    this.onRemoteChangesApplied = cb;
  }

  /**
   * Attaches to the global mutation bus (used by the live browser singleton).
   */
  attachToGlobalMutationBus(): () => void {
    if (this.mutationUnsubscribe) return this.mutationUnsubscribe;
    this.mutationUnsubscribe = syncMutationBus.subscribe((ev) => this.recordLocalMutation(ev));
    return () => {
      this.mutationUnsubscribe?.();
      this.mutationUnsubscribe = null;
    };
  }

  /**
   * Configures the active authenticated user (or null when signed out).
   */
  async setActiveUser(userId: string | null): Promise<void> {
    this.activeUserId = userId;
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    await this.refreshStatus();
  }

  /**
   * Updates network online/offline status and triggers sync automatically when reconnected.
   */
  async handleConnectivityChange(isOnline: boolean): Promise<void> {
    this.emitStatus({ isOnline });
    await this.refreshStatus();
    if (isOnline && this.activeUserId && this.status.status !== 'needs_migration') {
      await this.syncNow();
    }
  }

  /**
   * Records a local IndexedDB mutation into the persistent offline `sync_queue`
   * and schedules a debounced background sync when online & migrated.
   */
  async recordLocalMutation(event: LocalMutationEvent): Promise<void> {
    if (!this.activeUserId) return;
    if (event.entityType === 'user_settings' && !isSettingKeySyncable(event.entityId)) return;
    if (event.entityType === 'user_preferences' && !isLocalStorageKeySyncable(event.entityId)) {
      return;
    }

    const existingMeta = await this.syncStore.getEntitySyncMeta(
      this.activeUserId,
      event.entityType,
      event.entityId
    );
    const queueKey = makeQueueKey(event.entityType, event.entityId);
    const item: SyncQueueItem = {
      queueKey,
      entityType: event.entityType,
      entityId: event.entityId,
      operation: event.operation,
      baseVersion: existingMeta ? existingMeta.remoteVersion : null,
      queuedAt: event.timestamp || Date.now(),
      retryCount: 0,
      lastError: null,
    };

    await this.syncStore.enqueueSyncMutation(item);
    await this.refreshStatus();

    const accountMeta = await this.syncStore.getAccountSyncMeta(this.activeUserId);
    if (accountMeta?.migrationCompletedAt && this.isOnlineProvider() && this.debounceMs >= 0) {
      this.scheduleDebouncedSync();
    }
  }

  private scheduleDebouncedSync(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }
    if (this.debounceMs === 0) return;
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      void this.syncNow();
    }, this.debounceMs);
  }

  /**
   * Recomputes the compact UI sync status from queue, conflicts, migration meta, and connectivity.
   */
  async refreshStatus(): Promise<CloudSyncStatusSnapshot> {
    const isOnline = this.isOnlineProvider();
    if (!this.activeUserId) {
      this.emitStatus({
        status: 'local_only',
        userId: null,
        isOnline,
        pendingCount: 0,
        conflictCount: 0,
        lastSyncAt: null,
        lastError: null,
        activeMessage: null,
      });
      return this.status;
    }

    const [accountMeta, queue, conflicts] = await Promise.all([
      this.syncStore.getAccountSyncMeta(this.activeUserId),
      this.syncStore.listSyncQueue(),
      this.syncStore.listSyncConflicts(this.activeUserId, true),
    ]);

    const pendingCount = queue.length;
    const conflictCount = conflicts.length;
    const lastSyncAt = accountMeta?.lastSyncAt ?? null;

    if (this.isSyncing) {
      this.emitStatus({
        status: 'syncing',
        userId: this.activeUserId,
        isOnline,
        pendingCount,
        conflictCount,
        lastSyncAt,
      });
      return this.status;
    }

    if (!accountMeta?.migrationCompletedAt) {
      this.emitStatus({
        status: 'needs_migration',
        userId: this.activeUserId,
        isOnline,
        pendingCount,
        conflictCount,
        lastSyncAt,
        activeMessage: 'Initial cloud workspace migration required',
      });
      return this.status;
    }

    let nextKind: SyncStatusKind = 'synced';
    let message: string | null = null;
    if (!isOnline) {
      nextKind = 'offline';
      message = 'Offline — changes saved locally';
    } else if (conflictCount > 0) {
      nextKind = 'conflict';
      message = `${conflictCount} conflict${conflictCount === 1 ? '' : 's'} require attention`;
    } else if (this.status.lastError) {
      nextKind = 'error';
      message = this.status.lastError;
    } else if (pendingCount > 0) {
      nextKind = 'pending';
      message = `${pendingCount} pending change${pendingCount === 1 ? '' : 's'}`;
    } else {
      nextKind = 'synced';
      message = 'Synced';
    }

    this.emitStatus({
      status: nextKind,
      userId: this.activeUserId,
      isOnline,
      pendingCount,
      conflictCount,
      lastSyncAt,
      activeMessage: message,
    });
    return this.status;
  }

  /**
   * Scans syncable localStorage preferences against `sync_meta` and queues any changed/removed keys.
   */
  private async enqueueChangedLocalPreferences(userId: string): Promise<void> {
    if (!this.storage) return;
    const currentPrefs = collectSyncableLocalPreferences(this.storage);
    const currentMap = new Map(currentPrefs.map((p) => [p.key, p.value]));
    const tracked = await this.syncStore.listEntitySyncMetaForUser(userId, 'user_preferences');
    const trackedMap = new Map(tracked.map((m) => [m.entityId, m]));

    for (const [key, val] of currentMap.entries()) {
      const hash = await computeCanonicalContentHash(val);
      const prev = trackedMap.get(key);
      if (!prev || prev.deletedAt !== null || prev.contentHash !== hash) {
        await this.syncStore.enqueueSyncMutation({
          queueKey: makeQueueKey('user_preferences', key),
          entityType: 'user_preferences',
          entityId: key,
          operation: 'upsert',
          baseVersion: prev ? prev.remoteVersion : null,
          queuedAt: Date.now(),
          retryCount: 0,
          lastError: null,
        });
      }
    }

    for (const [key, prev] of trackedMap.entries()) {
      if (prev.deletedAt === null && !currentMap.has(key)) {
        await this.syncStore.enqueueSyncMutation({
          queueKey: makeQueueKey('user_preferences', key),
          entityType: 'user_preferences',
          entityId: key,
          operation: 'delete',
          baseVersion: prev.remoteVersion,
          queuedAt: Date.now(),
          retryCount: 0,
          lastError: null,
        });
      }
    }
  }

  /**
   * Executes one full incremental two-way synchronization pass:
   *   1. Push queued local mutations (blobs first, then structured records with version checks)
   *   2. Pull incremental remote deltas (`updated_at > lastCursor`) including tombstones
   *   3. Preserve any concurrent collisions non-destructively in `sync_conflicts`
   */
  async syncNow(): Promise<SyncCycleResult> {
    const emptyResult = (
      skippedReason?: SyncCycleResult['skippedReason']
    ): SyncCycleResult => ({
      ok: !skippedReason || skippedReason === 'already_syncing',
      skippedReason,
      pushedUpserts: 0,
      pushedDeletes: 0,
      pushedBlobs: 0,
      pulledUpserts: 0,
      pulledDeletes: 0,
      pulledBlobs: 0,
      conflictsDetected: 0,
      failedItems: [],
      remoteAppliedCount: 0,
      lastSyncAt: this.status.lastSyncAt,
    });

    if (!this.activeUserId) {
      await this.refreshStatus();
      return emptyResult('not_signed_in');
    }

    if (!this.isOnlineProvider()) {
      await this.refreshStatus();
      return emptyResult('offline');
    }

    if (this.isSyncing && this.activeSyncPromise) {
      this.resyncRequested = true;
      return this.activeSyncPromise;
    }

    const userId = this.activeUserId;
    const accountMeta = await this.syncStore.getAccountSyncMeta(userId);
    if (!accountMeta?.migrationCompletedAt) {
      await this.refreshStatus();
      return emptyResult('not_migrated');
    }

    this.isSyncing = true;
    this.resyncRequested = false;
    this.emitStatus({
      status: 'syncing',
      lastError: null,
      activeMessage: 'Syncing...',
    });

    const runCycle = async (): Promise<SyncCycleResult> => {

    const client = this.getClient();
    const deviceId = accountMeta.deviceId || (await this.syncStore.getOrCreateDeviceId());
    const cursors: Partial<Record<SyncTrackedEntityType, string>> = {
      ...(accountMeta.lastCursors || {}),
    };

    const advanceCursor = (type: SyncTrackedEntityType, iso?: string | null) => {
      if (!iso) return;
      if (!cursors[type] || iso > cursors[type]!) {
        cursors[type] = iso;
      }
    };

    let pushedUpserts = 0;
    let pushedDeletes = 0;
    let pushedBlobs = 0;
    let pulledUpserts = 0;
    let pulledDeletes = 0;
    let pulledBlobs = 0;
    let conflictsDetected = 0;
    const failedItems: Array<{ queueKey: string; error: string }> = [];

    try {
      // Detect preference edits in localStorage before pushing
      await this.enqueueChangedLocalPreferences(userId);

      // Build set of currently queued keys so pull doesn't clobber unpushed edits
      const rawQueue = await this.syncStore.listSyncQueue();

      // Order: blob upserts -> structured upserts/deletes -> blob deletes
      const orderedQueue = [
        ...rawQueue.filter((q) => q.entityType === 'asset_blobs' && q.operation === 'upsert'),
        ...rawQueue.filter((q) => q.entityType !== 'asset_blobs'),
        ...rawQueue.filter((q) => q.entityType === 'asset_blobs' && q.operation === 'delete'),
      ];

      // --- PHASE A: PUSH QUEUED LOCAL MUTATIONS ---
      for (const item of orderedQueue) {
        try {
          if (item.entityType === 'asset_blobs') {
            if (item.operation === 'upsert') {
              const blob = await this.repo.getBlob(item.entityId);
              if (blob) {
                const up = await cloudStorageService.uploadAssetBlob({
                  userId,
                  blobId: item.entityId,
                  blob,
                  deviceId,
                  client,
                });
                pushedBlobs++;
                await this.syncStore.saveEntitySyncMeta({
                  key: makeEntityMetaKey(userId, 'asset_blobs', item.entityId),
                  kind: 'entity_meta',
                  userId,
                  entityType: 'asset_blobs',
                  entityId: item.entityId,
                  remoteVersion: Number(up.record.version || 1),
                  contentHash: up.record.sha256,
                  remoteUpdatedAt: up.record.updated_at,
                  deletedAt: null,
                });
              }
            } else {
              await cloudStorageService.softDeleteAssetBlob({
                userId,
                blobId: item.entityId,
                deviceId,
                pruneUnreferencedStorageObject: true,
                client,
              });
              pushedDeletes++;
              const prev = await this.syncStore.getEntitySyncMeta(
                userId,
                'asset_blobs',
                item.entityId
              );
              await this.syncStore.saveEntitySyncMeta({
                key: makeEntityMetaKey(userId, 'asset_blobs', item.entityId),
                kind: 'entity_meta',
                userId,
                entityType: 'asset_blobs',
                entityId: item.entityId,
                remoteVersion: (prev?.remoteVersion || 1) + 1,
                contentHash: prev?.contentHash || '',
                remoteUpdatedAt: new Date().toISOString(),
                deletedAt: new Date().toISOString(),
              });
            }
            await this.syncStore.removeSyncQueueItem(item.queueKey);
            continue;
          }

          const entityType = item.entityType as CloudSyncEntityType;
          const knownMeta = await this.syncStore.getEntitySyncMeta(
            userId,
            entityType,
            item.entityId
          );
          const expectedVersion = knownMeta ? knownMeta.remoteVersion : 0;

          if (item.operation === 'upsert') {
            const localPayload = await readLocalEntity(
              entityType,
              item.entityId,
              this.repo,
              this.storage
            );
            if (localPayload === null || localPayload === undefined) {
              await this.syncStore.removeSyncQueueItem(item.queueKey);
              continue;
            }

            const res = await cloudSyncRepository.upsertCloudEntity({
              userId,
              entityType,
              id: item.entityId,
              payload: localPayload,
              expectedVersion,
              deviceId,
              client,
            });

            if (res.status === 'conflict') {
              const conflict: SyncConflictRecord = {
                conflictId: makeConflictId(userId, entityType, item.entityId),
                userId,
                entityType,
                entityId: item.entityId,
                label: entityLabel(entityType, item.entityId, localPayload),
                localPayload,
                remotePayload: res.row.deleted_at ? null : res.row.payload,
                localUpdatedAt:
                  typeof localPayload?.updatedAt === 'number' ? localPayload.updatedAt : null,
                remoteUpdatedAt: res.row.updated_at,
                remoteVersion: Number(res.row.version || 1),
                detectedAt: new Date().toISOString(),
                reason: res.row.deleted_at ? 'delete_vs_edit' : 'concurrent_edit',
                status: 'pending',
              };
              await this.syncStore.saveSyncConflict(conflict);
              await this.syncStore.removeSyncQueueItem(item.queueKey);
              conflictsDetected++;
            } else {
              if (res.status === 'created' || res.status === 'updated') pushedUpserts++;
              await this.syncStore.saveEntitySyncMeta({
                key: makeEntityMetaKey(userId, entityType, item.entityId),
                kind: 'entity_meta',
                userId,
                entityType,
                entityId: item.entityId,
                remoteVersion: Number(res.row.version || 1),
                contentHash: res.row.content_hash,
                remoteUpdatedAt: res.row.updated_at,
                deletedAt: null,
              });
              await this.syncStore.removeSyncQueueItem(item.queueKey);
            }
          } else {
            // Tombstone delete
            const res = await cloudSyncRepository.softDeleteCloudEntity({
              userId,
              entityType,
              id: item.entityId,
              expectedVersion: knownMeta ? knownMeta.remoteVersion : undefined,
              deviceId,
              client,
            });

            if (res.status === 'conflict' && res.row) {
              const conflict: SyncConflictRecord = {
                conflictId: makeConflictId(userId, entityType, item.entityId),
                userId,
                entityType,
                entityId: item.entityId,
                label: entityLabel(entityType, item.entityId, res.row.payload),
                localPayload: null,
                remotePayload: res.row.payload,
                localUpdatedAt: item.queuedAt,
                remoteUpdatedAt: res.row.updated_at,
                remoteVersion: Number(res.row.version || 1),
                detectedAt: new Date().toISOString(),
                reason: 'delete_vs_edit',
                status: 'pending',
              };
              await this.syncStore.saveSyncConflict(conflict);
              await this.syncStore.removeSyncQueueItem(item.queueKey);
              conflictsDetected++;
            } else {
              if (res.status === 'deleted') pushedDeletes++;
              if (res.row) {
                await this.syncStore.saveEntitySyncMeta({
                  key: makeEntityMetaKey(userId, entityType, item.entityId),
                  kind: 'entity_meta',
                  userId,
                  entityType,
                  entityId: item.entityId,
                  remoteVersion: Number(res.row.version || 1),
                  contentHash: res.row.content_hash,
                  remoteUpdatedAt: res.row.updated_at,
                  deletedAt: res.row.deleted_at,
                });
              }
              await this.syncStore.removeSyncQueueItem(item.queueKey);
            }
          }
        } catch (err: any) {
          const msg = err?.message || 'Push sync failed.';
          failedItems.push({ queueKey: item.queueKey, error: msg });
          await this.syncStore.enqueueSyncMutation({
            ...item,
            retryCount: (item.retryCount || 0) + 1,
            lastError: msg,
          });
        }
      }

      // Refresh remaining queue keys & pending conflict IDs before pulling
      const remainingQueueKeys = new Set(
        (await this.syncStore.listSyncQueue()).map((q) => q.queueKey)
      );
      const pendingConflictIds = new Set(
        (await this.syncStore.listSyncConflicts(userId, true)).map((c) => c.conflictId)
      );

      // --- PHASE B: PULL INCREMENTAL REMOTE DELTAS ---
      // B1. Binary Asset Blobs Delta (download missing/updated blobs BEFORE referencing metadata)
      const blobDeltas = await cloudStorageService.listCloudAssetBlobs({
        userId,
        updatedAfterIso: cursors.asset_blobs ?? null,
        includeDeleted: true,
        client,
      });

      for (const blobRow of blobDeltas) {
        advanceCursor('asset_blobs', blobRow.updated_at);
        const queueKey = makeQueueKey('asset_blobs', blobRow.blob_id);
        if (remainingQueueKeys.has(queueKey)) continue;

        const known = await this.syncStore.getEntitySyncMeta(userId, 'asset_blobs', blobRow.blob_id);
        const sameVersionAndState =
          known &&
          known.remoteVersion === Number(blobRow.version) &&
          known.contentHash === blobRow.sha256 &&
          (known.deletedAt !== null) === (blobRow.deleted_at !== null);
        if (sameVersionAndState) continue;

        if (blobRow.deleted_at !== null) {
          await runWithSyncTrackingSuppressed(async () => {
            await this.repo.deleteBlob(blobRow.blob_id);
          });
          pulledDeletes++;
          await this.syncStore.saveEntitySyncMeta({
            key: makeEntityMetaKey(userId, 'asset_blobs', blobRow.blob_id),
            kind: 'entity_meta',
            userId,
            entityType: 'asset_blobs',
            entityId: blobRow.blob_id,
            remoteVersion: Number(blobRow.version || 1),
            contentHash: blobRow.sha256,
            remoteUpdatedAt: blobRow.updated_at,
            deletedAt: blobRow.deleted_at,
          });
          continue;
        }

        const existingLocalBlob = await this.repo.getBlob(blobRow.blob_id);
        if (!existingLocalBlob || known?.contentHash !== blobRow.sha256) {
          const downloaded = await cloudStorageService.downloadAssetBlob({
            userId,
            record: blobRow,
            verifyChecksum: true,
            client,
          });
          await runWithSyncTrackingSuppressed(async () => {
            await this.repo.saveBlob(blobRow.blob_id, downloaded);
          });
          pulledBlobs++;
        }

        await this.syncStore.saveEntitySyncMeta({
          key: makeEntityMetaKey(userId, 'asset_blobs', blobRow.blob_id),
          kind: 'entity_meta',
          userId,
          entityType: 'asset_blobs',
          entityId: blobRow.blob_id,
          remoteVersion: Number(blobRow.version || 1),
          contentHash: blobRow.sha256,
          remoteUpdatedAt: blobRow.updated_at,
          deletedAt: null,
        });
      }

      // B2. Structured Entity Deltas
      for (const entityType of ALL_CLOUD_SYNC_ENTITY_TYPES) {
        const remoteRows: CloudEntityRow[] = await cloudSyncRepository.fetchCloudChangesSince({
          userId,
          entityType,
          cursorIso: cursors[entityType] ?? null,
          includeDeleted: true,
          client,
        });

        for (const row of remoteRows) {
          advanceCursor(entityType, row.updated_at);
          const qKey = makeQueueKey(entityType, row.id);
          const cId = makeConflictId(userId, entityType, row.id);
          if (remainingQueueKeys.has(qKey) || pendingConflictIds.has(cId)) continue;

          const known = await this.syncStore.getEntitySyncMeta(userId, entityType, row.id);
          if (
            known &&
            known.remoteVersion === Number(row.version) &&
            known.contentHash === row.content_hash &&
            (known.deletedAt !== null) === (row.deleted_at !== null)
          ) {
            continue;
          }

          // Check whether local record diverged silently from known synced hash
          const localVal = await readLocalEntity(entityType, row.id, this.repo, this.storage);
          if (localVal !== null && localVal !== undefined && known && known.deletedAt === null) {
            const localHash = await computeNormalizedHash(entityType, row.id, localVal);
            const localModifiedSinceLastSync = localHash !== known.contentHash;
            const remoteDiffersFromLocal = row.deleted_at !== null || row.content_hash !== localHash;

            if (localModifiedSinceLastSync && remoteDiffersFromLocal) {
              const conflict: SyncConflictRecord = {
                conflictId: cId,
                userId,
                entityType,
                entityId: row.id,
                label: entityLabel(entityType, row.id, localVal),
                localPayload: localVal,
                remotePayload: row.deleted_at ? null : row.payload,
                localUpdatedAt:
                  typeof localVal?.updatedAt === 'number' ? localVal.updatedAt : null,
                remoteUpdatedAt: row.updated_at,
                remoteVersion: Number(row.version || 1),
                detectedAt: new Date().toISOString(),
                reason: row.deleted_at ? 'delete_vs_edit' : 'concurrent_edit',
                status: 'pending',
              };
              await this.syncStore.saveSyncConflict(conflict);
              pendingConflictIds.add(cId);
              conflictsDetected++;
              continue;
            }
          }

          if (row.deleted_at !== null) {
            await deleteLocalEntitySuppressed(entityType, row.id, this.repo, this.storage);
            pulledDeletes++;
            await this.syncStore.saveEntitySyncMeta({
              key: makeEntityMetaKey(userId, entityType, row.id),
              kind: 'entity_meta',
              userId,
              entityType,
              entityId: row.id,
              remoteVersion: Number(row.version || 1),
              contentHash: row.content_hash,
              remoteUpdatedAt: row.updated_at,
              deletedAt: row.deleted_at,
            });
          } else {
            await writeLocalEntitySuppressed(
              entityType,
              row.id,
              row.payload,
              this.repo,
              this.storage
            );
            pulledUpserts++;
            await this.syncStore.saveEntitySyncMeta({
              key: makeEntityMetaKey(userId, entityType, row.id),
              kind: 'entity_meta',
              userId,
              entityType,
              entityId: row.id,
              remoteVersion: Number(row.version || 1),
              contentHash: row.content_hash,
              remoteUpdatedAt: row.updated_at,
              deletedAt: null,
            });
          }
        }
      }

      const lastSyncAt = new Date().toISOString();
      const updatedAccountMeta: AccountSyncMetaRecord = {
        ...accountMeta,
        key: makeAccountMetaKey(userId),
        lastSyncAt,
        lastCursors: cursors,
      };
      await this.syncStore.saveAccountSyncMeta(updatedAccountMeta);

      const remoteAppliedCount = pulledUpserts + pulledDeletes + pulledBlobs;
      if (remoteAppliedCount > 0) {
        await this.onRemoteChangesApplied?.();
      }

      this.emitStatus({
        lastError:
          failedItems.length > 0
            ? `${failedItems.length} item(s) failed to sync and will retry.`
            : null,
      });

      return {
        ok: failedItems.length === 0,
        pushedUpserts,
        pushedDeletes,
        pushedBlobs,
        pulledUpserts,
        pulledDeletes,
        pulledBlobs,
        conflictsDetected,
        failedItems,
        remoteAppliedCount,
        lastSyncAt,
      };
    } catch (err: any) {
      const msg = err?.message || 'Cloud synchronization failed.';
      this.emitStatus({ lastError: msg });
      return {
        ok: false,
        pushedUpserts,
        pushedDeletes,
        pushedBlobs,
        pulledUpserts,
        pulledDeletes,
        pulledBlobs,
        conflictsDetected,
        failedItems: [...failedItems, { queueKey: 'sync_cycle', error: msg }],
        remoteAppliedCount: pulledUpserts + pulledDeletes + pulledBlobs,
        lastSyncAt: this.status.lastSyncAt,
      };
    } finally {
      this.isSyncing = false;
      this.activeSyncPromise = null;
      await this.refreshStatus();
      if (this.resyncRequested && this.isOnlineProvider()) {
        this.resyncRequested = false;
        this.scheduleDebouncedSync();
      }
    }
    };

    this.activeSyncPromise = runCycle();
    return this.activeSyncPromise;
  }

  /**
   * Lists pending conflicts for the active user.
   */
  async listPendingConflicts(): Promise<SyncConflictRecord[]> {
    if (!this.activeUserId) return [];
    return this.syncStore.listSyncConflicts(this.activeUserId, true);
  }

  /**
   * Non-destructively resolves a preserved sync conflict using the user's chosen strategy:
   * - `keep_local`: force-pushes local state to cloud (or confirms delete if localPayload is null)
   * - `keep_remote`: adopts remote state locally (preserving device-local API keys)
   * - `keep_both`: adopts remote under original ID AND saves local version as a new synced copy
   */
  async resolveConflict(params: {
    conflictId: string;
    strategy: ConflictResolutionStrategy;
    createSafetySnapshot?: boolean;
  }): Promise<ResolveConflictResult> {
    if (!this.activeUserId) {
      return { ok: false, strategy: params.strategy, error: 'Not signed in.' };
    }
    const userId = this.activeUserId;
    const allConflicts = await this.syncStore.listSyncConflicts(userId, true);
    const conflict = allConflicts.find((c) => c.conflictId === params.conflictId);
    if (!conflict) {
      return { ok: false, strategy: params.strategy, error: 'Conflict record not found.' };
    }

    const client = this.getClient();
    const deviceId = await this.syncStore.getOrCreateDeviceId();

    try {
      if (params.createSafetySnapshot !== false) {
        await createPreMigrationRecoverySnapshot({
          userId,
          label: `Before Resolving Conflict (${conflict.label})`,
          reason: 'pre_conflict_resolution',
          repo: this.repo,
          syncStore: this.syncStore,
          storage: this.storage,
        });
      }

      let createdCopyId: string | undefined;

      if (params.strategy === 'keep_local') {
        if (conflict.localPayload === null) {
          const del = await cloudSyncRepository.softDeleteCloudEntity({
            userId,
            entityType: conflict.entityType,
            id: conflict.entityId,
            forceOverwrite: true,
            deviceId,
            client,
          });
          await deleteLocalEntitySuppressed(
            conflict.entityType,
            conflict.entityId,
            this.repo,
            this.storage
          );
          if (del.row) {
            await this.syncStore.saveEntitySyncMeta({
              key: makeEntityMetaKey(userId, conflict.entityType, conflict.entityId),
              kind: 'entity_meta',
              userId,
              entityType: conflict.entityType,
              entityId: conflict.entityId,
              remoteVersion: Number(del.row.version || conflict.remoteVersion + 1),
              contentHash: del.row.content_hash,
              remoteUpdatedAt: del.row.updated_at,
              deletedAt: del.row.deleted_at,
            });
          }
        } else {
          const up = await cloudSyncRepository.upsertCloudEntity({
            userId,
            entityType: conflict.entityType,
            id: conflict.entityId,
            payload: conflict.localPayload,
            forceOverwrite: true,
            deviceId,
            client,
          });
          await writeLocalEntitySuppressed(
            conflict.entityType,
            conflict.entityId,
            conflict.localPayload,
            this.repo,
            this.storage
          );
          await this.syncStore.saveEntitySyncMeta({
            key: makeEntityMetaKey(userId, conflict.entityType, conflict.entityId),
            kind: 'entity_meta',
            userId,
            entityType: conflict.entityType,
            entityId: conflict.entityId,
            remoteVersion: Number(up.row.version || conflict.remoteVersion + 1),
            contentHash: up.row.content_hash,
            remoteUpdatedAt: up.row.updated_at,
            deletedAt: null,
          });
        }
      } else if (params.strategy === 'keep_remote') {
        if (conflict.remotePayload === null) {
          await deleteLocalEntitySuppressed(
            conflict.entityType,
            conflict.entityId,
            this.repo,
            this.storage
          );
          await this.syncStore.saveEntitySyncMeta({
            key: makeEntityMetaKey(userId, conflict.entityType, conflict.entityId),
            kind: 'entity_meta',
            userId,
            entityType: conflict.entityType,
            entityId: conflict.entityId,
            remoteVersion: conflict.remoteVersion,
            contentHash: '',
            remoteUpdatedAt: conflict.remoteUpdatedAt || new Date().toISOString(),
            deletedAt: conflict.remoteUpdatedAt || new Date().toISOString(),
          });
        } else {
          await writeLocalEntitySuppressed(
            conflict.entityType,
            conflict.entityId,
            conflict.remotePayload,
            this.repo,
            this.storage
          );
          const remoteHash = await computeNormalizedHash(
            conflict.entityType,
            conflict.entityId,
            conflict.remotePayload
          );
          await this.syncStore.saveEntitySyncMeta({
            key: makeEntityMetaKey(userId, conflict.entityType, conflict.entityId),
            kind: 'entity_meta',
            userId,
            entityType: conflict.entityType,
            entityId: conflict.entityId,
            remoteVersion: conflict.remoteVersion,
            contentHash: remoteHash,
            remoteUpdatedAt: conflict.remoteUpdatedAt || new Date().toISOString(),
            deletedAt: null,
          });
        }
      } else if (params.strategy === 'keep_both') {
        if (
          !DUPLICABLE_CONFLICT_ENTITY_TYPES.has(conflict.entityType) ||
          !conflict.localPayload ||
          !conflict.remotePayload
        ) {
          return {
            ok: false,
            strategy: 'keep_both',
            error: 'Keep Both is only supported when both local and cloud versions exist.',
          };
        }

        // 1. Keep Cloud version under original ID
        await writeLocalEntitySuppressed(
          conflict.entityType,
          conflict.entityId,
          conflict.remotePayload,
          this.repo,
          this.storage
        );
        const remoteHash = await computeNormalizedHash(
          conflict.entityType,
          conflict.entityId,
          conflict.remotePayload
        );
        await this.syncStore.saveEntitySyncMeta({
          key: makeEntityMetaKey(userId, conflict.entityType, conflict.entityId),
          kind: 'entity_meta',
          userId,
          entityType: conflict.entityType,
          entityId: conflict.entityId,
          remoteVersion: conflict.remoteVersion,
          contentHash: remoteHash,
          remoteUpdatedAt: conflict.remoteUpdatedAt || new Date().toISOString(),
          deletedAt: null,
        });

        // 2. Save Local version as a new independent copy & upload to cloud
        const { copyId, copyPayload } = buildDuplicateCopyPayload(
          conflict.entityType,
          conflict.entityId,
          conflict.localPayload
        );
        createdCopyId = copyId;

        await writeLocalEntitySuppressed(
          conflict.entityType,
          copyId,
          copyPayload,
          this.repo,
          this.storage
        );
        const copyUp = await cloudSyncRepository.upsertCloudEntity({
          userId,
          entityType: conflict.entityType,
          id: copyId,
          payload: copyPayload,
          deviceId,
          client,
        });
        await this.syncStore.saveEntitySyncMeta({
          key: makeEntityMetaKey(userId, conflict.entityType, copyId),
          kind: 'entity_meta',
          userId,
          entityType: conflict.entityType,
          entityId: copyId,
          remoteVersion: Number(copyUp.row.version || 1),
          contentHash: copyUp.row.content_hash,
          remoteUpdatedAt: copyUp.row.updated_at,
          deletedAt: null,
        });
      }

      await this.syncStore.deleteSyncConflict(conflict.conflictId);
      await this.syncStore.removeSyncQueueItem(
        makeQueueKey(conflict.entityType, conflict.entityId)
      );
      await this.onRemoteChangesApplied?.();
      await this.refreshStatus();

      return {
        ok: true,
        strategy: params.strategy,
        createdCopyId,
      };
    } catch (err: any) {
      return {
        ok: false,
        strategy: params.strategy,
        error: err?.message || 'Failed to resolve conflict.',
      };
    }
  }

  /**
   * Attaches browser `online`, `offline`, `visibilitychange`, and gentle periodic
   * background incremental sync listeners. Safe to run during Story Play: never blocks
   * local writes, never opens modals, and skips polling while hidden or offline.
   */
  attachBrowserLifecycleListeners(options?: {
    pollIntervalMs?: number;
  }): () => void {
    if (typeof window === 'undefined') {
      return () => {};
    }

    const pollIntervalMs = options?.pollIntervalMs ?? 60_000;

    const handleOnline = () => {
      void this.handleConnectivityChange(true);
    };

    const handleOffline = () => {
      void this.handleConnectivityChange(false);
    };

    const handleVisibilityChange = () => {
      if (
        typeof document !== 'undefined' &&
        document.visibilityState === 'visible' &&
        this.activeUserId &&
        this.isOnlineProvider() &&
        !this.isSyncing &&
        this.status.status !== 'needs_migration'
      ) {
        void this.syncNow();
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    const timer =
      pollIntervalMs > 0
        ? setInterval(() => {
            const isVisible =
              typeof document === 'undefined' || document.visibilityState === 'visible';
            if (
              isVisible &&
              this.activeUserId &&
              this.isOnlineProvider() &&
              !this.isSyncing &&
              this.status.status !== 'needs_migration'
            ) {
              void this.syncNow();
            }
          }, pollIntervalMs)
        : null;

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      if (timer) {
        clearInterval(timer);
      }
    };
  }
}

export interface SyncStatusDisplayInfo {
  label: string;
  shortLabel: string;
  detail: string | null;
  tone: 'emerald' | 'sky' | 'slate' | 'amber' | 'red';
}

/**
 * Returns crisp, consistent user-facing labels for every sync state.
 */
export function getSyncStatusDisplay(
  snapshot: CloudSyncStatusSnapshot
): SyncStatusDisplayInfo {
  switch (snapshot.status) {
    case 'synced':
      return {
        label: 'Synced',
        shortLabel: 'Synced',
        detail: snapshot.lastSyncAt
          ? `Last synced ${new Date(snapshot.lastSyncAt).toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            })}`
          : 'Up to date across devices',
        tone: 'emerald',
      };
    case 'syncing':
      return {
        label: 'Syncing...',
        shortLabel: 'Syncing...',
        detail: snapshot.pendingCount > 0 ? `Uploading ${snapshot.pendingCount} change(s)` : 'Checking cloud changes',
        tone: 'sky',
      };
    case 'offline':
      return {
        label: 'Offline — changes saved locally',
        shortLabel: 'Offline',
        detail:
          snapshot.pendingCount > 0
            ? `${snapshot.pendingCount} local change${snapshot.pendingCount === 1 ? '' : 's'} queued for reconnect`
            : 'Edits remain safely saved in this browser',
        tone: 'slate',
      };
    case 'pending':
      return {
        label: 'Pending changes',
        shortLabel: `Pending (${snapshot.pendingCount})`,
        detail: `${snapshot.pendingCount} local change${snapshot.pendingCount === 1 ? '' : 's'} waiting to upload`,
        tone: 'amber',
      };
    case 'conflict':
      return {
        label: 'Conflict requires attention',
        shortLabel: `Conflict (${snapshot.conflictCount})`,
        detail: `${snapshot.conflictCount} conflict${snapshot.conflictCount === 1 ? '' : 's'} need manual review`,
        tone: 'amber',
      };
    case 'error':
      return {
        label: 'Sync failed',
        shortLabel: 'Sync failed',
        detail: snapshot.lastError || 'Cloud sync encountered an error — local data is safe',
        tone: 'red',
      };
    case 'needs_migration':
      return {
        label: 'Initial migration required',
        shortLabel: 'Setup Sync',
        detail: 'Review local and cloud workspaces before enabling sync',
        tone: 'amber',
      };
    case 'local_only':
    default:
      return {
        label: 'Local only',
        shortLabel: 'Local',
        detail: 'Sign in to synchronize across browsers and devices',
        tone: 'slate',
      };
  }
}

export const cloudSyncEngine = new CloudSyncEngine();
