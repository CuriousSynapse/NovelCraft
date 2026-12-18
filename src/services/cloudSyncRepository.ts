import type { SupabaseClient } from '@supabase/supabase-js';
import type { BookRecord } from '../types/vn';
import { computeSha256Hex } from './workspaceBackupService';
import { getSupabaseClient } from './supabaseClient';
import {
  assertUserScopedStoragePath,
  NOVELCRAFT_STORAGE_BUCKET,
  validateStorageUserId,
} from './cloudStorageService';
import {
  assertNoPlaintextSecrets,
  isLocalStorageKeySyncable,
  isSettingKeySyncable,
  sanitizeBookForCloud,
  sanitizeSettingForCloud,
} from './syncSecretSanitizer';

export type CloudSyncEntityType =
  | 'books'
  | 'stories'
  | 'imported_sources'
  | 'characters'
  | 'backgrounds'
  | 'scenes'
  | 'diary_entries'
  | 'interactions'
  | 'custom_fonts'
  | 'world_maps'
  | 'map_locations'
  | 'map_markers'
  | 'user_settings'
  | 'user_preferences';

export const ALL_CLOUD_SYNC_ENTITY_TYPES: readonly CloudSyncEntityType[] = [
  'books',
  'stories',
  'imported_sources',
  'characters',
  'backgrounds',
  'scenes',
  'diary_entries',
  'interactions',
  'custom_fonts',
  'world_maps',
  'map_locations',
  'map_markers',
  'user_settings',
  'user_preferences',
] as const;

export const OPTIONAL_MAP_CLOUD_ENTITY_TYPES = new Set<CloudSyncEntityType>([
  'world_maps',
  'map_locations',
  'map_markers',
]);

function isMissingCloudTableError(err: any): boolean {
  if (!err) return false;
  const code = String(err.code || '').toUpperCase();
  const msg = String(err.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('does not exist') ||
    msg.includes('could not find the table')
  );
}

export const LIGHTWEIGHT_ENTITY_COLUMNS =
  'user_id, id, version, content_hash, client_updated_at, updated_at, deleted_at, last_device_id';

export const INLINE_JSONB_SOFT_LIMIT_BYTES = 2 * 1024 * 1024; // 2 MB
export const LARGE_PAYLOAD_FALLBACK_MIN_BYTES = 256 * 1024; // 256 KB

export interface CloudEntityMetaRow {
  user_id: string;
  id: string;
  book_id?: string | null;
  title?: string | null;
  is_shared?: boolean;
  version: number;
  content_hash: string;
  client_updated_at: number;
  updated_at: string;
  deleted_at: string | null;
  last_device_id: string | null;
}

export interface CloudEntityRow<T = any> extends CloudEntityMetaRow {
  payload: T;
}

export interface UpsertCloudEntityResult<T = any> {
  status: 'created' | 'updated' | 'unchanged' | 'conflict';
  row: CloudEntityRow<T>;
  offloadedToStorage?: boolean;
}

export type CloudSchemaHealthReason =
  | 'ready'
  | 'missing_tables'
  | 'permission_denied'
  | 'not_authenticated'
  | 'network_or_unknown';

export interface CloudSchemaHealthResult {
  ready: boolean;
  needsSqlMigration: boolean;
  reason?: CloudSchemaHealthReason;
  errorCode?: string | null;
  checkedAt?: number;
  error?: string;
}

export interface CloudWorkspaceSummary {
  hasAnyData: boolean;
  counts: Record<CloudSyncEntityType, number> & {
    asset_blobs: number;
  };
  totalBlobBytes: number;
}

export interface StoragePayloadEnvelope {
  __ncStoragePayload: 'v1';
  bucket: string;
  storagePath: string;
  sha256: string;
  byteSize: number;
  entityType: CloudSyncEntityType;
  entityId: string;
  title?: string;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

const UNICODE_ESCAPE_PREFIX = '__NC_U';
const UNICODE_ESCAPED_PREFIX = '__NC_U_ESC__';
const UNICODE_NUL_TOKEN = '__NC_U0000__';
const UNICODE_ENCODING_KEY = '__ncUnicodeEncoding';
const UNICODE_WRAPPED_VALUE_KEY = '__ncWrappedValue';

/**
 * Produces a deterministic JSON string with recursively sorted object keys so
 * semantically identical payloads always produce the exact same SHA-256 hash.
 */
export function canonicalJsonStringify(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJsonStringify(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  const entries = keys.map((k) => `${JSON.stringify(k)}:${canonicalJsonStringify(obj[k])}`);
  return `{${entries.join(',')}}`;
}

export async function computeCanonicalContentHash(payload: unknown): Promise<string> {
  const canonical = canonicalJsonStringify(payload);
  return computeSha256Hex(textEncoder.encode(canonical));
}

function stringHasPostgresInvalidUnicode(str: string): boolean {
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code === 0) return true;
    if (code >= 0xd800 && code <= 0xdbff) {
      // High surrogate must be followed by a low surrogate
      const next = i + 1 < str.length ? str.charCodeAt(i + 1) : 0;
      if (next < 0xdc00 || next > 0xdfff) return true;
      i++;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      // Lone low surrogate
      return true;
    }
  }
  return false;
}

/**
 * Checks recursively whether a JSON-compatible payload contains `\u0000` (NUL)
 * or unpaired UTF-16 surrogates, which PostgreSQL JSONB rejects with SQLSTATE 22P05.
 */
export function hasPostgresUnsupportedUnicode(value: unknown): boolean {
  if (typeof value === 'string') return stringHasPostgresInvalidUnicode(value);
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      if (hasPostgresUnsupportedUnicode(value[i])) return true;
    }
    return false;
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (stringHasPostgresInvalidUnicode(k)) return true;
    if (hasPostgresUnsupportedUnicode(v)) return true;
  }
  return false;
}

function encodePostgresUnsafeString(str: string): string {
  const escaped = str.replaceAll(UNICODE_ESCAPE_PREFIX, UNICODE_ESCAPED_PREFIX);
  let out = '';
  for (let i = 0; i < escaped.length; i++) {
    const code = escaped.charCodeAt(i);
    if (code === 0) {
      out += UNICODE_NUL_TOKEN;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < escaped.length ? escaped.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += escaped[i] + escaped[i + 1];
        i++;
      } else {
        out += `__NC_USUR_${code.toString(16).toUpperCase().padStart(4, '0')}__`;
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      out += `__NC_USUR_${code.toString(16).toUpperCase().padStart(4, '0')}__`;
    } else {
      out += escaped[i];
    }
  }
  return out;
}

function decodePostgresUnsafeString(str: string): string {
  if (!str.includes(UNICODE_ESCAPE_PREFIX)) return str;
  const restoredSurrogates = str
    .replaceAll(UNICODE_NUL_TOKEN, '\u0000')
    .replace(/__NC_USUR_([0-9A-F]{4})__/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)));
  return restoredSurrogates.replaceAll(UNICODE_ESCAPED_PREFIX, UNICODE_ESCAPE_PREFIX);
}

function mapJsonStringsRecursive(value: unknown, fn: (s: string) => string): any {
  if (typeof value === 'string') return fn(value);
  if (!value || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.map((item) => mapJsonStringsRecursive(item, fn));
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (v === undefined) continue;
    out[fn(k)] = mapJsonStringsRecursive(v, fn);
  }
  return out;
}

/**
 * Losslessly encodes `\u0000` and unpaired UTF-16 surrogates ONLY when present so
 * PostgreSQL JSONB accepts the record without silently stripping or altering story text.
 * Clean payloads pass through untouched.
 */
export function encodePostgresSafeJsonb(payload: any): {
  encodedPayload: any;
  usedUnicodeEncoding: boolean;
} {
  if (!hasPostgresUnsupportedUnicode(payload)) {
    return { encodedPayload: payload, usedUnicodeEncoding: false };
  }
  const transformed = mapJsonStringsRecursive(payload, encodePostgresUnsafeString);
  if (transformed && typeof transformed === 'object' && !Array.isArray(transformed)) {
    return {
      encodedPayload: {
        ...transformed,
        [UNICODE_ENCODING_KEY]: 'v1',
      },
      usedUnicodeEncoding: true,
    };
  }
  return {
    encodedPayload: {
      [UNICODE_ENCODING_KEY]: 'v1',
      [UNICODE_WRAPPED_VALUE_KEY]: transformed,
    },
    usedUnicodeEncoding: true,
  };
}

/**
 * Reverses `encodePostgresSafeJsonb` transparently, restoring the exact original characters.
 */
export function decodePostgresSafeJsonb<T = any>(payload: any): T {
  if (
    !payload ||
    typeof payload !== 'object' ||
    Array.isArray(payload) ||
    payload[UNICODE_ENCODING_KEY] !== 'v1'
  ) {
    return payload as T;
  }
  if (UNICODE_WRAPPED_VALUE_KEY in payload) {
    return mapJsonStringsRecursive(
      payload[UNICODE_WRAPPED_VALUE_KEY],
      decodePostgresUnsafeString
    ) as T;
  }
  const clone: Record<string, unknown> = { ...payload };
  delete clone[UNICODE_ENCODING_KEY];
  return mapJsonStringsRecursive(clone, decodePostgresUnsafeString) as T;
}

export function isStoragePayloadEnvelope(value: unknown): value is StoragePayloadEnvelope {
  return Boolean(
    value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      (value as any).__ncStoragePayload === 'v1' &&
      typeof (value as any).storagePath === 'string' &&
      typeof (value as any).sha256 === 'string'
  );
}

export function buildUserEntityPayloadStoragePath(
  userId: string,
  entityType: CloudSyncEntityType,
  contentHash: string
): string {
  const cleanUser = validateStorageUserId(userId);
  const cleanHash = (contentHash || '').trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(cleanHash)) {
    throw new Error('Invalid SHA-256 content hash for offloaded entity payload.');
  }
  return `${cleanUser}/payloads/${entityType}/${cleanHash}.json`;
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

function extractErrorCode(err: any): string {
  return String(err?.code ?? err?.status ?? err?.statusCode ?? '').trim();
}

export function isStatementTimeoutError(err: any): boolean {
  const code = extractErrorCode(err);
  const msg = String(err?.message || err || '').toLowerCase();
  return (
    code === '57014' ||
    msg.includes('statement timeout') ||
    msg.includes('canceling statement due to statement timeout') ||
    msg.includes('query_canceled')
  );
}

export function isPayloadTooLargeError(err: any): boolean {
  const status = Number(err?.status ?? err?.statusCode ?? 0);
  const msg = String(err?.message || err || '').toLowerCase();
  return (
    status === 413 ||
    msg.includes('413') ||
    msg.includes('payload too large') ||
    msg.includes('request entity too large') ||
    msg.includes('entity too large') ||
    msg.includes('too large') ||
    msg.includes('exceeds maximum')
  );
}

export function isTransientCloudError(err: any): boolean {
  if (isPayloadTooLargeError(err)) return false;
  const code = extractErrorCode(err);
  if (
    code === '42501' || // RLS / insufficient_privilege
    code === '42P01' || // undefined_table
    code === '22P05' || // untranslatable_character
    code === '22P02' || // invalid_text_representation
    code === '23505' || // unique_violation
    code === 'PGRST205'
  ) {
    return false;
  }

  if (isStatementTimeoutError(err)) return true;

  if (
    code === '40001' ||
    code === '40P01' ||
    code.startsWith('08') ||
    code.startsWith('53') ||
    code.startsWith('57P')
  ) {
    return true;
  }

  const status = Number(err?.status ?? err?.statusCode ?? 0);
  if (status === 408 || status === 429 || (status >= 500 && status <= 599)) {
    return true;
  }

  const msg = String(err?.message || err || '').toLowerCase();
  if (msg.includes('security block') || msg.includes('row-level security') || msg.includes('permission denied')) {
    return false;
  }

  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('load failed') ||
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('aborterror') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('socket hang up') ||
    msg.includes('bad gateway') ||
    msg.includes('service unavailable') ||
    msg.includes('gateway timeout') ||
    msg.includes('too many requests')
  );
}

function formatSupabaseErrorDetails(err: any, payloadBytes?: number): string {
  const parts: string[] = [];
  const msg = err?.message ? String(err.message) : 'Unknown error';
  parts.push(msg);
  const code = extractErrorCode(err);
  if (code && !msg.includes(code)) {
    parts.push(`[code: ${code}]`);
  }
  if (err?.details && typeof err.details === 'string' && !msg.includes(err.details)) {
    parts.push(`details: ${err.details}`);
  }
  if (err?.hint && typeof err.hint === 'string' && !msg.includes(err.hint)) {
    parts.push(`hint: ${err.hint}`);
  }
  if (typeof payloadBytes === 'number' && payloadBytes > 0) {
    const sizeKb = (payloadBytes / 1024).toFixed(1);
    parts.push(`(payload: ${sizeKb} KB)`);
  }
  return parts.join(' ');
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sanitizeEntityPayloadForCloud(
  entityType: CloudSyncEntityType,
  id: string,
  payload: any
): any {
  if (entityType === 'books') {
    const sanitized = sanitizeBookForCloud(payload as BookRecord);
    assertNoPlaintextSecrets(sanitized, `book(${id})`);
    return sanitized;
  }
  if (entityType === 'user_settings') {
    if (!isSettingKeySyncable(id)) {
      throw new Error(`Refused to sync device-local setting key "${id}" to cloud.`);
    }
    const sanitized = sanitizeSettingForCloud(id, payload);
    assertNoPlaintextSecrets(sanitized, `user_settings(${id})`);
    return sanitized;
  }
  if (entityType === 'user_preferences') {
    if (!isLocalStorageKeySyncable(id)) {
      throw new Error(`Refused to sync device-local preference key "${id}" to cloud.`);
    }
    assertNoPlaintextSecrets(payload, `user_preferences(${id})`);
    return payload;
  }
  assertNoPlaintextSecrets(payload, `${entityType}(${id})`);
  return payload;
}

function extractIndexedColumns(
  entityType: CloudSyncEntityType,
  payload: any
): Record<string, unknown> {
  if (!payload || typeof payload !== 'object') return {};
  switch (entityType) {
    case 'books':
      return {
        title: typeof payload.title === 'string' ? payload.title : null,
      };
    case 'stories':
    case 'imported_sources':
    case 'scenes':
    case 'diary_entries':
    case 'world_maps':
    case 'map_locations':
    case 'map_markers':
      return {
        book_id: typeof payload.bookId === 'string' ? payload.bookId : null,
      };
    case 'characters':
    case 'backgrounds':
    case 'interactions':
      return {
        book_id: typeof payload.bookId === 'string' ? payload.bookId : null,
        is_shared: payload.isShared === true,
      };
    default:
      return {};
  }
}

function extractClientUpdatedAt(payload: any): number {
  if (payload && typeof payload === 'object') {
    if (typeof payload.updatedAt === 'number' && Number.isFinite(payload.updatedAt)) {
      return Math.trunc(payload.updatedAt);
    }
    if (typeof payload.lastModified === 'number' && Number.isFinite(payload.lastModified)) {
      return Math.trunc(payload.lastModified);
    }
    if (typeof payload.createdAt === 'number' && Number.isFinite(payload.createdAt)) {
      return Math.trunc(payload.createdAt);
    }
  }
  return Date.now();
}

async function blobToUint8ArraySafe(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') {
    return new Uint8Array(await blob.arrayBuffer());
  }
  if (typeof FileReader !== 'undefined') {
    const ab = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error || new Error('Failed to read Storage Blob.'));
      reader.readAsArrayBuffer(blob);
    });
    return new Uint8Array(ab);
  }
  throw new Error('Unable to read binary Blob in this runtime.');
}

export class CloudSyncRepository {
  private getClient(clientOverride?: SupabaseClient | null): SupabaseClient {
    const client = clientOverride ?? getSupabaseClient();
    if (!client) {
      throw new Error('Supabase client is not configured.');
    }
    return client;
  }

  private async hydratePayloadIfNeeded<T = any>(params: {
    userId: string;
    rawPayload: any;
    client: SupabaseClient;
  }): Promise<T> {
    if (isStoragePayloadEnvelope(params.rawPayload)) {
      const env = params.rawPayload;
      assertUserScopedStoragePath(params.userId, env.storagePath);
      const bucketName = env.bucket || NOVELCRAFT_STORAGE_BUCKET;
      const { data, error } = await params.client.storage
        .from(bucketName)
        .download(env.storagePath);

      if (error || !data) {
        throw new Error(
          `Failed to download offloaded payload for ${env.entityType}/${env.entityId}: ${
            error?.message || 'Missing storage object'
          }`
        );
      }

      const bytes = await blobToUint8ArraySafe(data);
      const actualSha = await computeSha256Hex(bytes);
      if (actualSha !== env.sha256.toLowerCase()) {
        throw new Error(
          `Integrity check failed for offloaded payload ${env.entityType}/${env.entityId}: SHA-256 mismatch.`
        );
      }
      const parsed = JSON.parse(textDecoder.decode(bytes));
      return decodePostgresSafeJsonb<T>(parsed);
    }
    return decodePostgresSafeJsonb<T>(params.rawPayload);
  }

  private async uploadOffloadedPayload(params: {
    userId: string;
    entityType: CloudSyncEntityType;
    entityId: string;
    canonicalJson: string;
    contentHash: string;
    title?: string;
    client: SupabaseClient;
    retryBaseDelayMs: number;
  }): Promise<StoragePayloadEnvelope> {
    const storagePath = buildUserEntityPayloadStoragePath(
      params.userId,
      params.entityType,
      params.contentHash
    );
    assertUserScopedStoragePath(params.userId, storagePath);

    const bytes = textEncoder.encode(params.canonicalJson);
    const blob = new Blob([bytes], { type: 'application/json' });
    const maxAttempts = 3;
    let lastErr: any = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const { error } = await params.client.storage
          .from(NOVELCRAFT_STORAGE_BUCKET)
          .upload(storagePath, blob, {
            contentType: 'application/json',
            upsert: false,
          });
        if (!error || isStorageDuplicateError(error)) {
          lastErr = null;
          break;
        }
        lastErr = error;
        if (!isTransientCloudError(error) || attempt === maxAttempts) {
          break;
        }
      } catch (thrown: any) {
        lastErr = thrown;
        if (!isTransientCloudError(thrown) || attempt === maxAttempts) {
          break;
        }
      }
      if (params.retryBaseDelayMs > 0) {
        await sleepMs(params.retryBaseDelayMs * Math.pow(2, attempt - 1));
      }
    }

    if (lastErr) {
      throw new Error(
        `Failed to upload large payload for ${params.entityType}/${params.entityId} to private storage: ${formatSupabaseErrorDetails(
          lastErr,
          bytes.byteLength
        )}`
      );
    }

    return {
      __ncStoragePayload: 'v1',
      bucket: NOVELCRAFT_STORAGE_BUCKET,
      storagePath,
      sha256: params.contentHash,
      byteSize: bytes.byteLength,
      entityType: params.entityType,
      entityId: params.entityId,
      ...(params.title ? { title: params.title } : {}),
    };
  }

  /**
   * Verifies that the authenticated session can access the NovelCraft cloud sync tables
   * in Supabase, distinguishing missing tables from PostgreSQL role privilege errors (42501)
   * and missing/expired auth sessions.
   */
  async checkCloudSchemaHealth(clientOverride?: SupabaseClient): Promise<CloudSchemaHealthResult> {
    const checkedAt = Date.now();
    try {
      const client = this.getClient(clientOverride);

      if (client.auth && typeof client.auth.getSession === 'function') {
        const { data: sessionData, error: sessionErr } = await client.auth.getSession();
        if (sessionErr) {
          return {
            ready: false,
            needsSqlMigration: false,
            reason: 'not_authenticated',
            errorCode: String((sessionErr as any).code || 'SESSION_ERROR'),
            checkedAt,
            error: sessionErr.message || 'Could not verify your active Supabase session.',
          };
        }
        if (!sessionData?.session?.access_token) {
          return {
            ready: false,
            needsSqlMigration: false,
            reason: 'not_authenticated',
            errorCode: 'NO_SESSION',
            checkedAt,
            error: 'No active authenticated Supabase session was found. Please sign out and sign in again.',
          };
        }
      }

      const { error } = await client.from('books').select('id').limit(1);
      if (error) {
        const code = String((error as any).code || '');
        const msg = String(error.message || '');
        const lowerMsg = msg.toLowerCase();
        const missingTable =
          code === '42P01' ||
          code === 'PGRST205' ||
          lowerMsg.includes('does not exist') ||
          lowerMsg.includes('could not find the table');
        const permissionDenied =
          code === '42501' || lowerMsg.includes('permission denied');

        if (missingTable) {
          return {
            ready: false,
            needsSqlMigration: true,
            reason: 'missing_tables',
            errorCode: code || '42P01',
            checkedAt,
            error:
              'Cloud sync tables are not created yet. Run supabase/migrations/001_novelcraft_cloud_sync.sql in your Supabase SQL Editor.',
          };
        }

        if (permissionDenied) {
          return {
            ready: false,
            needsSqlMigration: false,
            reason: 'permission_denied',
            errorCode: code || '42501',
            checkedAt,
            error: msg || 'permission denied for table books',
          };
        }

        return {
          ready: false,
          needsSqlMigration: false,
          reason: 'network_or_unknown',
          errorCode: code || null,
          checkedAt,
          error: msg || 'Could not verify cloud sync schema.',
        };
      }
      return {
        ready: true,
        needsSqlMigration: false,
        reason: 'ready',
        errorCode: null,
        checkedAt,
      };
    } catch (err: any) {
      return {
        ready: false,
        needsSqlMigration: false,
        reason: 'network_or_unknown',
        errorCode: err?.code ? String(err.code) : null,
        checkedAt,
        error: err?.message || 'Could not reach Supabase database.',
      };
    }
  }

  /**
   * Computes a lightweight summary of all active cloud records & asset bytes for the user.
   */
  async getCloudWorkspaceSummary(params: {
    userId: string;
    client?: SupabaseClient;
  }): Promise<CloudWorkspaceSummary> {
    const client = this.getClient(params.client);
    const userId = validateStorageUserId(params.userId);

    const counts = {
      books: 0,
      stories: 0,
      imported_sources: 0,
      characters: 0,
      backgrounds: 0,
      scenes: 0,
      diary_entries: 0,
      interactions: 0,
      custom_fonts: 0,
      world_maps: 0,
      map_locations: 0,
      map_markers: 0,
      user_settings: 0,
      user_preferences: 0,
      asset_blobs: 0,
    };

    for (const entityType of ALL_CLOUD_SYNC_ENTITY_TYPES) {
      const { count, error } = await client
        .from(entityType)
        .select('id', { count: 'exact', head: true })
        .eq('user_id', userId)
        .is('deleted_at', null);

      if (error) {
        if (OPTIONAL_MAP_CLOUD_ENTITY_TYPES.has(entityType) && isMissingCloudTableError(error)) {
          counts[entityType] = 0;
          continue;
        }
        throw new Error(`Failed to count cloud "${entityType}": ${error.message}`);
      }
      counts[entityType] = count || 0;
    }

    const { data: blobSizes, error: blobErr } = await client
      .from('asset_blobs')
      .select('byte_size')
      .eq('user_id', userId)
      .is('deleted_at', null);

    if (blobErr) {
      throw new Error(`Failed to inspect cloud asset blobs: ${blobErr.message}`);
    }

    let totalBlobBytes = 0;
    const rows = blobSizes || [];
    counts.asset_blobs = rows.length;
    for (const row of rows) {
      totalBlobBytes += Number((row as any).byte_size || 0);
    }

    const hasAnyData =
      counts.books > 0 ||
      counts.stories > 0 ||
      counts.characters > 0 ||
      counts.backgrounds > 0 ||
      counts.scenes > 0 ||
      counts.diary_entries > 0 ||
      counts.interactions > 0 ||
      counts.custom_fonts > 0 ||
      counts.world_maps > 0 ||
      counts.map_locations > 0 ||
      counts.map_markers > 0 ||
      counts.imported_sources > 0 ||
      counts.asset_blobs > 0;

    return {
      hasAnyData,
      counts,
      totalBlobBytes,
    };
  }

  /**
   * Fetches ONLY lightweight metadata columns (no JSONB `payload`) for a single record.
   * Prevents downloading multi-megabyte story payloads during existence checks, hash verification,
   * and retry reconciliation.
   */
  async fetchCloudEntityMetaById(params: {
    userId: string;
    entityType: CloudSyncEntityType;
    id: string;
    client?: SupabaseClient;
    retryBaseDelayMs?: number;
  }): Promise<CloudEntityMetaRow | null> {
    const client = this.getClient(params.client);
    const userId = validateStorageUserId(params.userId);
    const retryDelay = params.retryBaseDelayMs ?? 450;
    const maxAttempts = 3;
    let lastErr: any = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const { data, error } = await client
          .from(params.entityType)
          .select(LIGHTWEIGHT_ENTITY_COLUMNS)
          .eq('user_id', userId)
          .eq('id', params.id)
          .maybeSingle();

        if (!error) {
          return (data as CloudEntityMetaRow | null) ?? null;
        }
        lastErr = error;
        if (!isTransientCloudError(error) || attempt === maxAttempts) {
          break;
        }
      } catch (thrown: any) {
        lastErr = thrown;
        if (!isTransientCloudError(thrown) || attempt === maxAttempts) {
          break;
        }
      }
      if (retryDelay > 0) {
        await sleepMs(retryDelay * Math.pow(2, attempt - 1));
      }
    }

    throw new Error(
      `Failed to inspect ${params.entityType}/${params.id}: ${formatSupabaseErrorDetails(lastErr)}`
    );
  }

  /**
   * Fetches lightweight metadata (NO `payload`) for all rows of an entity type for a user.
   * Ideal for fast targeted-retry diffing and post-migration content-hash verification.
   */
  async fetchCloudEntityMetaMap(params: {
    userId: string;
    entityType: CloudSyncEntityType;
    includeDeleted?: boolean;
    client?: SupabaseClient;
    retryBaseDelayMs?: number;
  }): Promise<Map<string, CloudEntityMetaRow>> {
    const client = this.getClient(params.client);
    const userId = validateStorageUserId(params.userId);
    const retryDelay = params.retryBaseDelayMs ?? 450;
    const maxAttempts = 3;
    let lastErr: any = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        let query = client
          .from(params.entityType)
          .select(LIGHTWEIGHT_ENTITY_COLUMNS)
          .eq('user_id', userId)
          .order('updated_at', { ascending: true });

        if (!params.includeDeleted) {
          query = query.is('deleted_at', null);
        }

        const { data, error } = await query;
        if (!error) {
          const map = new Map<string, CloudEntityMetaRow>();
          for (const row of (data || []) as CloudEntityMetaRow[]) {
            if (row?.id) map.set(row.id, row);
          }
          return map;
        }
        if (
          OPTIONAL_MAP_CLOUD_ENTITY_TYPES.has(params.entityType) &&
          isMissingCloudTableError(error)
        ) {
          return new Map<string, CloudEntityMetaRow>();
        }
        lastErr = error;
        if (!isTransientCloudError(error) || attempt === maxAttempts) {
          break;
        }
      } catch (thrown: any) {
        lastErr = thrown;
        if (!isTransientCloudError(thrown) || attempt === maxAttempts) {
          break;
        }
      }
      if (retryDelay > 0) {
        await sleepMs(retryDelay * Math.pow(2, attempt - 1));
      }
    }

    throw new Error(
      `Failed to fetch cloud metadata for "${params.entityType}": ${formatSupabaseErrorDetails(lastErr)}`
    );
  }

  /**
   * Fetches a single entity row by ID for the authenticated user, transparently hydrating
   * any Storage-offloaded large payload and reversing any lossless PostgreSQL Unicode encoding.
   */
  async fetchCloudEntityById<T = any>(params: {
    userId: string;
    entityType: CloudSyncEntityType;
    id: string;
    client?: SupabaseClient;
  }): Promise<CloudEntityRow<T> | null> {
    const client = this.getClient(params.client);
    const userId = validateStorageUserId(params.userId);
    const { data, error } = await client
      .from(params.entityType)
      .select('*')
      .eq('user_id', userId)
      .eq('id', params.id)
      .maybeSingle();

    if (error) {
      throw new Error(
        `Failed to fetch ${params.entityType}/${params.id}: ${formatSupabaseErrorDetails(error)}`
      );
    }
    if (!data) return null;
    const row = data as CloudEntityRow<T>;
    const hydratedPayload = await this.hydratePayloadIfNeeded<T>({
      userId,
      rawPayload: row.payload,
      client,
    });
    return {
      ...row,
      payload: hydratedPayload,
    };
  }

  /**
   * Upserts a structured entity with strict secret sanitization, canonical content hashing,
   * lightweight write confirmation (never `.select('*')` on writes), lossless Unicode safety,
   * bounded retries with backoff & idempotent commit verification, optional large-payload
   * private Storage offload, and optimistic concurrency conflict detection.
   */
  async upsertCloudEntity<T = any>(params: {
    userId: string;
    entityType: CloudSyncEntityType;
    id: string;
    payload: T;
    expectedVersion?: number | null;
    forceOverwrite?: boolean;
    deviceId?: string;
    client?: SupabaseClient;
    maxAttempts?: number;
    retryBaseDelayMs?: number;
    inlinePayloadSoftLimitBytes?: number;
    largePayloadFallbackMinBytes?: number;
  }): Promise<UpsertCloudEntityResult<T>> {
    const client = this.getClient(params.client);
    const userId = validateStorageUserId(params.userId);
    const sanitizedPayload = sanitizeEntityPayloadForCloud(
      params.entityType,
      params.id,
      params.payload
    );

    // Validate JSON serializability before computing hash or sending to PostgreSQL
    let canonicalJson: string;
    try {
      canonicalJson = canonicalJsonStringify(sanitizedPayload);
    } catch (jsonErr: any) {
      throw new Error(
        `Invalid non-JSON payload for ${params.entityType}/${params.id}: ${
          jsonErr?.message || 'Unable to serialize payload'
        }`
      );
    }

    const payloadBytes = textEncoder.encode(canonicalJson);
    const payloadByteSize = payloadBytes.byteLength;
    const contentHash = await computeSha256Hex(payloadBytes);
    const clientUpdatedAt = extractClientUpdatedAt(sanitizedPayload);
    const indexedCols = extractIndexedColumns(params.entityType, sanitizedPayload);

    const retryBaseDelayMs = params.retryBaseDelayMs ?? 600;
    const maxAttempts = Math.max(1, Math.min(params.maxAttempts ?? 3, 5));
    const inlineLimit = params.inlinePayloadSoftLimitBytes ?? INLINE_JSONB_SOFT_LIMIT_BYTES;
    const fallbackMinBytes = params.largePayloadFallbackMinBytes ?? LARGE_PAYLOAD_FALLBACK_MIN_BYTES;

    // 1. Lightweight metadata check (never downloads huge JSONB payloads unnecessarily)
    const existingMeta = await this.fetchCloudEntityMetaById({
      userId,
      entityType: params.entityType,
      id: params.id,
      client,
      retryBaseDelayMs,
    });

    if (existingMeta) {
      // Idempotent retry: identical content and active -> skip write
      if (existingMeta.content_hash === contentHash && existingMeta.deleted_at === null) {
        return {
          status: 'unchanged',
          row: {
            ...existingMeta,
            payload: sanitizedPayload,
          },
        };
      }

      // Optimistic concurrency conflict check (fetch full remote payload ONLY when a conflict occurs)
      if (
        !params.forceOverwrite &&
        params.expectedVersion !== undefined &&
        params.expectedVersion !== null &&
        Number(existingMeta.version) !== Number(params.expectedVersion)
      ) {
        const fullExisting = await this.fetchCloudEntityById<T>({
          userId,
          entityType: params.entityType,
          id: params.id,
          client,
        });
        return {
          status: 'conflict',
          row:
            fullExisting ??
            ({
              ...existingMeta,
              payload: undefined as unknown as T,
            } as CloudEntityRow<T>),
        };
      }
    }

    const canOffloadToStorage = Boolean(
      client.storage && typeof client.storage.from === 'function'
    );
    const titleHint =
      sanitizedPayload && typeof sanitizedPayload === 'object' && typeof (sanitizedPayload as any).title === 'string'
        ? (sanitizedPayload as any).title
        : undefined;

    let offloadedToStorage = false;
    let payloadToStore: any;

    if (canOffloadToStorage && payloadByteSize > inlineLimit) {
      payloadToStore = await this.uploadOffloadedPayload({
        userId,
        entityType: params.entityType,
        entityId: params.id,
        canonicalJson,
        contentHash,
        title: titleHint,
        client,
        retryBaseDelayMs,
      });
      offloadedToStorage = true;
    } else {
      payloadToStore = encodePostgresSafeJsonb(sanitizedPayload).encodedPayload;
    }

    const isUpdate = Boolean(existingMeta);
    const nextVersion = existingMeta ? Number(existingMeta.version || 0) + 1 : 1;

    const executeWriteOnce = async (
      storedPayload: any,
      versionToWrite: number,
      mode: 'update' | 'upsert'
    ): Promise<{ data: CloudEntityMetaRow | null; error: any }> => {
      if (mode === 'update') {
        const res = await client
          .from(params.entityType)
          .update({
            ...indexedCols,
            payload: storedPayload,
            version: versionToWrite,
            content_hash: contentHash,
            client_updated_at: clientUpdatedAt,
            deleted_at: null,
            last_device_id: params.deviceId || null,
          })
          .eq('user_id', userId)
          .eq('id', params.id)
          .select(LIGHTWEIGHT_ENTITY_COLUMNS)
          .single();
        return {
          data: (res.data as CloudEntityMetaRow | null) ?? null,
          error: res.error,
        };
      }

      const res = await client
        .from(params.entityType)
        .upsert(
          {
            user_id: userId,
            id: params.id,
            ...indexedCols,
            payload: storedPayload,
            version: versionToWrite,
            content_hash: contentHash,
            client_updated_at: clientUpdatedAt,
            deleted_at: null,
            last_device_id: params.deviceId || null,
          },
          { onConflict: 'user_id,id' }
        )
        .select(LIGHTWEIGHT_ENTITY_COLUMNS)
        .single();
      return {
        data: (res.data as CloudEntityMetaRow | null) ?? null,
        error: res.error,
      };
    };

    let lastErr: any = null;
    const writeMode: 'update' | 'upsert' = isUpdate ? 'update' : 'upsert';

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      // Before retrying after a timeout/network error, confirm whether the previous write
      // actually committed on PostgreSQL so we never double-write unnecessarily.
      if (attempt > 1) {
        try {
          const confirmedMeta = await this.fetchCloudEntityMetaById({
            userId,
            entityType: params.entityType,
            id: params.id,
            client,
            retryBaseDelayMs: 0,
          });
          if (
            confirmedMeta &&
            confirmedMeta.content_hash === contentHash &&
            confirmedMeta.deleted_at === null
          ) {
            return {
              status: isUpdate ? 'updated' : 'created',
              row: {
                ...confirmedMeta,
                payload: sanitizedPayload,
              },
              offloadedToStorage,
            };
          }
        } catch {
          // Proceed with retry if verification probe also hit a transient network issue
        }
      }

      try {
        const { data: savedMeta, error: writeErr } = await executeWriteOnce(
          payloadToStore,
          nextVersion,
          writeMode
        );

        if (!writeErr && savedMeta) {
          if (savedMeta.content_hash !== contentHash) {
            throw new Error(
              `Cloud hash verification mismatch after writing ${params.entityType}/${params.id}: expected ${contentHash}, received ${savedMeta.content_hash}.`
            );
          }
          return {
            status: isUpdate ? 'updated' : 'created',
            row: {
              ...savedMeta,
              payload: sanitizedPayload,
            },
            offloadedToStorage,
          };
        }

        lastErr = writeErr || new Error('Empty confirmation response from Supabase.');
      } catch (thrown: any) {
        lastErr = thrown;
      }

      // If an inline DB write hit HTTP 413 Payload Too Large or PostgreSQL statement timeout (57014)
      // on a large payload, seamlessly offload the JSON payload to private Storage and retry immediately.
      const shouldFallbackToStorage =
        !offloadedToStorage &&
        canOffloadToStorage &&
        (isPayloadTooLargeError(lastErr) ||
          (isStatementTimeoutError(lastErr) && payloadByteSize >= fallbackMinBytes));

      if (shouldFallbackToStorage) {
        payloadToStore = await this.uploadOffloadedPayload({
          userId,
          entityType: params.entityType,
          entityId: params.id,
          canonicalJson,
          contentHash,
          title: titleHint,
          client,
          retryBaseDelayMs,
        });
        offloadedToStorage = true;
        // Try writing the compact storage pointer envelope immediately
        const { data: pointerMeta, error: pointerErr } = await executeWriteOnce(
          payloadToStore,
          nextVersion,
          writeMode
        );
        if (!pointerErr && pointerMeta) {
          if (pointerMeta.content_hash !== contentHash) {
            throw new Error(
              `Cloud hash verification mismatch after writing ${params.entityType}/${params.id}: expected ${contentHash}, received ${pointerMeta.content_hash}.`
            );
          }
          return {
            status: isUpdate ? 'updated' : 'created',
            row: {
              ...pointerMeta,
              payload: sanitizedPayload,
            },
            offloadedToStorage: true,
          };
        }
        lastErr = pointerErr || lastErr;
      }

      if (!isTransientCloudError(lastErr) || attempt === maxAttempts) {
        break;
      }

      if (retryBaseDelayMs > 0) {
        const jitter = Math.floor(Math.random() * Math.min(250, retryBaseDelayMs));
        await sleepMs(retryBaseDelayMs * Math.pow(2, attempt - 1) + jitter);
      }
    }

    throw new Error(
      `Failed to ${isUpdate ? 'update' : 'create'} ${params.entityType}/${params.id}: ${formatSupabaseErrorDetails(
        lastErr,
        payloadByteSize
      )}`
    );
  }

  /**
   * Soft-deletes a record using a `deleted_at` tombstone so deletions propagate cleanly
   * to other devices without resurrecting deleted items.
   */
  async softDeleteCloudEntity(params: {
    userId: string;
    entityType: CloudSyncEntityType;
    id: string;
    expectedVersion?: number | null;
    forceOverwrite?: boolean;
    deviceId?: string;
    client?: SupabaseClient;
  }): Promise<{ status: 'deleted' | 'already_deleted' | 'not_found' | 'conflict'; row?: CloudEntityRow }> {
    const client = this.getClient(params.client);
    const userId = validateStorageUserId(params.userId);

    const existingMeta = await this.fetchCloudEntityMetaById({
      userId,
      entityType: params.entityType,
      id: params.id,
      client,
    });

    if (!existingMeta) {
      return { status: 'not_found' };
    }
    if (existingMeta.deleted_at !== null) {
      return {
        status: 'already_deleted',
        row: { ...existingMeta, payload: null },
      };
    }
    if (
      !params.forceOverwrite &&
      params.expectedVersion !== undefined &&
      params.expectedVersion !== null &&
      Number(existingMeta.version) !== Number(params.expectedVersion)
    ) {
      const fullExisting = await this.fetchCloudEntityById({
        userId,
        entityType: params.entityType,
        id: params.id,
        client,
      });
      return {
        status: 'conflict',
        row: fullExisting ?? { ...existingMeta, payload: null },
      };
    }

    const deletedAt = new Date().toISOString();
    const { data: updated, error } = await client
      .from(params.entityType)
      .update({
        deleted_at: deletedAt,
        version: Number(existingMeta.version || 1) + 1,
        last_device_id: params.deviceId || null,
      })
      .eq('user_id', userId)
      .eq('id', params.id)
      .select(LIGHTWEIGHT_ENTITY_COLUMNS)
      .single();

    if (error || !updated) {
      throw new Error(
        `Failed to tombstone ${params.entityType}/${params.id}: ${formatSupabaseErrorDetails(error)}`
      );
    }
    return {
      status: 'deleted',
      row: { ...(updated as CloudEntityMetaRow), payload: null },
    };
  }

  /**
   * Fetches only rows modified strictly after `cursorIso` (including tombstones)
   * for incremental two-way synchronization, transparently hydrating offloaded payloads
   * and decoding any lossless Unicode escapes.
   */
  async fetchCloudChangesSince<T = any>(params: {
    userId: string;
    entityType: CloudSyncEntityType;
    cursorIso?: string | null;
    includeDeleted?: boolean;
    client?: SupabaseClient;
  }): Promise<CloudEntityRow<T>[]> {
    const client = this.getClient(params.client);
    const userId = validateStorageUserId(params.userId);

    let query = client
      .from(params.entityType)
      .select('*')
      .eq('user_id', userId)
      .order('updated_at', { ascending: true });

    if (params.cursorIso) {
      query = query.gt('updated_at', params.cursorIso);
    }
    if (params.includeDeleted === false) {
      query = query.is('deleted_at', null);
    }

    const { data, error } = await query;
    if (error) {
      if (
        OPTIONAL_MAP_CLOUD_ENTITY_TYPES.has(params.entityType) &&
        isMissingCloudTableError(error)
      ) {
        return [];
      }
      throw new Error(
        `Failed to fetch delta for "${params.entityType}": ${formatSupabaseErrorDetails(error)}`
      );
    }

    const rawRows = (data || []) as CloudEntityRow<T>[];
    const hydrated: CloudEntityRow<T>[] = [];
    for (const row of rawRows) {
      if (row.deleted_at !== null) {
        hydrated.push(row);
      } else {
        const payload = await this.hydratePayloadIfNeeded<T>({
          userId,
          rawPayload: row.payload,
          client,
        });
        hydrated.push({
          ...row,
          payload,
        });
      }
    }
    return hydrated;
  }
}

export const cloudSyncRepository = new CloudSyncRepository();
