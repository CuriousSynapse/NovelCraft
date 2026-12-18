import { assetRepository, IAssetRepository } from './storage/assetRepository';
import type { CloudSyncEntityType } from './cloudSyncRepository';
import type { WorkspaceSafetySnapshot } from './workspaceBackupService';

export type SyncTrackedEntityType = CloudSyncEntityType | 'asset_blobs';

export interface AccountSyncMetaRecord {
  key: string; // `account_state:${userId}`
  kind: 'account_state';
  userId: string;
  deviceId: string;
  migrationCompletedAt: string | null;
  migrationMode: 'upload_local' | 'pull_cloud' | 'merge_both' | 'both_empty' | 'retry_pending' | null;
  lastSyncAt: string | null;
  lastCursors: Partial<Record<SyncTrackedEntityType, string>>;
}

export interface PersistedMigrationFailureItem {
  scope: string;
  id: string;
  error: string;
}

export interface MigrationStateRecord {
  key: string; // `migration_state:${userId}`
  kind: 'migration_state';
  userId: string;
  status: 'idle' | 'running' | 'partial_failure' | 'completed';
  mode: 'upload_local' | 'pull_cloud' | 'merge_both' | 'both_empty' | 'retry_pending' | null;
  snapshotId: string | null;
  reusedExistingSnapshot?: boolean;
  startedAt: string | null;
  updatedAt: string;
  completedAt: string | null;
  failures: PersistedMigrationFailureItem[];
  lastError: string | null;
  lastResult: any | null;
}

export interface EntitySyncMetaRecord {
  key: string; // `entity_meta:${userId}:${entityType}:${entityId}`
  kind: 'entity_meta';
  userId: string;
  entityType: SyncTrackedEntityType;
  entityId: string;
  remoteVersion: number;
  contentHash: string;
  remoteUpdatedAt: string;
  deletedAt: string | null;
}

export interface SyncQueueItem {
  queueKey: string; // `${entityType}:${entityId}`
  entityType: SyncTrackedEntityType;
  entityId: string;
  operation: 'upsert' | 'delete';
  baseVersion: number | null;
  queuedAt: number;
  retryCount: number;
  lastError: string | null;
}

export interface SyncConflictRecord {
  conflictId: string; // `${userId}:${entityType}:${entityId}`
  userId: string;
  entityType: CloudSyncEntityType;
  entityId: string;
  label: string;
  localPayload: any;
  remotePayload: any;
  localUpdatedAt: number | null;
  remoteUpdatedAt: string | null;
  remoteVersion: number;
  detectedAt: string;
  reason: 'migration_collision' | 'concurrent_edit' | 'delete_vs_edit';
  status: 'pending' | 'resolved';
}

export interface RecoverySnapshotCounts {
  books: number;
  stories: number;
  importedSources: number;
  characters: number;
  backgrounds: number;
  scenes: number;
  diaryEntries: number;
  interactions: number;
  customFonts: number;
  worldMaps?: number;
  mapLocations?: number;
  mapMarkers?: number;
  blobs: number;
}

export interface RecoverySnapshotRecord {
  id: string;
  label: string;
  reason: 'pre_migration' | 'pre_sync' | 'pre_conflict_resolution' | 'pre_restore' | 'manual';
  userId: string | null;
  createdAt: number;
  counts: RecoverySnapshotCounts;
  snapshotData: WorkspaceSafetySnapshot;
}

export interface ISyncStateStore {
  getOrCreateDeviceId(): Promise<string>;
  getAccountSyncMeta(userId: string): Promise<AccountSyncMetaRecord | null>;
  saveAccountSyncMeta(record: AccountSyncMetaRecord): Promise<void>;
  getMigrationState(userId: string): Promise<MigrationStateRecord | null>;
  saveMigrationState(record: MigrationStateRecord): Promise<void>;
  clearMigrationState(userId: string): Promise<void>;
  getEntitySyncMeta(
    userId: string,
    entityType: SyncTrackedEntityType,
    entityId: string
  ): Promise<EntitySyncMetaRecord | null>;
  saveEntitySyncMeta(record: EntitySyncMetaRecord): Promise<void>;
  deleteEntitySyncMeta(
    userId: string,
    entityType: SyncTrackedEntityType,
    entityId: string
  ): Promise<void>;
  listEntitySyncMetaForUser(
    userId: string,
    entityType?: SyncTrackedEntityType
  ): Promise<EntitySyncMetaRecord[]>;

  enqueueSyncMutation(item: SyncQueueItem): Promise<void>;
  listSyncQueue(): Promise<SyncQueueItem[]>;
  removeSyncQueueItem(queueKey: string): Promise<void>;

  saveSyncConflict(conflict: SyncConflictRecord): Promise<void>;
  listSyncConflicts(userId: string, pendingOnly?: boolean): Promise<SyncConflictRecord[]>;
  deleteSyncConflict(conflictId: string): Promise<void>;

  saveRecoverySnapshot(snapshot: RecoverySnapshotRecord): Promise<void>;
  getRecoverySnapshot(id: string): Promise<RecoverySnapshotRecord | null>;
  listRecoverySnapshots(): Promise<Omit<RecoverySnapshotRecord, 'snapshotData'>[]>;
  deleteRecoverySnapshot(id: string): Promise<void>;
}

const DEVICE_ID_META_KEY = 'device_identity_v1';
const MAX_LOCAL_RECOVERY_SNAPSHOTS = 12;

export function makeAccountMetaKey(userId: string): string {
  return `account_state:${userId}`;
}

export function makeMigrationStateKey(userId: string): string {
  return `migration_state:${userId}`;
}

export function makeEntityMetaKey(
  userId: string,
  entityType: SyncTrackedEntityType,
  entityId: string
): string {
  return `entity_meta:${userId}:${entityType}:${entityId}`;
}

export function makeQueueKey(entityType: SyncTrackedEntityType, entityId: string): string {
  return `${entityType}:${entityId}`;
}

export function makeConflictId(
  userId: string,
  entityType: CloudSyncEntityType,
  entityId: string
): string {
  return `${userId}:${entityType}:${entityId}`;
}

function generateDeviceId(): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `dev_${rand}`;
}

/**
 * IndexedDB-backed sync state store using NovelCraft's additive v7 stores.
 */
export class RepositorySyncStateStore implements ISyncStateStore {
  constructor(private repo: IAssetRepository = assetRepository) {}

  async getOrCreateDeviceId(): Promise<string> {
    if (typeof this.repo.getSyncStoreRecord === 'function') {
      const existing = await this.repo.getSyncStoreRecord<{ key: string; deviceId: string }>(
        'sync_meta',
        DEVICE_ID_META_KEY
      );
      if (existing?.deviceId) return existing.deviceId;
      const deviceId = generateDeviceId();
      await this.repo.putSyncStoreRecord?.('sync_meta', {
        key: DEVICE_ID_META_KEY,
        deviceId,
        createdAt: Date.now(),
      });
      return deviceId;
    }
    return generateDeviceId();
  }

  async getAccountSyncMeta(userId: string): Promise<AccountSyncMetaRecord | null> {
    if (typeof this.repo.getSyncStoreRecord !== 'function') return null;
    return this.repo.getSyncStoreRecord<AccountSyncMetaRecord>(
      'sync_meta',
      makeAccountMetaKey(userId)
    );
  }

  async saveAccountSyncMeta(record: AccountSyncMetaRecord): Promise<void> {
    await this.repo.putSyncStoreRecord?.('sync_meta', record);
  }

  async getMigrationState(userId: string): Promise<MigrationStateRecord | null> {
    if (typeof this.repo.getSyncStoreRecord !== 'function') return null;
    return this.repo.getSyncStoreRecord<MigrationStateRecord>(
      'sync_meta',
      makeMigrationStateKey(userId)
    );
  }

  async saveMigrationState(record: MigrationStateRecord): Promise<void> {
    await this.repo.putSyncStoreRecord?.('sync_meta', record);
  }

  async clearMigrationState(userId: string): Promise<void> {
    await this.repo.deleteSyncStoreRecord?.('sync_meta', makeMigrationStateKey(userId));
  }

  async getEntitySyncMeta(
    userId: string,
    entityType: SyncTrackedEntityType,
    entityId: string
  ): Promise<EntitySyncMetaRecord | null> {
    if (typeof this.repo.getSyncStoreRecord !== 'function') return null;
    return this.repo.getSyncStoreRecord<EntitySyncMetaRecord>(
      'sync_meta',
      makeEntityMetaKey(userId, entityType, entityId)
    );
  }

  async saveEntitySyncMeta(record: EntitySyncMetaRecord): Promise<void> {
    await this.repo.putSyncStoreRecord?.('sync_meta', record);
  }

  async deleteEntitySyncMeta(
    userId: string,
    entityType: SyncTrackedEntityType,
    entityId: string
  ): Promise<void> {
    await this.repo.deleteSyncStoreRecord?.(
      'sync_meta',
      makeEntityMetaKey(userId, entityType, entityId)
    );
  }

  async listEntitySyncMetaForUser(
    userId: string,
    entityType?: SyncTrackedEntityType
  ): Promise<EntitySyncMetaRecord[]> {
    if (typeof this.repo.getAllSyncStoreRecords !== 'function') return [];
    const all = await this.repo.getAllSyncStoreRecords<any>('sync_meta');
    return all.filter(
      (item): item is EntitySyncMetaRecord =>
        item?.kind === 'entity_meta' &&
        item.userId === userId &&
        (!entityType || item.entityType === entityType)
    );
  }

  async enqueueSyncMutation(item: SyncQueueItem): Promise<void> {
    await this.repo.putSyncStoreRecord?.('sync_queue', item);
  }

  async listSyncQueue(): Promise<SyncQueueItem[]> {
    if (typeof this.repo.getAllSyncStoreRecords !== 'function') return [];
    const items = await this.repo.getAllSyncStoreRecords<SyncQueueItem>('sync_queue');
    return items.sort((a, b) => a.queuedAt - b.queuedAt);
  }

  async removeSyncQueueItem(queueKey: string): Promise<void> {
    await this.repo.deleteSyncStoreRecord?.('sync_queue', queueKey);
  }

  async saveSyncConflict(conflict: SyncConflictRecord): Promise<void> {
    await this.repo.putSyncStoreRecord?.('sync_conflicts', conflict);
  }

  async listSyncConflicts(userId: string, pendingOnly = true): Promise<SyncConflictRecord[]> {
    if (typeof this.repo.getAllSyncStoreRecords !== 'function') return [];
    const all = await this.repo.getAllSyncStoreRecords<SyncConflictRecord>('sync_conflicts');
    return all
      .filter((c) => c.userId === userId && (!pendingOnly || c.status === 'pending'))
      .sort((a, b) => b.detectedAt.localeCompare(a.detectedAt));
  }

  async deleteSyncConflict(conflictId: string): Promise<void> {
    await this.repo.deleteSyncStoreRecord?.('sync_conflicts', conflictId);
  }

  async saveRecoverySnapshot(snapshot: RecoverySnapshotRecord): Promise<void> {
    await this.repo.putSyncStoreRecord?.('recovery_snapshots', snapshot);
    // Keep local snapshot storage bounded (retain newest snapshots without touching user data)
    const all = await this.listRecoverySnapshots();
    if (all.length > MAX_LOCAL_RECOVERY_SNAPSHOTS) {
      const toPrune = all.slice(MAX_LOCAL_RECOVERY_SNAPSHOTS);
      for (const old of toPrune) {
        await this.deleteRecoverySnapshot(old.id);
      }
    }
  }

  async getRecoverySnapshot(id: string): Promise<RecoverySnapshotRecord | null> {
    if (typeof this.repo.getSyncStoreRecord !== 'function') return null;
    return this.repo.getSyncStoreRecord<RecoverySnapshotRecord>('recovery_snapshots', id);
  }

  async listRecoverySnapshots(): Promise<Omit<RecoverySnapshotRecord, 'snapshotData'>[]> {
    if (typeof this.repo.getAllSyncStoreRecords !== 'function') return [];
    const all = await this.repo.getAllSyncStoreRecords<RecoverySnapshotRecord>('recovery_snapshots');
    return all
      .map(({ snapshotData: _omit, ...meta }) => meta)
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  async deleteRecoverySnapshot(id: string): Promise<void> {
    await this.repo.deleteSyncStoreRecord?.('recovery_snapshots', id);
  }
}

/**
 * Deterministic in-memory SyncStateStore for automated tests.
 */
export class InMemorySyncStateStore implements ISyncStateStore {
  private deviceId: string;
  private meta = new Map<string, any>();
  private queue = new Map<string, SyncQueueItem>();
  private conflicts = new Map<string, SyncConflictRecord>();
  private snapshots = new Map<string, RecoverySnapshotRecord>();

  constructor(deviceId = 'test_device_1') {
    this.deviceId = deviceId;
  }

  async getOrCreateDeviceId(): Promise<string> {
    return this.deviceId;
  }

  async getAccountSyncMeta(userId: string): Promise<AccountSyncMetaRecord | null> {
    return (this.meta.get(makeAccountMetaKey(userId)) as AccountSyncMetaRecord) ?? null;
  }

  async saveAccountSyncMeta(record: AccountSyncMetaRecord): Promise<void> {
    this.meta.set(record.key, record);
  }

  async getMigrationState(userId: string): Promise<MigrationStateRecord | null> {
    return (this.meta.get(makeMigrationStateKey(userId)) as MigrationStateRecord) ?? null;
  }

  async saveMigrationState(record: MigrationStateRecord): Promise<void> {
    this.meta.set(record.key, record);
  }

  async clearMigrationState(userId: string): Promise<void> {
    this.meta.delete(makeMigrationStateKey(userId));
  }

  async getEntitySyncMeta(
    userId: string,
    entityType: SyncTrackedEntityType,
    entityId: string
  ): Promise<EntitySyncMetaRecord | null> {
    return (
      (this.meta.get(makeEntityMetaKey(userId, entityType, entityId)) as EntitySyncMetaRecord) ??
      null
    );
  }

  async saveEntitySyncMeta(record: EntitySyncMetaRecord): Promise<void> {
    this.meta.set(record.key, record);
  }

  async deleteEntitySyncMeta(
    userId: string,
    entityType: SyncTrackedEntityType,
    entityId: string
  ): Promise<void> {
    this.meta.delete(makeEntityMetaKey(userId, entityType, entityId));
  }

  async listEntitySyncMetaForUser(
    userId: string,
    entityType?: SyncTrackedEntityType
  ): Promise<EntitySyncMetaRecord[]> {
    return Array.from(this.meta.values()).filter(
      (item): item is EntitySyncMetaRecord =>
        item?.kind === 'entity_meta' &&
        item.userId === userId &&
        (!entityType || item.entityType === entityType)
    );
  }

  async enqueueSyncMutation(item: SyncQueueItem): Promise<void> {
    this.queue.set(item.queueKey, item);
  }

  async listSyncQueue(): Promise<SyncQueueItem[]> {
    return Array.from(this.queue.values()).sort((a, b) => a.queuedAt - b.queuedAt);
  }

  async removeSyncQueueItem(queueKey: string): Promise<void> {
    this.queue.delete(queueKey);
  }

  async saveSyncConflict(conflict: SyncConflictRecord): Promise<void> {
    this.conflicts.set(conflict.conflictId, conflict);
  }

  async listSyncConflicts(userId: string, pendingOnly = true): Promise<SyncConflictRecord[]> {
    return Array.from(this.conflicts.values())
      .filter((c) => c.userId === userId && (!pendingOnly || c.status === 'pending'))
      .sort((a, b) => b.detectedAt.localeCompare(a.detectedAt));
  }

  async deleteSyncConflict(conflictId: string): Promise<void> {
    this.conflicts.delete(conflictId);
  }

  async saveRecoverySnapshot(snapshot: RecoverySnapshotRecord): Promise<void> {
    this.snapshots.set(snapshot.id, snapshot);
  }

  async getRecoverySnapshot(id: string): Promise<RecoverySnapshotRecord | null> {
    return this.snapshots.get(id) ?? null;
  }

  async listRecoverySnapshots(): Promise<Omit<RecoverySnapshotRecord, 'snapshotData'>[]> {
    return Array.from(this.snapshots.values())
      .map(({ snapshotData: _omit, ...meta }) => meta)
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  async deleteRecoverySnapshot(id: string): Promise<void> {
    this.snapshots.delete(id);
  }
}

export const syncStateStore: ISyncStateStore = new RepositorySyncStateStore(assetRepository);
