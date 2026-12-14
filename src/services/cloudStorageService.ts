import type { SupabaseClient } from '@supabase/supabase-js';
import { computeSha256Hex } from './workspaceBackupService';
import { getSupabaseClient } from './supabaseClient';

export const NOVELCRAFT_STORAGE_BUCKET = 'novelcraft-assets' as const;

const SAFE_USER_ID_PATTERN = /^[a-zA-Z0-9_-]{8,128}$/;
const SHA256_HEX_PATTERN = /^[a-f0-9]{64}$/;

export interface CloudAssetBlobRecord {
  user_id: string;
  blob_id: string;
  storage_path: string;
  sha256: string;
  mime_type: string;
  byte_size: number;
  version: number;
  updated_at: string;
  deleted_at: string | null;
  last_device_id: string | null;
}

export interface UploadAssetBlobResult {
  record: CloudAssetBlobRecord;
  deduplicated: boolean;
}

export interface BatchBlobUploadProgress {
  completed: number;
  total: number;
  uploadedCount: number;
  deduplicatedCount: number;
  failedCount: number;
  currentBlobId?: string;
}

export interface BatchBlobUploadResult {
  uploaded: UploadAssetBlobResult[];
  failed: Array<{ blobId: string; error: string }>;
  uploadedCount: number;
  deduplicatedCount: number;
}

export interface CloudStorageVerificationResult {
  checkedCount: number;
  verifiedCount: number;
  missingBlobIds: string[];
  missingStoragePaths: string[];
  listingSupported: boolean;
}

async function blobToUint8ArraySafe(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') {
    return new Uint8Array(await blob.arrayBuffer());
  }
  if (typeof FileReader !== 'undefined') {
    const ab = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error || new Error('Failed to read binary Blob.'));
      reader.readAsArrayBuffer(blob);
    });
    return new Uint8Array(ab);
  }
  throw new Error('Unable to read Blob bytes in this runtime.');
}

export function validateStorageUserId(userId: string): string {
  const clean = (userId || '').trim();
  if (!SAFE_USER_ID_PATTERN.test(clean)) {
    throw new Error('Invalid authenticated user ID for private storage access.');
  }
  return clean;
}

export function buildUserBlobStoragePath(userId: string, sha256: string): string {
  const cleanUser = validateStorageUserId(userId);
  const cleanHash = (sha256 || '').trim().toLowerCase();
  if (!SHA256_HEX_PATTERN.test(cleanHash)) {
    throw new Error('Invalid SHA-256 digest for content-addressed storage path.');
  }
  return `${cleanUser}/blobs/${cleanHash}`;
}

export function buildUserSnapshotStoragePath(userId: string, snapshotId: string): string {
  const cleanUser = validateStorageUserId(userId);
  const cleanId = (snapshotId || '').trim();
  if (!/^[a-zA-Z0-9_-]{3,128}$/.test(cleanId)) {
    throw new Error('Invalid snapshot ID for storage path.');
  }
  return `${cleanUser}/snapshots/${cleanId}.json`;
}

export function assertUserScopedStoragePath(userId: string, storagePath: string): void {
  const cleanUser = validateStorageUserId(userId);
  const normalized = (storagePath || '').trim();
  if (!normalized || normalized.includes('..') || normalized.startsWith('/')) {
    throw new Error('Security block: Invalid or unsafe storage path.');
  }
  const expectedPrefix = `${cleanUser}/`;
  if (!normalized.startsWith(expectedPrefix)) {
    throw new Error(
      'Security block: Refused storage access outside the authenticated user namespace.'
    );
  }
}

function isStorageDuplicateError(err: any): boolean {
  const status = err?.statusCode ?? err?.status;
  const msg = String(err?.message || '').toLowerCase();
  return (
    status === 409 ||
    status === '409' ||
    msg.includes('already exists') ||
    msg.includes('duplicate')
  );
}

function isTransientStorageError(err: any): boolean {
  const status = Number(err?.statusCode ?? err?.status ?? 0);
  if (status === 408 || status === 429 || (status >= 500 && status <= 599)) {
    return true;
  }
  const msg = String(err?.message || err || '').toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('load failed') ||
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('bad gateway') ||
    msg.includes('service unavailable') ||
    msg.includes('gateway timeout')
  );
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class CloudStorageService {
  private getClient(clientOverride?: SupabaseClient | null): SupabaseClient {
    const client = clientOverride ?? getSupabaseClient();
    if (!client) {
      throw new Error('Supabase client is not configured.');
    }
    return client;
  }

  /**
   * Uploads a binary Blob to the authenticated user's private Storage namespace with
   * SHA-256 content-addressed deduplication and registers metadata in `public.asset_blobs`.
   */
  async uploadAssetBlob(params: {
    userId: string;
    blobId: string;
    blob: Blob;
    deviceId?: string;
    knownExistingSha256Set?: Set<string>;
    client?: SupabaseClient;
  }): Promise<UploadAssetBlobResult> {
    const client = this.getClient(params.client);
    const userId = validateStorageUserId(params.userId);
    const blobId = (params.blobId || '').trim();
    if (!blobId) {
      throw new Error('blobId is required to upload an asset.');
    }

    const bytes = await blobToUint8ArraySafe(params.blob);
    const sha256 = await computeSha256Hex(bytes);
    const storagePath = buildUserBlobStoragePath(userId, sha256);
    const mimeType = params.blob.type || 'application/octet-stream';
    const byteSize = bytes.byteLength;

    let deduplicated = false;

    // 1. Check SHA-256 dedup cache or cloud registry before uploading binary bytes
    if (params.knownExistingSha256Set?.has(sha256)) {
      deduplicated = true;
    } else {
      const { data: existingHashRow, error: hashLookupErr } = await client
        .from('asset_blobs')
        .select('storage_path, sha256')
        .eq('user_id', userId)
        .eq('sha256', sha256)
        .is('deleted_at', null)
        .limit(1)
        .maybeSingle();

      if (hashLookupErr) {
        throw new Error(`Failed to check existing asset hash: ${hashLookupErr.message}`);
      }
      if (existingHashRow?.storage_path === storagePath) {
        deduplicated = true;
        params.knownExistingSha256Set?.add(sha256);
      }
    }

    // 2. Upload binary object if not already deduplicated in private Storage
    if (!deduplicated) {
      assertUserScopedStoragePath(userId, storagePath);
      const maxUploadAttempts = 3;
      let lastUploadErr: any = null;
      for (let attempt = 1; attempt <= maxUploadAttempts; attempt++) {
        try {
          const { error: uploadErr } = await client.storage
            .from(NOVELCRAFT_STORAGE_BUCKET)
            .upload(storagePath, params.blob, {
              contentType: mimeType,
              upsert: false,
            });

          if (!uploadErr) {
            lastUploadErr = null;
            break;
          }
          if (isStorageDuplicateError(uploadErr)) {
            deduplicated = true;
            lastUploadErr = null;
            break;
          }
          lastUploadErr = uploadErr;
          if (!isTransientStorageError(uploadErr) || attempt === maxUploadAttempts) {
            break;
          }
        } catch (thrown: any) {
          lastUploadErr = thrown;
          if (!isTransientStorageError(thrown) || attempt === maxUploadAttempts) {
            break;
          }
        }
        await sleepMs(400 * attempt);
      }

      if (lastUploadErr) {
        throw new Error(
          `Failed to upload asset "${blobId}": ${lastUploadErr?.message || 'Storage upload failed'}`
        );
      }
      params.knownExistingSha256Set?.add(sha256);
    }

    // 3. Upsert metadata row in `public.asset_blobs`
    const { data: existingBlobRow, error: existingBlobErr } = await client
      .from('asset_blobs')
      .select('version, sha256, deleted_at, storage_path, mime_type, byte_size, updated_at, last_device_id, user_id, blob_id')
      .eq('user_id', userId)
      .eq('blob_id', blobId)
      .maybeSingle();

    if (existingBlobErr) {
      throw new Error(`Failed to inspect asset metadata for "${blobId}": ${existingBlobErr.message}`);
    }

    if (
      existingBlobRow &&
      existingBlobRow.sha256 === sha256 &&
      existingBlobRow.deleted_at === null
    ) {
      return {
        record: existingBlobRow as CloudAssetBlobRecord,
        deduplicated: true,
      };
    }

    const nextVersion = existingBlobRow ? Number(existingBlobRow.version || 0) + 1 : 1;
    const { data: savedRow, error: upsertErr } = await client
      .from('asset_blobs')
      .upsert(
        {
          user_id: userId,
          blob_id: blobId,
          storage_path: storagePath,
          sha256,
          mime_type: mimeType,
          byte_size: byteSize,
          version: nextVersion,
          deleted_at: null,
          last_device_id: params.deviceId || null,
        },
        { onConflict: 'user_id,blob_id' }
      )
      .select('*')
      .single();

    if (upsertErr || !savedRow) {
      throw new Error(
        `Failed to save cloud asset metadata for "${blobId}": ${upsertErr?.message || 'Unknown error'}`
      );
    }

    return {
      record: savedRow as CloudAssetBlobRecord,
      deduplicated,
    };
  }

  /**
   * Downloads a private binary asset and verifies its SHA-256 checksum before returning it.
   */
  async downloadAssetBlob(params: {
    userId: string;
    record: Pick<CloudAssetBlobRecord, 'blob_id' | 'storage_path' | 'sha256' | 'mime_type'>;
    verifyChecksum?: boolean;
    client?: SupabaseClient;
  }): Promise<Blob> {
    const client = this.getClient(params.client);
    const userId = validateStorageUserId(params.userId);
    assertUserScopedStoragePath(userId, params.record.storage_path);

    const { data, error } = await client.storage
      .from(NOVELCRAFT_STORAGE_BUCKET)
      .download(params.record.storage_path);

    if (error || !data) {
      throw new Error(
        `Failed to download cloud asset "${params.record.blob_id}": ${error?.message || 'Missing file'}`
      );
    }

    if (params.verifyChecksum !== false && params.record.sha256) {
      const bytes = await blobToUint8ArraySafe(data);
      const actualSha256 = await computeSha256Hex(bytes);
      if (actualSha256 !== params.record.sha256.toLowerCase()) {
        throw new Error(
          `Integrity check failed for cloud asset "${params.record.blob_id}": SHA-256 mismatch.`
        );
      }
      // Preserve declared MIME type if Storage returned generic octet-stream
      if (params.record.mime_type && data.type !== params.record.mime_type) {
        return new Blob([bytes.slice()], { type: params.record.mime_type });
      }
    }

    return data;
  }

  /**
   * Soft-deletes a logical blob mapping via tombstone. Only removes the underlying
   * Storage object if no other active blob_id for this user references the same sha256.
   */
  async softDeleteAssetBlob(params: {
    userId: string;
    blobId: string;
    deviceId?: string;
    pruneUnreferencedStorageObject?: boolean;
    client?: SupabaseClient;
  }): Promise<void> {
    const client = this.getClient(params.client);
    const userId = validateStorageUserId(params.userId);

    const { data: existing, error: fetchErr } = await client
      .from('asset_blobs')
      .select('*')
      .eq('user_id', userId)
      .eq('blob_id', params.blobId)
      .maybeSingle();

    if (fetchErr) {
      throw new Error(`Failed to fetch blob metadata before delete: ${fetchErr.message}`);
    }
    if (!existing) return;

    const deletedAt = new Date().toISOString();
    const { error: updateErr } = await client
      .from('asset_blobs')
      .update({
        deleted_at: deletedAt,
        version: Number(existing.version || 1) + 1,
        last_device_id: params.deviceId || null,
      })
      .eq('user_id', userId)
      .eq('blob_id', params.blobId);

    if (updateErr) {
      throw new Error(`Failed to mark blob "${params.blobId}" deleted: ${updateErr.message}`);
    }

    if (params.pruneUnreferencedStorageObject && existing.sha256 && existing.storage_path) {
      const { data: refs, error: refErr } = await client
        .from('asset_blobs')
        .select('blob_id')
        .eq('user_id', userId)
        .eq('sha256', existing.sha256)
        .is('deleted_at', null)
        .limit(1);

      if (!refErr && (!refs || refs.length === 0)) {
        assertUserScopedStoragePath(userId, existing.storage_path);
        await client.storage.from(NOVELCRAFT_STORAGE_BUCKET).remove([existing.storage_path]);
      }
    }
  }

  /**
   * Lists all active or delta-changed blob registry rows for the authenticated user.
   */
  async listCloudAssetBlobs(params: {
    userId: string;
    updatedAfterIso?: string | null;
    includeDeleted?: boolean;
    client?: SupabaseClient;
  }): Promise<CloudAssetBlobRecord[]> {
    const client = this.getClient(params.client);
    const userId = validateStorageUserId(params.userId);

    let query = client
      .from('asset_blobs')
      .select('*')
      .eq('user_id', userId)
      .order('updated_at', { ascending: true });

    if (params.updatedAfterIso) {
      query = query.gt('updated_at', params.updatedAfterIso);
    }
    if (!params.includeDeleted) {
      query = query.is('deleted_at', null);
    }

    const { data, error } = await query;
    if (error) {
      throw new Error(`Failed to list cloud asset blobs: ${error.message}`);
    }
    return (data || []) as CloudAssetBlobRecord[];
  }

  /**
   * Lists actual object names inside `<userId>/blobs` in private Storage (paginated).
   * Returns `null` when the Storage client implementation does not support `.list()`.
   */
  async listStorageBlobObjectNames(params: {
    userId: string;
    client?: SupabaseClient;
  }): Promise<Set<string> | null> {
    const client = this.getClient(params.client);
    const userId = validateStorageUserId(params.userId);
    const bucketApi = client.storage?.from(NOVELCRAFT_STORAGE_BUCKET) as any;
    if (!bucketApi || typeof bucketApi.list !== 'function') {
      return null;
    }

    const folder = `${userId}/blobs`;
    const names = new Set<string>();
    const pageSize = 1000;
    let offset = 0;

    while (true) {
      const { data, error } = await bucketApi.list(folder, {
        limit: pageSize,
        offset,
        sortBy: { column: 'name', order: 'asc' },
      });
      if (error) {
        throw new Error(`Failed to list private storage objects: ${error.message}`);
      }
      const batch = Array.isArray(data) ? data : [];
      for (const entry of batch) {
        if (entry?.name && typeof entry.name === 'string') {
          names.add(entry.name.toLowerCase());
        }
      }
      if (batch.length < pageSize) break;
      offset += pageSize;
    }

    return names;
  }

  /**
   * Verifies that every referenced `asset_blobs` record resolves to an existing binary
   * object inside the authenticated user's private Storage namespace.
   */
  async verifyCloudBlobStorageObjects(params: {
    userId: string;
    records: Pick<CloudAssetBlobRecord, 'blob_id' | 'storage_path' | 'sha256'>[];
    client?: SupabaseClient;
  }): Promise<CloudStorageVerificationResult> {
    const userId = validateStorageUserId(params.userId);
    const listedNames = await this.listStorageBlobObjectNames({
      userId,
      client: params.client,
    });

    if (listedNames === null) {
      return {
        checkedCount: params.records.length,
        verifiedCount: params.records.length,
        missingBlobIds: [],
        missingStoragePaths: [],
        listingSupported: false,
      };
    }

    const missingBlobIds: string[] = [];
    const missingStoragePaths: string[] = [];

    for (const rec of params.records) {
      assertUserScopedStoragePath(userId, rec.storage_path);
      const expectedPrefix = `${userId}/blobs/`;
      const objectName = rec.storage_path.startsWith(expectedPrefix)
        ? rec.storage_path.slice(expectedPrefix.length).toLowerCase()
        : (rec.sha256 || '').toLowerCase();

      if (!objectName || !listedNames.has(objectName)) {
        missingBlobIds.push(rec.blob_id);
        missingStoragePaths.push(rec.storage_path);
      }
    }

    return {
      checkedCount: params.records.length,
      verifiedCount: params.records.length - missingBlobIds.length,
      missingBlobIds,
      missingStoragePaths,
      listingSupported: true,
    };
  }

  /**
   * Uploads multiple blobs in bounded parallel batches with deduplication & retry resilience.
   */
  async uploadBlobsInBatches(params: {
    userId: string;
    items: Array<{ blobId: string; blob: Blob }>;
    deviceId?: string;
    concurrency?: number;
    onProgress?: (progress: BatchBlobUploadProgress) => void;
    client?: SupabaseClient;
  }): Promise<BatchBlobUploadResult> {
    const concurrency = Math.max(1, Math.min(params.concurrency ?? 3, 6));
    const knownExistingSha256Set = new Set<string>();

    // Pre-fetch user's existing active hashes and cross-check actual Storage objects
    // so an `asset_blobs` row whose underlying Storage file is missing gets re-uploaded cleanly.
    try {
      const [existing, actualStorageNames] = await Promise.all([
        this.listCloudAssetBlobs({
          userId: params.userId,
          includeDeleted: false,
          client: params.client,
        }),
        this.listStorageBlobObjectNames({
          userId: params.userId,
          client: params.client,
        }).catch(() => null),
      ]);
      for (const row of existing) {
        const hash = row.sha256?.toLowerCase();
        if (!hash) continue;
        if (actualStorageNames === null || actualStorageNames.has(hash)) {
          knownExistingSha256Set.add(hash);
        }
      }
    } catch {
      // Fall back to per-blob lookup cleanly if pre-fetch fails
    }

    const uploaded: UploadAssetBlobResult[] = [];
    const failed: Array<{ blobId: string; error: string }> = [];
    let uploadedCount = 0;
    let deduplicatedCount = 0;
    let completed = 0;
    const total = params.items.length;

    let cursor = 0;
    const worker = async () => {
      while (cursor < total) {
        const index = cursor++;
        const item = params.items[index];
        try {
          const result = await this.uploadAssetBlob({
            userId: params.userId,
            blobId: item.blobId,
            blob: item.blob,
            deviceId: params.deviceId,
            knownExistingSha256Set,
            client: params.client,
          });
          uploaded.push(result);
          if (result.deduplicated) deduplicatedCount++;
          else uploadedCount++;
        } catch (err: any) {
          failed.push({
            blobId: item.blobId,
            error: err?.message || 'Blob upload failed.',
          });
        } finally {
          completed++;
          params.onProgress?.({
            completed,
            total,
            uploadedCount,
            deduplicatedCount,
            failedCount: failed.length,
            currentBlobId: item.blobId,
          });
        }
      }
    };

    const workers = Array.from({ length: Math.min(concurrency, Math.max(1, total)) }, () =>
      worker()
    );
    await Promise.all(workers);

    return {
      uploaded,
      failed,
      uploadedCount,
      deduplicatedCount,
    };
  }
}

export const cloudStorageService = new CloudStorageService();
