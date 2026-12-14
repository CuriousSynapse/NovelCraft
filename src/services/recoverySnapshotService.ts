import type { BookRecord } from '../types/vn';
import { assetRepository, IAssetRepository } from './storage/assetRepository';
import {
  createWorkspaceSafetySnapshot,
  LocalStorageLike,
  restoreWorkspaceSafetySnapshot,
  WorkspaceSafetySnapshot,
} from './workspaceBackupService';
import {
  ISyncStateStore,
  makeQueueKey,
  RecoverySnapshotCounts,
  RecoverySnapshotRecord,
  syncStateStore,
  SyncTrackedEntityType,
} from './syncStateStore';
import {
  isLocalStorageKeySyncable,
  isSettingKeySyncable,
  mergeRemoteBookPreservingLocalSecrets,
  mergeRemoteSettingPreservingLocalSecrets,
  sanitizeBookForCloud,
  sanitizeSettingForCloud,
} from './syncSecretSanitizer';
import { CloudSyncEntityType, computeCanonicalContentHash } from './cloudSyncRepository';
import { runWithSyncTrackingSuppressed } from './syncChangeTracker';

export type RecoverySnapshotSummary = Omit<RecoverySnapshotRecord, 'snapshotData'>;

export interface CreateRecoverySnapshotOptions {
  label?: string;
  reason?: RecoverySnapshotRecord['reason'];
  userId?: string | null;
  repo?: IAssetRepository;
  syncStore?: ISyncStateStore;
  storage?: LocalStorageLike | null;
}

export interface RestoreRecoverySnapshotOptions {
  snapshotId: string;
  userId?: string | null;
  createPreRestoreBackup?: boolean;
  preserveDeviceApiKeys?: boolean;
  enqueueSyncDiff?: boolean;
  repo?: IAssetRepository;
  syncStore?: ISyncStateStore;
  storage?: LocalStorageLike | null;
}

export interface RestoreRecoverySnapshotResult {
  ok: boolean;
  restoredSnapshotId: string;
  restoredLabel: string;
  preRestoreSnapshotId: string | null;
  queuedSyncMutations: number;
  counts: RecoverySnapshotCounts;
}

function buildCounts(snapshot: WorkspaceSafetySnapshot): RecoverySnapshotCounts {
  return {
    books: snapshot.books.length,
    stories: snapshot.stories.length,
    importedSources: snapshot.importedSources.length,
    characters: snapshot.characters.length,
    backgrounds: snapshot.backgrounds.length,
    scenes: snapshot.scenes.length,
    diaryEntries: snapshot.diaryEntries?.length || 0,
    interactions: snapshot.interactions?.length || 0,
    customFonts: snapshot.customFonts?.length || 0,
    blobs: snapshot.blobs.length,
  };
}

function generateSnapshotId(reason: RecoverySnapshotRecord['reason']): string {
  const rand = Math.random().toString(36).slice(2, 7);
  return `snap_${reason}_${Date.now()}_${rand}`;
}

/**
 * Captures a complete, self-contained local recovery checkpoint of the workspace
 * inside the additive IndexedDB v7 `recovery_snapshots` store.
 */
export async function createRecoverySnapshot(
  options: CreateRecoverySnapshotOptions = {}
): Promise<RecoverySnapshotRecord> {
  const repo = options.repo || assetRepository;
  const syncStore = options.syncStore || syncStateStore;
  const reason = options.reason || 'manual';
  const label =
    options.label?.trim() ||
    (reason === 'manual'
      ? `Manual Checkpoint (${new Date().toLocaleString()})`
      : `Safety Checkpoint (${reason})`);

  const snapshotData = await createWorkspaceSafetySnapshot(repo, options.storage);
  const existing = await syncStore.listRecoverySnapshots();
  const maxExistingTs = existing.reduce((max, s) => Math.max(max, s.createdAt), 0);
  const createdAt = Math.max(snapshotData.capturedAt || Date.now(), maxExistingTs + 1);
  const record: RecoverySnapshotRecord = {
    id: generateSnapshotId(reason),
    label,
    reason,
    userId: options.userId ?? null,
    createdAt,
    counts: buildCounts(snapshotData),
    snapshotData,
  };

  await syncStore.saveRecoverySnapshot(record);
  return record;
}

/**
 * Lists metadata for all saved local recovery snapshots (newest first).
 */
export async function listRecoverySnapshots(options?: {
  syncStore?: ISyncStateStore;
}): Promise<RecoverySnapshotSummary[]> {
  const syncStore = options?.syncStore || syncStateStore;
  return syncStore.listRecoverySnapshots();
}

/**
 * Removes a single recovery snapshot by ID without touching active workspace data.
 */
export async function deleteRecoverySnapshot(
  snapshotId: string,
  options?: { syncStore?: ISyncStateStore }
): Promise<void> {
  const syncStore = options?.syncStore || syncStateStore;
  await syncStore.deleteRecoverySnapshot(snapshotId);
}

/**
 * Prepares a snapshot copy that preserves the current device's local API keys
 * (DeepSeek, Fish Audio, Gemini) whenever the snapshot lacks them.
 */
async function prepareSnapshotPreservingLocalSecrets(
  snapshot: WorkspaceSafetySnapshot,
  repo: IAssetRepository
): Promise<WorkspaceSafetySnapshot> {
  const [currentBooks, currentAiConfig] = await Promise.all([
    repo.getBooks(),
    repo.getSetting('ai_config'),
  ]);
  const currentBookMap = new Map<string, BookRecord>(currentBooks.map((b) => [b.id, b]));

  const mergedBooks = snapshot.books.map((book) =>
    mergeRemoteBookPreservingLocalSecrets(book, currentBookMap.get(book.id) || null)
  );

  let foundAiSetting = false;
  const mergedSettings = snapshot.settings.map((entry) => {
    if (entry.key === 'ai_config') {
      foundAiSetting = true;
      return {
        key: entry.key,
        value: mergeRemoteSettingPreservingLocalSecrets('ai_config', entry.value, currentAiConfig),
      };
    }
    return entry;
  });

  if (!foundAiSetting && currentAiConfig) {
    mergedSettings.push({
      key: 'ai_config',
      value: mergeRemoteSettingPreservingLocalSecrets('ai_config', {}, currentAiConfig),
    });
  }

  return {
    ...snapshot,
    books: mergedBooks,
    settings: mergedSettings,
  };
}

/**
 * Computes the incremental diff between the restored snapshot and the user's
 * last-known cloud `entity_meta` so restored changes sync cleanly on the next cycle.
 */
async function enqueueRestoredWorkspaceDiff(params: {
  userId: string;
  snapshot: WorkspaceSafetySnapshot;
  syncStore: ISyncStateStore;
}): Promise<number> {
  const { userId, snapshot, syncStore } = params;
  const accountMeta = await syncStore.getAccountSyncMeta(userId);
  if (!accountMeta?.migrationCompletedAt) return 0;

  const allMeta = await syncStore.listEntitySyncMetaForUser(userId);
  const metaByType = new Map<SyncTrackedEntityType, Map<string, (typeof allMeta)[number]>>();
  for (const m of allMeta) {
    if (!metaByType.has(m.entityType)) metaByType.set(m.entityType, new Map());
    metaByType.get(m.entityType)!.set(m.entityId, m);
  }

  let queued = 0;
  const now = Date.now();

  const diffEntityGroup = async (
    entityType: CloudSyncEntityType,
    items: Array<{ id: string; payload: any }>
  ) => {
    const trackedMap = metaByType.get(entityType) || new Map();
    const presentIds = new Set<string>();

    for (const item of items) {
      presentIds.add(item.id);
      const normalized =
        entityType === 'books'
          ? sanitizeBookForCloud(item.payload as BookRecord)
          : entityType === 'user_settings'
          ? sanitizeSettingForCloud(item.id, item.payload)
          : item.payload;
      const hash = await computeCanonicalContentHash(normalized);
      const prev = trackedMap.get(item.id);

      if (!prev || prev.deletedAt !== null || prev.contentHash !== hash) {
        await syncStore.enqueueSyncMutation({
          queueKey: makeQueueKey(entityType, item.id),
          entityType,
          entityId: item.id,
          operation: 'upsert',
          baseVersion: prev ? prev.remoteVersion : null,
          queuedAt: now,
          retryCount: 0,
          lastError: null,
        });
        queued++;
      }
    }

    for (const [trackedId, prev] of trackedMap.entries()) {
      if (prev.deletedAt === null && !presentIds.has(trackedId)) {
        await syncStore.enqueueSyncMutation({
          queueKey: makeQueueKey(entityType, trackedId),
          entityType,
          entityId: trackedId,
          operation: 'delete',
          baseVersion: prev.remoteVersion,
          queuedAt: now,
          retryCount: 0,
          lastError: null,
        });
        queued++;
      }
    }
  };

  // Queue blobs first so any newly restored binary assets upload before referencing entities
  const trackedBlobs = metaByType.get('asset_blobs') || new Map();
  for (const b of snapshot.blobs) {
    const prev = trackedBlobs.get(b.id);
    if (!prev || prev.deletedAt !== null) {
      await syncStore.enqueueSyncMutation({
        queueKey: makeQueueKey('asset_blobs', b.id),
        entityType: 'asset_blobs',
        entityId: b.id,
        operation: 'upsert',
        baseVersion: prev ? prev.remoteVersion : null,
        queuedAt: now,
        retryCount: 0,
        lastError: null,
      });
      queued++;
    }
  }

  await diffEntityGroup(
    'books',
    snapshot.books.map((b) => ({ id: b.id, payload: b }))
  );
  await diffEntityGroup(
    'stories',
    snapshot.stories.map((s) => ({ id: s.id, payload: s }))
  );
  await diffEntityGroup(
    'imported_sources',
    snapshot.importedSources.map((src) => ({ id: src.id, payload: src }))
  );
  await diffEntityGroup(
    'characters',
    snapshot.characters.map((c) => ({ id: c.id, payload: c }))
  );
  await diffEntityGroup(
    'backgrounds',
    snapshot.backgrounds.map((bg) => ({ id: bg.id, payload: bg }))
  );
  await diffEntityGroup(
    'scenes',
    snapshot.scenes.map((sc) => ({ id: sc.id, payload: sc }))
  );
  await diffEntityGroup(
    'diary_entries',
    (snapshot.diaryEntries || []).map((d) => ({ id: d.id, payload: d }))
  );
  await diffEntityGroup(
    'interactions',
    (snapshot.interactions || []).map((i) => ({ id: i.id, payload: i }))
  );
  await diffEntityGroup(
    'custom_fonts',
    (snapshot.customFonts || []).map((f) => ({ id: f.id, payload: f }))
  );
  await diffEntityGroup(
    'user_settings',
    snapshot.settings
      .filter((s) => isSettingKeySyncable(s.key))
      .map((s) => ({ id: s.key, payload: s.value }))
  );
  await diffEntityGroup(
    'user_preferences',
    snapshot.localStorageEntries
      .filter((e) => isLocalStorageKeySyncable(e.key))
      .map((e) => ({ id: e.key, payload: e.value }))
  );

  return queued;
}

/**
 * Safely restores a saved local recovery checkpoint into the active workspace:
 * 1. Automatically creates a `pre_restore` undo checkpoint before mutating storage.
 * 2. Preserves device-local API keys (DeepSeek, Fish Audio, Gemini).
 * 3. Restores all IndexedDB workspace stores and syncable localStorage keys atomically
 *    while sync tracking is suppressed, then enqueues the clean diff for cloud sync.
 */
export async function restoreRecoverySnapshot(
  options: RestoreRecoverySnapshotOptions
): Promise<RestoreRecoverySnapshotResult> {
  const repo = options.repo || assetRepository;
  const syncStore = options.syncStore || syncStateStore;
  const target = await syncStore.getRecoverySnapshot(options.snapshotId);

  if (!target) {
    throw new Error(`Recovery snapshot "${options.snapshotId}" was not found.`);
  }

  let preRestoreSnapshotId: string | null = null;
  if (options.createPreRestoreBackup !== false) {
    const undoCheckpoint = await createRecoverySnapshot({
      label: `Before Restoring "${target.label}"`,
      reason: 'pre_restore',
      userId: options.userId ?? target.userId ?? null,
      repo,
      syncStore,
      storage: options.storage,
    });
    preRestoreSnapshotId = undoCheckpoint.id;
  }

  const snapshotToApply =
    options.preserveDeviceApiKeys !== false
      ? await prepareSnapshotPreservingLocalSecrets(target.snapshotData, repo)
      : target.snapshotData;

  await runWithSyncTrackingSuppressed(async () => {
    await restoreWorkspaceSafetySnapshot(repo, snapshotToApply, options.storage);
  });

  let queuedSyncMutations = 0;
  if (options.enqueueSyncDiff !== false && options.userId) {
    queuedSyncMutations = await enqueueRestoredWorkspaceDiff({
      userId: options.userId,
      snapshot: snapshotToApply,
      syncStore,
    });
  }

  return {
    ok: true,
    restoredSnapshotId: target.id,
    restoredLabel: target.label,
    preRestoreSnapshotId,
    queuedSyncMutations,
    counts: target.counts,
  };
}
