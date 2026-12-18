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
import {
  createWorkspaceSafetySnapshot,
  LocalStorageLike,
} from './workspaceBackupService';
import { getAllDiaryEntries, saveDiaryEntryRecord } from './diaryService';
import {
  CUSTOM_FONTS_FALLBACK_SETTING_KEY,
  listCustomFonts,
} from './customFontService';
import {
  listAllInteractionAssets,
  saveInteractionAssetRecord,
} from './interactionAssetService';
import {
  listAllMapLocations,
  listAllMapMarkers,
  listAllWorldMaps,
  saveMapLocationRecord,
  saveMapMarkerRecord,
  saveWorldMapRecord,
} from './worldMapService';
import { DEFAULT_PARCHMENT_BLOB_ID } from './diaryTimelineService';
import {
  collectAllWorkspaceBlobIds,
  isLocalStorageKeySyncable,
  isSettingKeySyncable,
  mergeRemoteBookPreservingLocalSecrets,
  mergeRemoteSettingPreservingLocalSecrets,
  sanitizeBookForCloud,
  sanitizeSettingForCloud,
} from './syncSecretSanitizer';
import {
  ALL_CLOUD_SYNC_ENTITY_TYPES,
  CloudEntityMetaRow,
  CloudEntityRow,
  CloudSchemaHealthResult,
  CloudSyncEntityType,
  cloudSyncRepository,
  CloudWorkspaceSummary,
  computeCanonicalContentHash,
} from './cloudSyncRepository';
import {
  CloudAssetBlobRecord,
  cloudStorageService,
} from './cloudStorageService';
import {
  AccountSyncMetaRecord,
  EntitySyncMetaRecord,
  ISyncStateStore,
  makeAccountMetaKey,
  makeConflictId,
  makeEntityMetaKey,
  makeMigrationStateKey,
  MigrationStateRecord,
  RecoverySnapshotRecord,
  SyncConflictRecord,
  syncStateStore,
  SyncTrackedEntityType,
} from './syncStateStore';

export type MigrationScenario =
  | 'schema_not_ready'
  | 'already_migrated'
  | 'incomplete_migration'
  | 'local_to_cloud'
  | 'cloud_to_local'
  | 'both_have_data'
  | 'both_empty';

export type MigrationExecutionMode =
  | 'upload_local'
  | 'pull_cloud'
  | 'merge_both'
  | 'both_empty'
  | 'retry_pending';

export interface LocalWorkspaceInventoryCounts {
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
  settings: number;
  preferences: number;
  blobs: number;
  totalBlobBytes: number;
  bookTitles: string[];
}

export interface PendingRecoveryItem {
  scope: 'blob' | CloudSyncEntityType;
  id: string;
  label: string;
  reason: 'missing_in_cloud' | 'local_fast_forward' | 'cloud_conflict' | 'missing_storage_object';
}

export interface PendingRecoverySummary {
  missingInCloud: PendingRecoveryItem[];
  fastForwardUpdates: PendingRecoveryItem[];
  conflictingInCloud: PendingRecoveryItem[];
  missingMediaBlobs: PendingRecoveryItem[];
  matchedRecordsCount: number;
  verifiedMediaCount: number;
  totalPendingCount: number;
  storageObjectsChecked: boolean;
}

export interface MigrationPlanInspection {
  userId: string;
  scenario: MigrationScenario;
  recommendedMode: MigrationExecutionMode | null;
  schemaHealth: CloudSchemaHealthResult;
  local: LocalWorkspaceInventoryCounts;
  cloud: CloudWorkspaceSummary | null;
  existingAccountMeta: AccountSyncMetaRecord | null;
  persistedMigrationState?: MigrationStateRecord | null;
  existingPreMigrationSnapshot?: Omit<RecoverySnapshotRecord, 'snapshotData'> | null;
  pendingRecoverySummary?: PendingRecoverySummary | null;
  hasLocalData: boolean;
  hasCloudData: boolean;
}

export interface MigrationProgressEvent {
  phase:
    | 'snapshot'
    | 'uploading_blobs'
    | 'downloading_blobs'
    | 'syncing_records'
    | 'verifying'
    | 'complete';
  percent: number;
  message: string;
  current?: number;
  total?: number;
  entityType?: CloudSyncEntityType | 'asset_blobs';
  entityLabel?: string;
}

export interface MigrationFailureItem {
  scope: 'blob' | CloudSyncEntityType;
  id: string;
  error: string;
  label?: string;
}

export interface EntityVerificationBreakdown {
  local: number;
  verified: number;
  missing: number;
  mismatched: number;
}

export interface MigrationVerificationReport {
  verified: boolean;
  checkedBookIds: string[];
  missingBookIds: string[];
  mismatchedBookIds: string[];
  checkedStoryIds: string[];
  missingStoryIds: string[];
  mismatchedStoryIds: string[];
  checkedEntityCounts: Record<CloudSyncEntityType, EntityVerificationBreakdown>;
  checkedMediaCount: number;
  verifiedMediaCount: number;
  missingMediaBlobIds: string[];
  missingStorageObjectBlobIds: string[];
  storageObjectsVerified: boolean;
  unresolvedConflictCount: number;
  cloudSummaryAfter: CloudWorkspaceSummary;
}

export interface MigrationExecutionResult {
  ok: boolean;
  mode: MigrationExecutionMode;
  snapshotId: string;
  reusedExistingSnapshot: boolean;
  uploadedRecords: number;
  downloadedRecords: number;
  unchangedRecords: number;
  uploadedBlobs: number;
  deduplicatedBlobs: number;
  downloadedBlobs: number;
  conflictsCreated: SyncConflictRecord[];
  failures: MigrationFailureItem[];
  verification: MigrationVerificationReport | null;
  completedAt: string | null;
}

export interface LocalWorkspaceSnapshotData {
  books: BookRecord[];
  stories: ImportedStoryRecord[];
  importedSources: ImportedSourceRecord[];
  characters: CharacterAsset[];
  backgrounds: BackgroundAsset[];
  scenes: SceneConfig[];
  diaryEntries: DiaryEntry[];
  interactions: InteractionAsset[];
  customFonts: CustomFontAsset[];
  worldMaps: WorldMapRecord[];
  mapLocations: MapLocationRecord[];
  mapMarkers: MapMarkerRecord[];
  syncableSettings: Array<{ key: string; value: any }>;
  syncablePreferences: Array<{ key: string; value: string }>;
  blobs: Array<{ blobId: string; blob: Blob }>;
}

export interface MigrationTargetItem {
  scope: 'blob' | CloudSyncEntityType;
  id: string;
}

function resolveBrowserStorage(storage?: LocalStorageLike | null): LocalStorageLike | null {
  if (storage !== undefined) return storage;
  if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  if (typeof globalThis !== 'undefined' && (globalThis as any).localStorage) {
    return (globalThis as any).localStorage as LocalStorageLike;
  }
  return null;
}

export function collectSyncableLocalPreferences(
  storage?: LocalStorageLike | null
): Array<{ key: string; value: string }> {
  const target = resolveBrowserStorage(storage);
  if (!target) return [];
  const entries: Array<{ key: string; value: string }> = [];
  const seen = new Set<string>();

  const consider = (key: string | null) => {
    if (!key || seen.has(key)) return;
    seen.add(key);
    if (!isLocalStorageKeySyncable(key)) return;
    const val = target.getItem(key);
    if (typeof val === 'string') {
      entries.push({ key, value: val });
    }
  };

  if (typeof target.keys === 'function') {
    for (const k of target.keys()) consider(k);
  } else if (typeof target.length === 'number' && typeof target.key === 'function') {
    for (let i = 0; i < target.length; i++) {
      consider(target.key(i));
    }
  }
  return entries.sort((a, b) => a.key.localeCompare(b.key));
}

async function readSyncableSettings(repo: IAssetRepository): Promise<Array<{ key: string; value: any }>> {
  if (typeof repo.getAllSettings === 'function') {
    const all = await repo.getAllSettings();
    return all.filter((entry) => isSettingKeySyncable(entry.key));
  }
  const results: Array<{ key: string; value: any }> = [];
  for (const key of ['ai_config', 'canon_knowledge_collections_v1', 'canon_external_cache_v1']) {
    const val = await repo.getSetting(key);
    if (val !== null && val !== undefined) {
      results.push({ key, value: val });
    }
  }
  return results;
}

/**
 * Reads the complete local workspace (without mutating anything) for migration preview or upload.
 */
export async function readLocalWorkspaceForMigration(
  repo: IAssetRepository = assetRepository,
  storage?: LocalStorageLike | null
): Promise<LocalWorkspaceSnapshotData> {
  const [
    books,
    stories,
    importedSources,
    backgrounds,
    characters,
    scenes,
    syncableSettings,
    diaryEntries,
    customFonts,
    interactions,
    worldMaps,
    mapLocations,
    mapMarkers,
  ] = await Promise.all([
    repo.getBooks(),
    repo.getImportedStories(),
    repo.getImportedSources(),
    repo.getBackgrounds(),
    repo.getCharacters(),
    repo.getScenes(),
    readSyncableSettings(repo),
    getAllDiaryEntries(repo),
    listCustomFonts(repo),
    listAllInteractionAssets(repo),
    listAllWorldMaps(repo),
    listAllMapLocations(repo),
    listAllMapMarkers(repo),
  ]);

  const syncablePreferences = collectSyncableLocalPreferences(storage);

  const extraBlobIds: string[] = [];
  if (typeof repo.getAllBlobIds === 'function') {
    extraBlobIds.push(...(await repo.getAllBlobIds()));
  }
  if (await repo.getBlob(DEFAULT_PARCHMENT_BLOB_ID)) {
    extraBlobIds.push(DEFAULT_PARCHMENT_BLOB_ID);
  }

  const allBlobIds = collectAllWorkspaceBlobIds({
    backgrounds,
    characters,
    interactions,
    customFonts,
    books,
    worldMaps,
    extraBlobIds,
  });

  const blobs: Array<{ blobId: string; blob: Blob }> = [];
  for (const blobId of allBlobIds) {
    const blob = await repo.getBlob(blobId);
    if (blob) {
      blobs.push({ blobId, blob });
    }
  }

  return {
    books,
    stories,
    importedSources,
    characters,
    backgrounds,
    scenes,
    diaryEntries,
    interactions,
    customFonts,
    worldMaps,
    mapLocations,
    mapMarkers,
    syncableSettings,
    syncablePreferences,
    blobs,
  };
}

function summarizeLocalWorkspace(data: LocalWorkspaceSnapshotData): LocalWorkspaceInventoryCounts {
  let totalBlobBytes = 0;
  for (const item of data.blobs) {
    totalBlobBytes += item.blob.size || 0;
  }
  return {
    books: data.books.length,
    stories: data.stories.length,
    importedSources: data.importedSources.length,
    characters: data.characters.length,
    backgrounds: data.backgrounds.length,
    scenes: data.scenes.length,
    diaryEntries: data.diaryEntries.length,
    interactions: data.interactions.length,
    customFonts: data.customFonts.length,
    worldMaps: data.worldMaps.length,
    mapLocations: data.mapLocations.length,
    mapMarkers: data.mapMarkers.length,
    settings: data.syncableSettings.length,
    preferences: data.syncablePreferences.length,
    blobs: data.blobs.length,
    totalBlobBytes,
    bookTitles: data.books.map((b) => b.title || b.id),
  };
}

function entityDisplayLabel(entityType: CloudSyncEntityType, id: string, payload: any): string {
  if (payload && typeof payload === 'object') {
    if (typeof payload.title === 'string' && payload.title.trim()) return payload.title.trim();
    if (typeof payload.name === 'string' && payload.name.trim()) return payload.name.trim();
    if (typeof payload.fontFamily === 'string' && payload.fontFamily.trim()) return payload.fontFamily.trim();
  }
  return `${entityType}: ${id}`;
}

function getLocalEntitiesByType(
  data: LocalWorkspaceSnapshotData,
  entityType: CloudSyncEntityType
): Array<{ id: string; payload: any }> {
  switch (entityType) {
    case 'books':
      return data.books.map((b) => ({ id: b.id, payload: b }));
    case 'stories':
      return data.stories.map((s) => ({ id: s.id, payload: s }));
    case 'imported_sources':
      return data.importedSources.map((s) => ({ id: s.id, payload: s }));
    case 'characters':
      return data.characters.map((c) => ({ id: c.id, payload: c }));
    case 'backgrounds':
      return data.backgrounds.map((b) => ({ id: b.id, payload: b }));
    case 'scenes':
      return data.scenes.map((s) => ({ id: s.id, payload: s }));
    case 'diary_entries':
      return data.diaryEntries.map((d) => ({ id: d.id, payload: d }));
    case 'interactions':
      return data.interactions.map((i) => ({ id: i.id, payload: i }));
    case 'custom_fonts':
      return data.customFonts.map((f) => ({ id: f.id, payload: f }));
    case 'world_maps':
      return data.worldMaps.map((m) => ({ id: m.id, payload: m }));
    case 'map_locations':
      return data.mapLocations.map((l) => ({ id: l.id, payload: l }));
    case 'map_markers':
      return data.mapMarkers.map((m) => ({ id: m.id, payload: m }));
    case 'user_settings':
      return data.syncableSettings.map((s) => ({ id: s.key, payload: s.value }));
    case 'user_preferences':
      return data.syncablePreferences.map((p) => ({ id: p.key, payload: p.value }));
  }
}

async function saveRemoteEntityLocally(params: {
  entityType: CloudSyncEntityType;
  id: string;
  payload: any;
  repo: IAssetRepository;
  storage: LocalStorageLike | null;
}): Promise<void> {
  const { entityType, id, payload, repo, storage } = params;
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
      const existingVal = await repo.getSetting(id);
      const merged = mergeRemoteSettingPreservingLocalSecrets(id, payload, existingVal);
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
}

async function computeLocalNormalizedHash(
  entityType: CloudSyncEntityType,
  id: string,
  payload: any
): Promise<string> {
  let normalized = payload;
  if (entityType === 'books') {
    normalized = sanitizeBookForCloud(payload as BookRecord);
  } else if (entityType === 'user_settings') {
    normalized = sanitizeSettingForCloud(id, payload);
  }
  return computeCanonicalContentHash(normalized);
}

/**
 * Finds the most recent valid `pre_migration` checkpoint for `userId` so retries reuse
 * the existing ~174 MB local backup instead of creating redundant duplicate snapshots.
 */
export async function findReusablePreMigrationSnapshot(params: {
  userId: string;
  syncStore?: ISyncStateStore;
}): Promise<Omit<RecoverySnapshotRecord, 'snapshotData'> | null> {
  const store = params.syncStore || syncStateStore;
  const snapshots = await store.listRecoverySnapshots();
  const candidates = snapshots.filter(
    (s) => s.reason === 'pre_migration' && s.userId === params.userId
  );

  for (const meta of candidates) {
    const full = await store.getRecoverySnapshot(meta.id);
    if (
      full &&
      full.snapshotData &&
      Array.isArray(full.snapshotData.books) &&
      Array.isArray(full.snapshotData.stories) &&
      Array.isArray(full.snapshotData.blobs)
    ) {
      return meta;
    }
  }
  return null;
}

/**
 * Computes a fast, metadata-only diff between local records and cloud metadata rows
 * (NEVER downloading multi-MB `payload` columns) to identify exact missing/pending items
 * after an interrupted or partial migration.
 */
export async function computePendingRecoverySummary(params: {
  userId: string;
  localData: LocalWorkspaceSnapshotData;
  syncStore: ISyncStateStore;
  client?: SupabaseClient;
  retryBaseDelayMs?: number;
}): Promise<PendingRecoverySummary> {
  const missingInCloud: PendingRecoveryItem[] = [];
  const fastForwardUpdates: PendingRecoveryItem[] = [];
  const conflictingInCloud: PendingRecoveryItem[] = [];
  const missingMediaBlobs: PendingRecoveryItem[] = [];
  let matchedRecordsCount = 0;

  const allLocalEntityMeta = await params.syncStore.listEntitySyncMetaForUser(params.userId);
  const localMetaByKey = new Map<string, EntitySyncMetaRecord>();
  for (const m of allLocalEntityMeta) {
    localMetaByKey.set(`${m.entityType}:${m.entityId}`, m);
  }

  for (const entityType of ALL_CLOUD_SYNC_ENTITY_TYPES) {
    const localItems = getLocalEntitiesByType(params.localData, entityType);
    if (localItems.length === 0) continue;

    const cloudMetaMap = await cloudSyncRepository.fetchCloudEntityMetaMap({
      userId: params.userId,
      entityType,
      includeDeleted: false,
      client: params.client,
      retryBaseDelayMs: params.retryBaseDelayMs,
    });

    for (const item of localItems) {
      const label = entityDisplayLabel(entityType, item.id, item.payload);
      const localHash = await computeLocalNormalizedHash(entityType, item.id, item.payload);
      const remoteMeta = cloudMetaMap.get(item.id);

      if (!remoteMeta || remoteMeta.deleted_at !== null) {
        missingInCloud.push({
          scope: entityType,
          id: item.id,
          label,
          reason: 'missing_in_cloud',
        });
        continue;
      }

      if (remoteMeta.content_hash === localHash) {
        matchedRecordsCount++;
        continue;
      }

      const knownMeta = localMetaByKey.get(`${entityType}:${item.id}`);
      if (
        knownMeta &&
        knownMeta.contentHash === remoteMeta.content_hash &&
        Number(knownMeta.remoteVersion) === Number(remoteMeta.version)
      ) {
        fastForwardUpdates.push({
          scope: entityType,
          id: item.id,
          label,
          reason: 'local_fast_forward',
        });
      } else {
        conflictingInCloud.push({
          scope: entityType,
          id: item.id,
          label,
          reason: 'cloud_conflict',
        });
      }
    }
  }

  // Check media blobs against `asset_blobs` AND actual private Storage objects
  const cloudBlobs = await cloudStorageService.listCloudAssetBlobs({
    userId: params.userId,
    includeDeleted: false,
    client: params.client,
  });
  const cloudBlobById = new Map<string, CloudAssetBlobRecord>();
  for (const cb of cloudBlobs) {
    cloudBlobById.set(cb.blob_id, cb);
  }

  const storageCheck = await cloudStorageService.verifyCloudBlobStorageObjects({
    userId: params.userId,
    records: cloudBlobs,
    client: params.client,
  });
  const missingStorageBlobSet = new Set(storageCheck.missingBlobIds);

  let verifiedMediaCount = 0;
  for (const localBlob of params.localData.blobs) {
    const cloudBlob = cloudBlobById.get(localBlob.blobId);
    if (!cloudBlob) {
      missingMediaBlobs.push({
        scope: 'blob',
        id: localBlob.blobId,
        label: localBlob.blobId,
        reason: 'missing_in_cloud',
      });
    } else if (missingStorageBlobSet.has(localBlob.blobId)) {
      missingMediaBlobs.push({
        scope: 'blob',
        id: localBlob.blobId,
        label: localBlob.blobId,
        reason: 'missing_storage_object',
      });
    } else {
      verifiedMediaCount++;
    }
  }

  const totalPendingCount =
    missingInCloud.length +
    fastForwardUpdates.length +
    conflictingInCloud.length +
    missingMediaBlobs.length;

  return {
    missingInCloud,
    fastForwardUpdates,
    conflictingInCloud,
    missingMediaBlobs,
    matchedRecordsCount,
    verifiedMediaCount,
    totalPendingCount,
    storageObjectsChecked: storageCheck.listingSupported,
  };
}

/**
 * Inspects local IndexedDB + remote Supabase workspace to build an exact, non-destructive
 * migration preview before transferring any data.
 */
export async function inspectMigrationPlan(params: {
  userId: string;
  repo?: IAssetRepository;
  syncStore?: ISyncStateStore;
  storage?: LocalStorageLike | null;
  client?: SupabaseClient;
}): Promise<MigrationPlanInspection> {
  const repo = params.repo || assetRepository;
  const store = params.syncStore || syncStateStore;
  const storage = resolveBrowserStorage(params.storage);

  const [
    localData,
    existingAccountMeta,
    persistedMigrationState,
    existingPreMigrationSnapshot,
    schemaHealth,
  ] = await Promise.all([
    readLocalWorkspaceForMigration(repo, storage),
    store.getAccountSyncMeta(params.userId),
    store.getMigrationState(params.userId),
    findReusablePreMigrationSnapshot({ userId: params.userId, syncStore: store }),
    cloudSyncRepository.checkCloudSchemaHealth(params.client),
  ]);

  const local = summarizeLocalWorkspace(localData);
  const hasLocalData =
    local.books > 0 ||
    local.stories > 0 ||
    local.characters > 0 ||
    local.backgrounds > 0 ||
    local.scenes > 0 ||
    local.diaryEntries > 0 ||
    local.interactions > 0 ||
    local.customFonts > 0 ||
    (local.worldMaps || 0) > 0 ||
    (local.mapLocations || 0) > 0 ||
    (local.mapMarkers || 0) > 0 ||
    local.importedSources > 0;

  if (!schemaHealth.ready) {
    return {
      userId: params.userId,
      scenario: 'schema_not_ready',
      recommendedMode: null,
      schemaHealth,
      local,
      cloud: null,
      existingAccountMeta,
      persistedMigrationState,
      existingPreMigrationSnapshot,
      pendingRecoverySummary: null,
      hasLocalData,
      hasCloudData: false,
    };
  }

  const cloud = await cloudSyncRepository.getCloudWorkspaceSummary({
    userId: params.userId,
    client: params.client,
  });
  const hasCloudData = cloud.hasAnyData;

  if (existingAccountMeta?.migrationCompletedAt) {
    return {
      userId: params.userId,
      scenario: 'already_migrated',
      recommendedMode: null,
      schemaHealth,
      local,
      cloud,
      existingAccountMeta,
      persistedMigrationState,
      existingPreMigrationSnapshot,
      pendingRecoverySummary: null,
      hasLocalData,
      hasCloudData,
    };
  }

  if (hasLocalData && !hasCloudData) {
    return {
      userId: params.userId,
      scenario: 'local_to_cloud',
      recommendedMode: 'upload_local',
      schemaHealth,
      local,
      cloud,
      existingAccountMeta,
      persistedMigrationState,
      existingPreMigrationSnapshot,
      pendingRecoverySummary: null,
      hasLocalData,
      hasCloudData,
    };
  }

  if (!hasLocalData && hasCloudData) {
    return {
      userId: params.userId,
      scenario: 'cloud_to_local',
      recommendedMode: 'pull_cloud',
      schemaHealth,
      local,
      cloud,
      existingAccountMeta,
      persistedMigrationState,
      existingPreMigrationSnapshot,
      pendingRecoverySummary: null,
      hasLocalData,
      hasCloudData,
    };
  }

  if (hasLocalData && hasCloudData) {
    const existingEntityMeta = await store.listEntitySyncMetaForUser(params.userId);
    const hasPriorIncompleteMigrationSignals = Boolean(
      existingPreMigrationSnapshot ||
        persistedMigrationState?.status === 'partial_failure' ||
        persistedMigrationState?.status === 'running' ||
        existingEntityMeta.length > 0
    );

    if (hasPriorIncompleteMigrationSignals) {
      const pendingRecoverySummary = await computePendingRecoverySummary({
        userId: params.userId,
        localData,
        syncStore: store,
        client: params.client,
      });

      return {
        userId: params.userId,
        scenario: 'incomplete_migration',
        recommendedMode: 'retry_pending',
        schemaHealth,
        local,
        cloud,
        existingAccountMeta,
        persistedMigrationState,
        existingPreMigrationSnapshot,
        pendingRecoverySummary,
        hasLocalData,
        hasCloudData,
      };
    }

    return {
      userId: params.userId,
      scenario: 'both_have_data',
      recommendedMode: 'merge_both',
      schemaHealth,
      local,
      cloud,
      existingAccountMeta,
      persistedMigrationState,
      existingPreMigrationSnapshot,
      pendingRecoverySummary: null,
      hasLocalData,
      hasCloudData,
    };
  }

  return {
    userId: params.userId,
    scenario: 'both_empty',
    recommendedMode: 'both_empty',
    schemaHealth,
    local,
    cloud,
    existingAccountMeta,
    persistedMigrationState,
    existingPreMigrationSnapshot,
    pendingRecoverySummary: null,
    hasLocalData,
    hasCloudData,
  };
}

/**
 * Creates a persistent recoverable pre-migration checkpoint in local IndexedDB `recovery_snapshots`
 * without altering any user data.
 */
export async function createPreMigrationRecoverySnapshot(params: {
  userId: string;
  label?: string;
  reason?: RecoverySnapshotRecord['reason'];
  repo?: IAssetRepository;
  syncStore?: ISyncStateStore;
  storage?: LocalStorageLike | null;
}): Promise<RecoverySnapshotRecord> {
  const repo = params.repo || assetRepository;
  const store = params.syncStore || syncStateStore;
  const storage = resolveBrowserStorage(params.storage);

  const safetySnapshot = await createWorkspaceSafetySnapshot(repo, storage);
  const now = Date.now();
  const record: RecoverySnapshotRecord = {
    id: `snap_${now}_${Math.random().toString(36).slice(2, 7)}`,
    label: params.label || `Pre-Migration Checkpoint (${new Date(now).toLocaleString()})`,
    reason: params.reason || 'pre_migration',
    userId: params.userId,
    createdAt: now,
    counts: {
      books: safetySnapshot.books.length,
      stories: safetySnapshot.stories.length,
      importedSources: safetySnapshot.importedSources.length,
      characters: safetySnapshot.characters.length,
      backgrounds: safetySnapshot.backgrounds.length,
      scenes: safetySnapshot.scenes.length,
      diaryEntries: safetySnapshot.diaryEntries?.length || 0,
      interactions: safetySnapshot.interactions?.length || 0,
      customFonts: safetySnapshot.customFonts?.length || 0,
      worldMaps: safetySnapshot.worldMaps?.length || 0,
      mapLocations: safetySnapshot.mapLocations?.length || 0,
      mapMarkers: safetySnapshot.mapMarkers?.length || 0,
      blobs: safetySnapshot.blobs.length,
    },
    snapshotData: safetySnapshot,
  };
  await store.saveRecoverySnapshot(record);
  return record;
}

/**
 * Executes a safe, idempotent, resumable, and verifiable workspace migration:
 * - Reuses an existing valid pre-migration checkpoint on retries instead of duplicating ~174 MB backups.
 * - Never deletes or clears local IndexedDB data.
 * - Never overwrites local data with an empty cloud workspace.
 * - Never overwrites conflicting cloud records (preserves both versions in `sync_conflicts`).
 * - Emits true per-record progress and persists complete failure details across modal closes / reloads.
 * - Only unlocks normal two-way sync (`migrationCompletedAt`) after verifying all books, stories,
 *   content hashes, associated records, and cloud Storage objects.
 */
export async function executeWorkspaceMigration(params: {
  userId: string;
  mode: MigrationExecutionMode;
  repo?: IAssetRepository;
  syncStore?: ISyncStateStore;
  storage?: LocalStorageLike | null;
  client?: SupabaseClient;
  reuseExistingSnapshot?: boolean;
  targetItems?: MigrationTargetItem[];
  retryBaseDelayMs?: number;
  inlinePayloadSoftLimitBytes?: number;
  onProgress?: (event: MigrationProgressEvent) => void;
}): Promise<MigrationExecutionResult> {
  const repo = params.repo || assetRepository;
  const store = params.syncStore || syncStateStore;
  const storage = resolveBrowserStorage(params.storage);
  const emit = params.onProgress;

  const deviceId = await store.getOrCreateDeviceId();
  const existingAccountMeta = await store.getAccountSyncMeta(params.userId);
  const startedAt = new Date().toISOString();

  // 1. Reuse existing valid pre-migration checkpoint during retry/incomplete migration,
  // or capture a fresh safety checkpoint on first run.
  let snapshotId: string;
  let reusedExistingSnapshot = false;

  const shouldTryReuseSnapshot =
    params.reuseExistingSnapshot === true ||
    (params.reuseExistingSnapshot !== false &&
      (params.mode === 'retry_pending' || !existingAccountMeta?.migrationCompletedAt));

  if (shouldTryReuseSnapshot) {
    const existingSnap = await findReusablePreMigrationSnapshot({
      userId: params.userId,
      syncStore: store,
    });
    if (existingSnap) {
      snapshotId = existingSnap.id;
      reusedExistingSnapshot = true;
      emit?.({
        phase: 'snapshot',
        percent: 6,
        message: `Reusing existing local recovery checkpoint (${existingSnap.id})...`,
      });
    } else {
      emit?.({
        phase: 'snapshot',
        percent: 5,
        message: 'Creating automatic local recovery checkpoint...',
      });
      const createdSnap = await createPreMigrationRecoverySnapshot({
        userId: params.userId,
        reason: 'pre_migration',
        repo,
        syncStore: store,
        storage,
      });
      snapshotId = createdSnap.id;
    }
  } else {
    emit?.({
      phase: 'snapshot',
      percent: 5,
      message: 'Creating automatic local recovery checkpoint...',
    });
    const createdSnap = await createPreMigrationRecoverySnapshot({
      userId: params.userId,
      reason: 'pre_migration',
      repo,
      syncStore: store,
      storage,
    });
    snapshotId = createdSnap.id;
  }

  await store.saveMigrationState({
    key: makeMigrationStateKey(params.userId),
    kind: 'migration_state',
    userId: params.userId,
    status: 'running',
    mode: params.mode,
    snapshotId,
    reusedExistingSnapshot,
    startedAt,
    updatedAt: startedAt,
    completedAt: null,
    failures: [],
    lastError: null,
    lastResult: null,
  });

  const localData = await readLocalWorkspaceForMigration(repo, storage);

  let uploadedRecords = 0;
  let downloadedRecords = 0;
  let unchangedRecords = 0;
  let uploadedBlobs = 0;
  let deduplicatedBlobs = 0;
  let downloadedBlobs = 0;
  const conflictsCreated: SyncConflictRecord[] = [];
  const failures: MigrationFailureItem[] = [];
  const latestCursors: Partial<Record<SyncTrackedEntityType, string>> = {
    ...(existingAccountMeta?.lastCursors || {}),
  };

  const recordCursor = (type: SyncTrackedEntityType, iso?: string | null) => {
    if (!iso) return;
    const prev = latestCursors[type];
    if (!prev || iso > prev) {
      latestCursors[type] = iso;
    }
  };

  const targetItemKeys =
    params.targetItems && params.targetItems.length > 0
      ? new Set(params.targetItems.map((t) => `${t.scope}:${t.id}`))
      : null;

  try {
    if (params.mode === 'both_empty') {
      const completedAt = new Date().toISOString();
      await store.saveAccountSyncMeta({
        key: makeAccountMetaKey(params.userId),
        kind: 'account_state',
        userId: params.userId,
        deviceId,
        migrationCompletedAt: completedAt,
        migrationMode: 'both_empty',
        lastSyncAt: completedAt,
        lastCursors: {},
      });
      const emptyRes: MigrationExecutionResult = {
        ok: true,
        mode: 'both_empty',
        snapshotId,
        reusedExistingSnapshot,
        uploadedRecords: 0,
        downloadedRecords: 0,
        unchangedRecords: 0,
        uploadedBlobs: 0,
        deduplicatedBlobs: 0,
        downloadedBlobs: 0,
        conflictsCreated: [],
        failures: [],
        verification: null,
        completedAt,
      };
      await store.saveMigrationState({
        key: makeMigrationStateKey(params.userId),
        kind: 'migration_state',
        userId: params.userId,
        status: 'completed',
        mode: 'both_empty',
        snapshotId,
        reusedExistingSnapshot,
        startedAt,
        updatedAt: completedAt,
        completedAt,
        failures: [],
        lastError: null,
        lastResult: emptyRes,
      });
      emit?.({ phase: 'complete', percent: 100, message: 'Cloud workspace initialized.' });
      return emptyRes;
    }

    // Safety guard: refuse `pull_cloud` if cloud is actually empty while local has data!
    if (params.mode === 'pull_cloud') {
      const cloudSummary = await cloudSyncRepository.getCloudWorkspaceSummary({
        userId: params.userId,
        client: params.client,
      });
      if (!cloudSummary.hasAnyData) {
        throw new Error(
          'Safety block: Cloud workspace is empty. Refused to pull empty cloud state over local device.'
        );
      }
    }

    // 2. Binary Assets Transfer
    if (params.mode === 'retry_pending') {
      emit?.({
        phase: 'uploading_blobs',
        percent: 14,
        message: 'Checking cloud media references and storage objects...',
        current: 0,
        total: localData.blobs.length,
        entityType: 'asset_blobs',
      });

      const existingCloudBlobs = await cloudStorageService.listCloudAssetBlobs({
        userId: params.userId,
        includeDeleted: false,
        client: params.client,
      });
      const existingById = new Map<string, CloudAssetBlobRecord>();
      for (const cb of existingCloudBlobs) {
        existingById.set(cb.blob_id, cb);
        recordCursor('asset_blobs', cb.updated_at);
      }
      const storageCheck = await cloudStorageService.verifyCloudBlobStorageObjects({
        userId: params.userId,
        records: existingCloudBlobs,
        client: params.client,
      });
      const missingStorageSet = new Set(storageCheck.missingBlobIds);

      const blobsNeedingUpload: Array<{ blobId: string; blob: Blob }> = [];
      for (const localBlob of localData.blobs) {
        const cloudRow = existingById.get(localBlob.blobId);
        const explicitlyTargeted = targetItemKeys?.has(`blob:${localBlob.blobId}`) ?? false;
        if (!cloudRow || missingStorageSet.has(localBlob.blobId) || explicitlyTargeted) {
          blobsNeedingUpload.push(localBlob);
        } else {
          deduplicatedBlobs++;
          await store.saveEntitySyncMeta({
            key: makeEntityMetaKey(params.userId, 'asset_blobs', cloudRow.blob_id),
            kind: 'entity_meta',
            userId: params.userId,
            entityType: 'asset_blobs',
            entityId: cloudRow.blob_id,
            remoteVersion: Number(cloudRow.version || 1),
            contentHash: cloudRow.sha256,
            remoteUpdatedAt: cloudRow.updated_at,
            deletedAt: null,
          });
        }
      }

      if (blobsNeedingUpload.length > 0) {
        const batchResult = await cloudStorageService.uploadBlobsInBatches({
          userId: params.userId,
          items: blobsNeedingUpload,
          deviceId,
          concurrency: 3,
          client: params.client,
          onProgress: (p) => {
            const pct = p.total > 0 ? 15 + Math.round((p.completed / p.total) * 28) : 43;
            emit?.({
              phase: 'uploading_blobs',
              percent: pct,
              message: `Uploading missing media assets: ${p.completed}/${p.total}...`,
              current: p.completed,
              total: p.total,
              entityType: 'asset_blobs',
            });
          },
        });
        uploadedBlobs += batchResult.uploadedCount;
        deduplicatedBlobs += batchResult.deduplicatedCount;
        for (const up of batchResult.uploaded) {
          recordCursor('asset_blobs', up.record.updated_at);
          await store.saveEntitySyncMeta({
            key: makeEntityMetaKey(params.userId, 'asset_blobs', up.record.blob_id),
            kind: 'entity_meta',
            userId: params.userId,
            entityType: 'asset_blobs',
            entityId: up.record.blob_id,
            remoteVersion: Number(up.record.version || 1),
            contentHash: up.record.sha256,
            remoteUpdatedAt: up.record.updated_at,
            deletedAt: null,
          });
        }
        for (const fail of batchResult.failed) {
          failures.push({ scope: 'blob', id: fail.blobId, error: fail.error, label: fail.blobId });
        }
      } else {
        emit?.({
          phase: 'uploading_blobs',
          percent: 43,
          message: `All ${localData.blobs.length} media assets verified in cloud storage.`,
          current: localData.blobs.length,
          total: localData.blobs.length,
          entityType: 'asset_blobs',
        });
      }
    } else if (params.mode === 'upload_local' || params.mode === 'merge_both') {
      emit?.({
        phase: 'uploading_blobs',
        percent: 12,
        message: `Uploading ${localData.blobs.length} media assets with SHA-256 deduplication...`,
        current: 0,
        total: localData.blobs.length,
        entityType: 'asset_blobs',
      });

      const batchResult = await cloudStorageService.uploadBlobsInBatches({
        userId: params.userId,
        items: localData.blobs,
        deviceId,
        concurrency: 3,
        client: params.client,
        onProgress: (p) => {
          const pct = p.total > 0 ? 12 + Math.round((p.completed / p.total) * 33) : 45;
          emit?.({
            phase: 'uploading_blobs',
            percent: pct,
            message: `Media assets: ${p.completed}/${p.total} (${p.deduplicatedCount} deduplicated)`,
            current: p.completed,
            total: p.total,
            entityType: 'asset_blobs',
          });
        },
      });

      uploadedBlobs += batchResult.uploadedCount;
      deduplicatedBlobs += batchResult.deduplicatedCount;
      for (const up of batchResult.uploaded) {
        recordCursor('asset_blobs', up.record.updated_at);
        await store.saveEntitySyncMeta({
          key: makeEntityMetaKey(params.userId, 'asset_blobs', up.record.blob_id),
          kind: 'entity_meta',
          userId: params.userId,
          entityType: 'asset_blobs',
          entityId: up.record.blob_id,
          remoteVersion: Number(up.record.version || 1),
          contentHash: up.record.sha256,
          remoteUpdatedAt: up.record.updated_at,
          deletedAt: null,
        });
      }
      for (const fail of batchResult.failed) {
        failures.push({ scope: 'blob', id: fail.blobId, error: fail.error, label: fail.blobId });
      }
    }

    if (params.mode === 'pull_cloud' || params.mode === 'merge_both') {
      const cloudBlobs: CloudAssetBlobRecord[] = await cloudStorageService.listCloudAssetBlobs({
        userId: params.userId,
        includeDeleted: false,
        client: params.client,
      });
      const missingLocalBlobs: CloudAssetBlobRecord[] = [];
      for (const cb of cloudBlobs) {
        recordCursor('asset_blobs', cb.updated_at);
        const localBlob = await repo.getBlob(cb.blob_id);
        if (!localBlob) {
          missingLocalBlobs.push(cb);
        } else {
          await store.saveEntitySyncMeta({
            key: makeEntityMetaKey(params.userId, 'asset_blobs', cb.blob_id),
            kind: 'entity_meta',
            userId: params.userId,
            entityType: 'asset_blobs',
            entityId: cb.blob_id,
            remoteVersion: Number(cb.version || 1),
            contentHash: cb.sha256,
            remoteUpdatedAt: cb.updated_at,
            deletedAt: null,
          });
        }
      }

      for (let i = 0; i < missingLocalBlobs.length; i++) {
        const cb = missingLocalBlobs[i];
        const pct =
          missingLocalBlobs.length > 0
            ? 45 + Math.round(((i + 1) / missingLocalBlobs.length) * 15)
            : 60;
        emit?.({
          phase: 'downloading_blobs',
          percent: pct,
          message: `Downloading cloud media asset ${i + 1} of ${missingLocalBlobs.length}...`,
          current: i + 1,
          total: missingLocalBlobs.length,
          entityType: 'asset_blobs',
        });
        try {
          const downloaded = await cloudStorageService.downloadAssetBlob({
            userId: params.userId,
            record: cb,
            verifyChecksum: true,
            client: params.client,
          });
          await repo.saveBlob(cb.blob_id, downloaded);
          downloadedBlobs++;
          await store.saveEntitySyncMeta({
            key: makeEntityMetaKey(params.userId, 'asset_blobs', cb.blob_id),
            kind: 'entity_meta',
            userId: params.userId,
            entityType: 'asset_blobs',
            entityId: cb.blob_id,
            remoteVersion: Number(cb.version || 1),
            contentHash: cb.sha256,
            remoteUpdatedAt: cb.updated_at,
            deletedAt: null,
          });
        } catch (err: any) {
          failures.push({
            scope: 'blob',
            id: cb.blob_id,
            label: cb.blob_id,
            error: err?.message || 'Failed to download cloud asset blob.',
          });
        }
      }
    }

    // 3. Structured Workspace Records Transfer (with TRUE per-record progress!)
    const totalLocalRecords = ALL_CLOUD_SYNC_ENTITY_TYPES.reduce(
      (sum, et) => sum + getLocalEntitiesByType(localData, et).length,
      0
    );
    let processedRecords = 0;

    const allLocalMeta = await store.listEntitySyncMetaForUser(params.userId);
    const knownMetaByKey = new Map<string, EntitySyncMetaRecord>();
    for (const m of allLocalMeta) {
      knownMetaByKey.set(`${m.entityType}:${m.entityId}`, m);
    }

    const preserveConflictNonDestructively = async (args: {
      entityType: CloudSyncEntityType;
      id: string;
      localPayload: any;
      remoteRow: CloudEntityRow;
    }) => {
      const conflict: SyncConflictRecord = {
        conflictId: makeConflictId(params.userId, args.entityType, args.id),
        userId: params.userId,
        entityType: args.entityType,
        entityId: args.id,
        label: entityDisplayLabel(args.entityType, args.id, args.localPayload),
        localPayload: args.localPayload,
        remotePayload: args.remoteRow.payload,
        localUpdatedAt:
          typeof args.localPayload?.updatedAt === 'number' ? args.localPayload.updatedAt : null,
        remoteUpdatedAt: args.remoteRow.updated_at,
        remoteVersion: Number(args.remoteRow.version || 1),
        detectedAt: new Date().toISOString(),
        reason: 'migration_collision',
        status: 'pending',
      };
      await store.saveSyncConflict(conflict);
      conflictsCreated.push(conflict);
    };

    const totalEntityTypes = ALL_CLOUD_SYNC_ENTITY_TYPES.length;
    for (let typeIdx = 0; typeIdx < totalEntityTypes; typeIdx++) {
      const entityType = ALL_CLOUD_SYNC_ENTITY_TYPES[typeIdx];
      const friendlyType = entityType.replace(/_/g, ' ');
      const localItems = getLocalEntitiesByType(localData, entityType);

      if (params.mode === 'upload_local' || params.mode === 'retry_pending') {
        if (localItems.length === 0) continue;

        // Fetch lightweight cloud metadata once per table (NO payload download!)
        const cloudMetaMap: Map<string, CloudEntityMetaRow> =
          await cloudSyncRepository.fetchCloudEntityMetaMap({
            userId: params.userId,
            entityType,
            includeDeleted: false,
            client: params.client,
            retryBaseDelayMs: params.retryBaseDelayMs,
          });

        for (let itemIdx = 0; itemIdx < localItems.length; itemIdx++) {
          const item = localItems[itemIdx];
          const label = entityDisplayLabel(entityType, item.id, item.payload);
          processedRecords++;
          const recordPct =
            totalLocalRecords > 0
              ? 46 + Math.round((processedRecords / totalLocalRecords) * 42)
              : 88;

          emit?.({
            phase: 'syncing_records',
            percent: Math.min(88, recordPct),
            message: `Synchronizing ${friendlyType} (${itemIdx + 1} of ${localItems.length}): ${label}`,
            current: itemIdx + 1,
            total: localItems.length,
            entityType,
            entityLabel: label,
          });

          try {
            const localHash = await computeLocalNormalizedHash(entityType, item.id, item.payload);
            const remoteMeta = cloudMetaMap.get(item.id);

            // Idempotent skip: cloud already has identical active content hash!
            if (remoteMeta && remoteMeta.deleted_at === null && remoteMeta.content_hash === localHash) {
              unchangedRecords++;
              recordCursor(entityType, remoteMeta.updated_at);
              await store.saveEntitySyncMeta({
                key: makeEntityMetaKey(params.userId, entityType, item.id),
                kind: 'entity_meta',
                userId: params.userId,
                entityType,
                entityId: item.id,
                remoteVersion: Number(remoteMeta.version || 1),
                contentHash: remoteMeta.content_hash,
                remoteUpdatedAt: remoteMeta.updated_at,
                deletedAt: null,
              });
              continue;
            }

            // If explicit targeted retry filter is specified, only attempt targeted items
            if (targetItemKeys && !targetItemKeys.has(`${entityType}:${item.id}`)) {
              continue;
            }

            // Conflict protection: if cloud already has a DIFFERENT version, ONLY update if
            // local `entity_meta` proves this device previously synced that exact cloud version!
            let expectedVersion: number | undefined;
            if (remoteMeta && remoteMeta.deleted_at === null) {
              const known = knownMetaByKey.get(`${entityType}:${item.id}`);
              const isSafeFastForward =
                Boolean(known) &&
                known!.contentHash === remoteMeta.content_hash &&
                Number(known!.remoteVersion) === Number(remoteMeta.version);

              if (!isSafeFastForward) {
                const fullRemote = await cloudSyncRepository.fetchCloudEntityById({
                  userId: params.userId,
                  entityType,
                  id: item.id,
                  client: params.client,
                });
                if (fullRemote) {
                  await preserveConflictNonDestructively({
                    entityType,
                    id: item.id,
                    localPayload: item.payload,
                    remoteRow: fullRemote,
                  });
                  continue;
                }
              } else {
                expectedVersion = Number(remoteMeta.version);
              }
            }

            const res = await cloudSyncRepository.upsertCloudEntity({
              userId: params.userId,
              entityType,
              id: item.id,
              payload: item.payload,
              expectedVersion,
              deviceId,
              client: params.client,
              retryBaseDelayMs: params.retryBaseDelayMs,
              inlinePayloadSoftLimitBytes: params.inlinePayloadSoftLimitBytes,
            });

            if (res.status === 'conflict') {
              await preserveConflictNonDestructively({
                entityType,
                id: item.id,
                localPayload: item.payload,
                remoteRow: res.row,
              });
              continue;
            }

            if (res.row.content_hash !== localHash) {
              throw new Error(
                `Content hash mismatch after uploading ${entityType}/${item.id}: local=${localHash} cloud=${res.row.content_hash}`
              );
            }

            if (res.status === 'created' || res.status === 'updated') uploadedRecords++;
            else if (res.status === 'unchanged') unchangedRecords++;

            recordCursor(entityType, res.row.updated_at);
            await store.saveEntitySyncMeta({
              key: makeEntityMetaKey(params.userId, entityType, item.id),
              kind: 'entity_meta',
              userId: params.userId,
              entityType,
              entityId: item.id,
              remoteVersion: Number(res.row.version || 1),
              contentHash: res.row.content_hash,
              remoteUpdatedAt: res.row.updated_at,
              deletedAt: null,
            });
          } catch (err: any) {
            failures.push({
              scope: entityType,
              id: item.id,
              label,
              error: err?.message || `Failed to upload ${entityType}/${item.id}`,
            });
          }
        }
        continue;
      }

      // Fetch cloud rows for pull_cloud or merge_both
      emit?.({
        phase: 'syncing_records',
        percent: 60 + Math.round(((typeIdx + 1) / totalEntityTypes) * 28),
        message: `Synchronizing ${friendlyType}...`,
        current: typeIdx + 1,
        total: totalEntityTypes,
        entityType,
      });

      const remoteRows: CloudEntityRow[] = await cloudSyncRepository.fetchCloudChangesSince({
        userId: params.userId,
        entityType,
        cursorIso: null,
        includeDeleted: false,
        client: params.client,
      });

      const remoteMap = new Map<string, CloudEntityRow>();
      for (const row of remoteRows) {
        remoteMap.set(row.id, row);
        recordCursor(entityType, row.updated_at);
      }

      if (params.mode === 'pull_cloud') {
        for (let rIdx = 0; rIdx < remoteRows.length; rIdx++) {
          const row = remoteRows[rIdx];
          const label = entityDisplayLabel(entityType, row.id, row.payload);
          emit?.({
            phase: 'syncing_records',
            percent: 60 + Math.round(((typeIdx + (rIdx + 1) / Math.max(1, remoteRows.length)) / totalEntityTypes) * 28),
            message: `Downloading ${friendlyType} (${rIdx + 1} of ${remoteRows.length}): ${label}`,
            current: rIdx + 1,
            total: remoteRows.length,
            entityType,
            entityLabel: label,
          });
          try {
            await saveRemoteEntityLocally({
              entityType,
              id: row.id,
              payload: row.payload,
              repo,
              storage,
            });
            downloadedRecords++;
            await store.saveEntitySyncMeta({
              key: makeEntityMetaKey(params.userId, entityType, row.id),
              kind: 'entity_meta',
              userId: params.userId,
              entityType,
              entityId: row.id,
              remoteVersion: Number(row.version || 1),
              contentHash: row.content_hash,
              remoteUpdatedAt: row.updated_at,
              deletedAt: null,
            });
          } catch (err: any) {
            failures.push({
              scope: entityType,
              id: row.id,
              label,
              error: err?.message || `Failed to save ${entityType}/${row.id} locally.`,
            });
          }
        }
        continue;
      }

      // mode === 'merge_both' (Non-destructive safe merge!)
      const localMap = new Map<string, any>();
      for (const item of localItems) {
        localMap.set(item.id, item.payload);
      }

      // 3a. Handle local items: upload local-only, link identical, preserve conflict on mismatch
      for (let itemIdx = 0; itemIdx < localItems.length; itemIdx++) {
        const item = localItems[itemIdx];
        const label = entityDisplayLabel(entityType, item.id, item.payload);
        emit?.({
          phase: 'syncing_records',
          percent: 60 + Math.round(((typeIdx + (itemIdx + 1) / Math.max(1, localItems.length)) / totalEntityTypes) * 28),
          message: `Merging ${friendlyType} (${itemIdx + 1} of ${localItems.length}): ${label}`,
          current: itemIdx + 1,
          total: localItems.length,
          entityType,
          entityLabel: label,
        });

        const remoteRow = remoteMap.get(item.id);
        if (!remoteRow) {
          try {
            const res = await cloudSyncRepository.upsertCloudEntity({
              userId: params.userId,
              entityType,
              id: item.id,
              payload: item.payload,
              deviceId,
              client: params.client,
              retryBaseDelayMs: params.retryBaseDelayMs,
              inlinePayloadSoftLimitBytes: params.inlinePayloadSoftLimitBytes,
            });
            if (res.status === 'created' || res.status === 'updated') uploadedRecords++;
            else unchangedRecords++;

            recordCursor(entityType, res.row.updated_at);
            await store.saveEntitySyncMeta({
              key: makeEntityMetaKey(params.userId, entityType, item.id),
              kind: 'entity_meta',
              userId: params.userId,
              entityType,
              entityId: item.id,
              remoteVersion: Number(res.row.version || 1),
              contentHash: res.row.content_hash,
              remoteUpdatedAt: res.row.updated_at,
              deletedAt: null,
            });
          } catch (err: any) {
            failures.push({
              scope: entityType,
              id: item.id,
              label,
              error: err?.message || `Failed to upload local ${entityType}/${item.id}`,
            });
          }
          continue;
        }

        const localHash = await computeLocalNormalizedHash(entityType, item.id, item.payload);
        if (localHash === remoteRow.content_hash) {
          unchangedRecords++;
          await store.saveEntitySyncMeta({
            key: makeEntityMetaKey(params.userId, entityType, item.id),
            kind: 'entity_meta',
            userId: params.userId,
            entityType,
            entityId: item.id,
            remoteVersion: Number(remoteRow.version || 1),
            contentHash: remoteRow.content_hash,
            remoteUpdatedAt: remoteRow.updated_at,
            deletedAt: null,
          });
        } else {
          await preserveConflictNonDestructively({
            entityType,
            id: item.id,
            localPayload: item.payload,
            remoteRow,
          });
        }
      }

      // 3b. Handle cloud-only items: download cleanly into local IndexedDB
      for (const [remoteId, remoteRow] of remoteMap.entries()) {
        if (localMap.has(remoteId)) continue;
        const label = entityDisplayLabel(entityType, remoteId, remoteRow.payload);
        try {
          await saveRemoteEntityLocally({
            entityType,
            id: remoteId,
            payload: remoteRow.payload,
            repo,
            storage,
          });
          downloadedRecords++;
          await store.saveEntitySyncMeta({
            key: makeEntityMetaKey(params.userId, entityType, remoteId),
            kind: 'entity_meta',
            userId: params.userId,
            entityType,
            entityId: remoteId,
            remoteVersion: Number(remoteRow.version || 1),
            contentHash: remoteRow.content_hash,
            remoteUpdatedAt: remoteRow.updated_at,
            deletedAt: null,
          });
        } catch (err: any) {
          failures.push({
            scope: entityType,
            id: remoteId,
            label,
            error: err?.message || `Failed to save remote ${entityType}/${remoteId} locally.`,
          });
        }
      }
    }

    // 4. Thorough Post-Migration Verification (Lightweight metadata + content hash + Storage object verification)
    emit?.({
      phase: 'verifying',
      percent: 91,
      message: 'Verifying cloud records, content hashes, and media storage objects...',
    });

    const cloudSummaryAfter = await cloudSyncRepository.getCloudWorkspaceSummary({
      userId: params.userId,
      client: params.client,
    });

    const checkedBookIds: string[] = [];
    const missingBookIds: string[] = [];
    const mismatchedBookIds: string[] = [];
    const checkedStoryIds: string[] = [];
    const missingStoryIds: string[] = [];
    const mismatchedStoryIds: string[] = [];
    const missingMediaBlobIds: string[] = [];
    let missingStorageObjectBlobIds: string[] = [];
    let storageObjectsVerified = false;
    let checkedMediaCount = 0;
    let verifiedMediaCount = 0;

    const checkedEntityCounts = {} as Record<CloudSyncEntityType, EntityVerificationBreakdown>;
    for (const et of ALL_CLOUD_SYNC_ENTITY_TYPES) {
      checkedEntityCounts[et] = { local: 0, verified: 0, missing: 0, mismatched: 0 };
    }

    const preservedConflictKeys = new Set(
      conflictsCreated.map((c) => `${c.entityType}:${c.entityId}`)
    );

    if (
      params.mode === 'upload_local' ||
      params.mode === 'retry_pending' ||
      params.mode === 'merge_both'
    ) {
      for (const entityType of ALL_CLOUD_SYNC_ENTITY_TYPES) {
        const localItems = getLocalEntitiesByType(localData, entityType);
        checkedEntityCounts[entityType].local = localItems.length;
        if (localItems.length === 0) continue;

        const cloudMetaMap = await cloudSyncRepository.fetchCloudEntityMetaMap({
          userId: params.userId,
          entityType,
          includeDeleted: false,
          client: params.client,
          retryBaseDelayMs: params.retryBaseDelayMs,
        });

        for (const item of localItems) {
          if (entityType === 'books') checkedBookIds.push(item.id);
          if (entityType === 'stories') checkedStoryIds.push(item.id);

          const remoteMeta = cloudMetaMap.get(item.id);
          if (!remoteMeta || remoteMeta.deleted_at !== null) {
            checkedEntityCounts[entityType].missing++;
            if (entityType === 'books') missingBookIds.push(item.id);
            if (entityType === 'stories') missingStoryIds.push(item.id);
            continue;
          }

          const localHash = await computeLocalNormalizedHash(entityType, item.id, item.payload);
          if (remoteMeta.content_hash !== localHash) {
            // In `merge_both`, a deliberately preserved migration conflict is tracked in `sync_conflicts`
            const isExpectedMergeConflict =
              params.mode === 'merge_both' &&
              preservedConflictKeys.has(`${entityType}:${item.id}`);
            if (isExpectedMergeConflict) {
              checkedEntityCounts[entityType].verified++;
            } else {
              checkedEntityCounts[entityType].mismatched++;
              if (entityType === 'books') mismatchedBookIds.push(item.id);
              if (entityType === 'stories') mismatchedStoryIds.push(item.id);
            }
            continue;
          }

          checkedEntityCounts[entityType].verified++;
        }
      }

      // Verify media references exist in `asset_blobs` AND actual private Storage objects exist
      const cloudBlobsAfter = await cloudStorageService.listCloudAssetBlobs({
        userId: params.userId,
        includeDeleted: false,
        client: params.client,
      });
      const cloudBlobMapAfter = new Map<string, CloudAssetBlobRecord>();
      for (const cb of cloudBlobsAfter) {
        cloudBlobMapAfter.set(cb.blob_id, cb);
      }

      const storageCheckAfter = await cloudStorageService.verifyCloudBlobStorageObjects({
        userId: params.userId,
        records: cloudBlobsAfter,
        client: params.client,
      });
      storageObjectsVerified = storageCheckAfter.listingSupported;
      missingStorageObjectBlobIds = storageCheckAfter.missingBlobIds;
      const missingStorageSetAfter = new Set(missingStorageObjectBlobIds);

      checkedMediaCount = localData.blobs.length;
      for (const b of localData.blobs) {
        const cloudRow = cloudBlobMapAfter.get(b.blobId);
        if (!cloudRow) {
          missingMediaBlobIds.push(b.blobId);
        } else if (!missingStorageSetAfter.has(b.blobId)) {
          verifiedMediaCount++;
        }
      }
    }

    const totalMissingEntities = ALL_CLOUD_SYNC_ENTITY_TYPES.reduce(
      (sum, et) => sum + checkedEntityCounts[et].missing,
      0
    );
    const totalMismatchedEntities = ALL_CLOUD_SYNC_ENTITY_TYPES.reduce(
      (sum, et) => sum + checkedEntityCounts[et].mismatched,
      0
    );

    const unresolvedConflictCount =
      params.mode === 'merge_both' ? 0 : conflictsCreated.length;

    const verified =
      failures.length === 0 &&
      missingBookIds.length === 0 &&
      mismatchedBookIds.length === 0 &&
      missingStoryIds.length === 0 &&
      mismatchedStoryIds.length === 0 &&
      totalMissingEntities === 0 &&
      totalMismatchedEntities === 0 &&
      missingMediaBlobIds.length === 0 &&
      missingStorageObjectBlobIds.length === 0 &&
      unresolvedConflictCount === 0;

    const verification: MigrationVerificationReport = {
      verified,
      checkedBookIds,
      missingBookIds,
      mismatchedBookIds,
      checkedStoryIds,
      missingStoryIds,
      mismatchedStoryIds,
      checkedEntityCounts,
      checkedMediaCount,
      verifiedMediaCount,
      missingMediaBlobIds,
      missingStorageObjectBlobIds,
      storageObjectsVerified,
      unresolvedConflictCount,
      cloudSummaryAfter,
    };

    let completedAt: string | null = null;
    if (verified) {
      completedAt = new Date().toISOString();
      await store.saveAccountSyncMeta({
        key: makeAccountMetaKey(params.userId),
        kind: 'account_state',
        userId: params.userId,
        deviceId,
        migrationCompletedAt: completedAt,
        migrationMode: params.mode,
        lastSyncAt: completedAt,
        lastCursors: latestCursors,
      });
    }

    const finalResult: MigrationExecutionResult = {
      ok: verified,
      mode: params.mode,
      snapshotId,
      reusedExistingSnapshot,
      uploadedRecords,
      downloadedRecords,
      unchangedRecords,
      uploadedBlobs,
      deduplicatedBlobs,
      downloadedBlobs,
      conflictsCreated,
      failures,
      verification,
      completedAt,
    };

    await store.saveMigrationState({
      key: makeMigrationStateKey(params.userId),
      kind: 'migration_state',
      userId: params.userId,
      status: verified ? 'completed' : 'partial_failure',
      mode: params.mode,
      snapshotId,
      reusedExistingSnapshot,
      startedAt,
      updatedAt: new Date().toISOString(),
      completedAt,
      failures: failures.map((f) => ({ scope: f.scope, id: f.id, error: f.error })),
      lastError: verified
        ? null
        : failures.length > 0
        ? `${failures.length} item(s) failed verification or upload.`
        : conflictsCreated.length > 0
        ? `${conflictsCreated.length} conflicting cloud record(s) preserved for review.`
        : 'Post-migration verification found unverified items.',
      lastResult: finalResult,
    });

    emit?.({
      phase: 'complete',
      percent: 100,
      message: verified
        ? 'Workspace migration verified successfully.'
        : conflictsCreated.length > 0 && failures.length === 0
        ? `Migration paused with ${conflictsCreated.length} conflicting record(s) preserved for review.`
        : `Migration finished with ${failures.length} item(s) requiring retry.`,
    });

    return finalResult;
  } catch (fatalErr: any) {
    const errMsg = fatalErr?.message || 'Migration stopped unexpectedly.';
    await store.saveMigrationState({
      key: makeMigrationStateKey(params.userId),
      kind: 'migration_state',
      userId: params.userId,
      status: 'partial_failure',
      mode: params.mode,
      snapshotId,
      reusedExistingSnapshot,
      startedAt,
      updatedAt: new Date().toISOString(),
      completedAt: null,
      failures: failures.map((f) => ({ scope: f.scope, id: f.id, error: f.error })),
      lastError: errMsg,
      lastResult: null,
    });
    throw fatalErr;
  }
}
