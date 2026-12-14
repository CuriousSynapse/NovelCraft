import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { BookRecord, CharacterAsset, ImportedStoryRecord } from '../src/types/vn';
import {
  assertNoPlaintextSecrets,
  collectAllWorkspaceBlobIds,
  isLocalStorageKeySyncable,
  isSettingKeySyncable,
  mergeRemoteAiConfigPreservingLocalSecrets,
  mergeRemoteBookPreservingLocalSecrets,
  sanitizeBookForCloud,
  stripSecretsFromAiConfig,
} from '../src/services/syncSecretSanitizer';
import {
  assertUserScopedStoragePath,
  buildUserBlobStoragePath,
  cloudStorageService,
  NOVELCRAFT_STORAGE_BUCKET,
} from '../src/services/cloudStorageService';
import {
  cloudSyncRepository,
  computeCanonicalContentHash,
} from '../src/services/cloudSyncRepository';
import { BookManagerService } from '../src/services/bookManager';
import type { IAssetRepository } from '../src/services/storage/assetRepository';

interface TestCase {
  name: string;
  run: () => Promise<void> | void;
}

const tests: TestCase[] = [];
function test(name: string, run: () => Promise<void> | void) {
  tests.push({ name, run });
}

/**
 * In-memory Supabase backend enforcing PostgreSQL RLS (auth.uid() = user_id)
 * and private Storage RLS (first folder segment === auth.uid()).
 */
class MockRlsSupabaseBackend {
  tables = new Map<string, Map<string, Record<string, any>>>();
  storageObjects = new Map<string, { bytes: Uint8Array; mimeType: string }>();
  uploadCallCount = 0;
  private tickMs = Date.parse('2026-12-09T12:00:00.000Z');

  nextIsoTimestamp(): string {
    this.tickMs += 1000;
    return new Date(this.tickMs).toISOString();
  }

  private getTable(name: string): Map<string, Record<string, any>> {
    if (!this.tables.has(name)) {
      this.tables.set(name, new Map());
    }
    return this.tables.get(name)!;
  }

  private rowKey(table: string, row: Record<string, any>): string {
    const idCol = table === 'asset_blobs' ? 'blob_id' : 'id';
    return `${row.user_id}::${row[idCol]}`;
  }

  createClientForUser(authUserId: string): SupabaseClient {
    const backend = this;

    const createQueryBuilder = (table: string) => {
      const filters: Array<(row: Record<string, any>) => boolean> = [];
      let orderBy: { col: string; ascending: boolean } | null = null;
      let limitVal: number | null = null;
      let mode: 'select' | 'upsert' | 'update' = 'select';
      let countHead = false;
      let writePayload: Record<string, any> | null = null;
      let singleMode: 'none' | 'single' | 'maybeSingle' = 'none';

      const execute = async (): Promise<any> => {
        const store = backend.getTable(table);

        if (mode === 'upsert' && writePayload) {
          // Enforce RLS WITH CHECK (auth.uid() = user_id)
          if (writePayload.user_id !== authUserId) {
            return {
              data: null,
              error: { message: 'new row violates row-level security policy', code: '42501' },
            };
          }
          const key = backend.rowKey(table, writePayload);
          const saved = {
            ...writePayload,
            updated_at: backend.nextIsoTimestamp(),
          };
          store.set(key, saved);
          return {
            data: singleMode === 'none' ? [saved] : saved,
            error: null,
          };
        }

        if (mode === 'update' && writePayload) {
          const matched: Record<string, any>[] = [];
          for (const [key, row] of store.entries()) {
            // RLS USING (auth.uid() = user_id)
            if (row.user_id !== authUserId) continue;
            if (filters.every((fn) => fn(row))) {
              const updated = {
                ...row,
                ...writePayload,
                updated_at: backend.nextIsoTimestamp(),
              };
              store.set(key, updated);
              matched.push(updated);
            }
          }
          return {
            data: singleMode === 'none' ? matched : matched[0] ?? null,
            error: null,
          };
        }

        // SELECT with RLS USING (auth.uid() = user_id)
        let rows = Array.from(store.values()).filter(
          (row) => row.user_id === authUserId && filters.every((fn) => fn(row))
        );
        if (orderBy) {
          const { col, ascending } = orderBy;
          rows = rows.sort((a, b) => {
            const av = String(a[col] ?? '');
            const bv = String(b[col] ?? '');
            return ascending ? av.localeCompare(bv) : bv.localeCompare(av);
          });
        }
        if (limitVal !== null) {
          rows = rows.slice(0, limitVal);
        }
        if (countHead) {
          return { data: null, count: rows.length, error: null };
        }
        if (singleMode === 'single') {
          if (rows.length !== 1) {
            return { data: null, error: { message: 'Row not found' } };
          }
          return { data: rows[0], error: null };
        }
        if (singleMode === 'maybeSingle') {
          return { data: rows[0] ?? null, error: null };
        }
        return { data: rows, count: rows.length, error: null };
      };

      const builder: any = {
        select(_cols?: string, opts?: { count?: string; head?: boolean }) {
          if (opts?.head) countHead = true;
          return builder;
        },
        upsert(payload: Record<string, any>) {
          mode = 'upsert';
          writePayload = payload;
          return builder;
        },
        update(payload: Record<string, any>) {
          mode = 'update';
          writePayload = payload;
          return builder;
        },
        eq(col: string, val: any) {
          filters.push((row) => row[col] === val);
          return builder;
        },
        is(col: string, val: null) {
          filters.push((row) => (row[col] ?? null) === val);
          return builder;
        },
        gt(col: string, val: string) {
          filters.push((row) => String(row[col] ?? '') > val);
          return builder;
        },
        order(col: string, opts?: { ascending?: boolean }) {
          orderBy = { col, ascending: opts?.ascending !== false };
          return builder;
        },
        limit(n: number) {
          limitVal = n;
          return builder;
        },
        single() {
          singleMode = 'single';
          return execute();
        },
        maybeSingle() {
          singleMode = 'maybeSingle';
          return execute();
        },
        then(resolve: any, reject: any) {
          return execute().then(resolve, reject);
        },
      };
      return builder;
    };

    return {
      from: (table: string) => createQueryBuilder(table),
      storage: {
        from: (bucket: string) => ({
          upload: async (objectPath: string, blob: Blob, opts?: { contentType?: string }) => {
            if (bucket !== NOVELCRAFT_STORAGE_BUCKET) {
              return { data: null, error: { message: 'Bucket not found' } };
            }
            const firstSegment = objectPath.split('/')[0];
            if (firstSegment !== authUserId) {
              return {
                data: null,
                error: { message: 'new row violates row-level security policy', statusCode: 403 },
              };
            }
            const fullKey = `${bucket}/${objectPath}`;
            if (backend.storageObjects.has(fullKey)) {
              return { data: null, error: { message: 'The resource already exists', statusCode: 409 } };
            }
            const bytes = new Uint8Array(await blob.arrayBuffer());
            backend.storageObjects.set(fullKey, {
              bytes,
              mimeType: opts?.contentType || blob.type || 'application/octet-stream',
            });
            backend.uploadCallCount++;
            return { data: { path: objectPath }, error: null };
          },
          download: async (objectPath: string) => {
            const firstSegment = objectPath.split('/')[0];
            if (firstSegment !== authUserId) {
              return {
                data: null,
                error: { message: 'Access denied by storage RLS policy', statusCode: 403 },
              };
            }
            const obj = backend.storageObjects.get(`${bucket}/${objectPath}`);
            if (!obj) {
              return { data: null, error: { message: 'Object not found', statusCode: 404 } };
            }
            return {
              data: new Blob([obj.bytes.slice()], { type: obj.mimeType }),
              error: null,
            };
          },
          remove: async (paths: string[]) => {
            for (const p of paths) {
              const firstSegment = p.split('/')[0];
              if (firstSegment !== authUserId) {
                return { data: null, error: { message: 'Access denied by storage RLS policy' } };
              }
              backend.storageObjects.delete(`${bucket}/${p}`);
            }
            return { data: [], error: null };
          },
        }),
      },
    } as unknown as SupabaseClient;
  }
}

test('1. SQL migration defines all sync tables, FORCE RLS, auth.uid() policies, triggers, and private Storage bucket', () => {
  const sqlPath = path.resolve(process.cwd(), 'supabase/migrations/001_novelcraft_cloud_sync.sql');
  const sql = fs.readFileSync(sqlPath, 'utf8');

  const expectedTables = [
    'user_profiles',
    'books',
    'stories',
    'imported_sources',
    'characters',
    'backgrounds',
    'scenes',
    'diary_entries',
    'interactions',
    'custom_fonts',
    'user_settings',
    'user_preferences',
    'asset_blobs',
    'workspace_snapshots',
  ];

  for (const tbl of expectedTables) {
    assert.ok(
      sql.includes(`CREATE TABLE IF NOT EXISTS public.${tbl}`),
      `Missing CREATE TABLE for ${tbl}`
    );
    assert.ok(sql.includes(`'${tbl}'`), `Table ${tbl} missing from RLS/trigger table list`);
  }

  assert.ok(sql.includes('ENABLE ROW LEVEL SECURITY'));
  assert.ok(sql.includes('FORCE ROW LEVEL SECURITY'));
  assert.ok(sql.includes('FOR SELECT TO authenticated USING (auth.uid() = user_id)'));
  assert.ok(sql.includes('FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id)'));
  assert.ok(
    sql.includes(
      'FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id)'
    )
  );
  assert.ok(sql.includes('FOR DELETE TO authenticated USING (auth.uid() = user_id)'));
  assert.ok(sql.includes('novelcraft_set_updated_at'));
  assert.ok(sql.includes("'novelcraft-assets'"));
  assert.ok(sql.includes('SET public = FALSE'));
  assert.ok(sql.includes("(storage.foldername(name))[1] = auth.uid()::text"));
});

test('2. Secret sanitizer strips API keys, preserves safe settings, and merges local keys on remote pull', () => {
  const rawAiConfig = {
    provider: 'deepseek' as const,
    model: 'deepseek-chat',
    deepseekApiKey: 'sk-deepseek-super-secret',
    fishAudioApiKey: 'fish-secret-token-999',
    deepseekModel: 'deepseek-chat' as const,
    maxOutputTokens: 4096,
    thinkingMode: true,
  };

  const sanitized = stripSecretsFromAiConfig(rawAiConfig)!;
  assert.equal((sanitized as any).deepseekApiKey, undefined);
  assert.equal((sanitized as any).fishAudioApiKey, undefined);
  assert.equal(sanitized.maxOutputTokens, 4096);
  assert.equal(sanitized.provider, 'deepseek');
  assertNoPlaintextSecrets(sanitized);

  assert.throws(
    () => assertNoPlaintextSecrets({ nested: { deepseekApiKey: 'sk-leak' } }),
    /Security block/i
  );

  const remoteUpdated = {
    ...sanitized,
    maxOutputTokens: 8192,
    thinkingMode: false,
  };
  const merged = mergeRemoteAiConfigPreservingLocalSecrets(remoteUpdated, rawAiConfig)!;
  assert.equal(merged.maxOutputTokens, 8192);
  assert.equal(merged.thinkingMode, false);
  assert.equal(merged.deepseekApiKey, 'sk-deepseek-super-secret');
  assert.equal(merged.fishAudioApiKey, 'fish-secret-token-999');

  const localBook = {
    id: 'book_1',
    title: 'Hogwarts',
    aiConfiguration: rawAiConfig,
  } as BookRecord;
  const cloudBook = sanitizeBookForCloud(localBook);
  assert.equal(cloudBook.aiConfiguration?.deepseekApiKey, undefined);
  assert.equal(cloudBook.aiConfiguration?.fishAudioApiKey, undefined);

  const mergedBook = mergeRemoteBookPreservingLocalSecrets(
    { ...cloudBook, title: 'Hogwarts Revised' },
    localBook
  );
  assert.equal(mergedBook.title, 'Hogwarts Revised');
  assert.equal(mergedBook.aiConfiguration?.deepseekApiKey, 'sk-deepseek-super-secret');
});

test('3. Sync allowlist/denylist keeps active_book_id, auth tokens, and temp keys strictly device-local', () => {
  assert.equal(isSettingKeySyncable('ai_config'), true);
  assert.equal(isSettingKeySyncable('canon_knowledge_collections_v1'), true);
  assert.equal(isSettingKeySyncable('active_book_id'), false);
  assert.equal(isSettingKeySyncable('active_story_id'), false);
  assert.equal(isSettingKeySyncable('starter_pack_seeded_v1'), false);
  assert.equal(isSettingKeySyncable('backup_pre_book_migration'), false);

  assert.equal(isLocalStorageKeySyncable('novelcraft_fish_audio_tts_settings_v1'), true);
  assert.equal(isLocalStorageKeySyncable('novelcraft_custom_scene_categories_v1'), true);
  assert.equal(isLocalStorageKeySyncable('novelcraft_player_character_profile_v1_book1'), true);
  assert.equal(isLocalStorageKeySyncable('novelcraft_ai_direction_persistent_book_b1'), true);
  assert.equal(isLocalStorageKeySyncable('novelcraft_ai_direction_temporary_book_b1'), false);
  assert.equal(isLocalStorageKeySyncable('novelcraft_workspace_backup_meta_v1'), false);
  assert.equal(isLocalStorageKeySyncable('novelcraft_supabase_auth_v1'), false);
});

test('4. BookManager.exportBookPackage strips per-book API keys from exported packages', async () => {
  const book = {
    id: 'book_secret_test',
    title: 'Secret Test Book',
    activeStoryId: 'story_secret_test',
    characterIds: [],
    backgroundIds: [],
    sceneIds: [],
    createdAt: 1000,
    updatedAt: 2000,
    aiConfiguration: {
      provider: 'deepseek',
      model: 'deepseek-chat',
      deepseekApiKey: 'sk-must-not-export',
      fishAudioApiKey: 'fish-must-not-export',
      maxOutputTokens: 4096,
    },
  } as unknown as BookRecord;

  const story = {
    id: 'story_secret_test',
    bookId: 'book_secret_test',
    title: 'Secret Story',
    parsedMessages: [],
    createdAt: 1000,
    updatedAt: 2000,
  } as unknown as ImportedStoryRecord;

  const repo = {
    getBook: async (id: string) => (id === book.id ? book : null),
    getImportedStory: async (id: string) => (id === story.id ? story : null),
    getBackgrounds: async () => [],
    getCharacters: async () => [],
    getScenes: async () => [],
    getBlob: async () => null,
    getSetting: async () => null,
    listInteractionAssets: async () => [],
    getDiaryEntriesByBook: async () => [],
    getCustomFonts: async () => [],
  } as unknown as IAssetRepository;

  const pkg = await BookManagerService.exportBookPackage(book.id, repo);
  assert.equal(pkg.book.aiConfiguration?.deepseekApiKey, undefined);
  assert.equal(pkg.book.aiConfiguration?.fishAudioApiKey, undefined);
  assert.equal(pkg.book.aiConfiguration?.maxOutputTokens, 4096);
  assertNoPlaintextSecrets(pkg);
});

test('5. Exhaustive workspace blob collector includes seasonal winter outerwear blobs', () => {
  const char = {
    id: 'char_hermione',
    name: 'Hermione',
    expressions: { neutral: { blobId: 'blob_base_neutral' } },
    seasonalOutfitConfig: {
      winterOuterwear: {
        jacket: { blobId: 'blob_char_jacket', fileName: 'jacket.png', mimeType: 'image/png', uploadedAt: 1 },
        scarf: { blobId: 'blob_char_scarf', fileName: 'scarf.png', mimeType: 'image/png', uploadedAt: 1 },
      },
    },
    ageAppearances: {
      year5: {
        expressions: { happy: { blobId: 'blob_y5_happy' } },
        seasonalOutfitConfig: {
          winterOuterwear: {
            jacket: { blobId: 'blob_y5_jacket', fileName: 'j.png', mimeType: 'image/png', uploadedAt: 1 },
          },
        },
        variants: {
          v1: {
            expressions: {},
            seasonalOutfitConfig: {
              winterOuterwear: {
                scarf: { blobId: 'blob_v1_scarf', fileName: 's.png', mimeType: 'image/png', uploadedAt: 1 },
              },
            },
          },
        },
      },
    },
  } as unknown as CharacterAsset;

  const ids = collectAllWorkspaceBlobIds({
    backgrounds: [{ id: 'bg_1', blobId: 'blob_bg_1' } as any],
    characters: [char],
    interactions: [],
    customFonts: [{ id: 'font_1', blobId: 'blob_font_1' } as any],
    books: [{ id: 'b1', diarySettings: { backgroundBlobId: 'blob_diary_bg' } } as any],
  });

  for (const expected of [
    'blob_base_neutral',
    'blob_char_jacket',
    'blob_char_scarf',
    'blob_y5_happy',
    'blob_y5_jacket',
    'blob_v1_scarf',
    'blob_bg_1',
    'blob_font_1',
    'blob_diary_bg',
  ]) {
    assert.ok(ids.includes(expected), `Expected blobId ${expected} to be collected`);
  }
});

test('6. Private Storage uploads deduplicate by SHA-256, verify download integrity, and block path traversal', async () => {
  const backend = new MockRlsSupabaseBackend();
  const userA = '11111111-aaaa-4bbb-8ccc-111111111111';
  const clientA = backend.createClientForUser(userA);

  const imgBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
  const blob1 = new Blob([imgBytes], { type: 'image/png' });
  const blob2SameContent = new Blob([imgBytes], { type: 'image/png' });

  const up1 = await cloudStorageService.uploadAssetBlob({
    userId: userA,
    blobId: 'bg_great_hall',
    blob: blob1,
    deviceId: 'firefox-desktop',
    client: clientA,
  });
  assert.equal(up1.deduplicated, false);
  assert.equal(backend.uploadCallCount, 1);
  assert.ok(up1.record.storage_path.startsWith(`${userA}/blobs/`));

  // Second logical blob with identical bytes skips binary upload!
  const up2 = await cloudStorageService.uploadAssetBlob({
    userId: userA,
    blobId: 'bg_great_hall_copy',
    blob: blob2SameContent,
    deviceId: 'firefox-desktop',
    client: clientA,
  });
  assert.equal(up2.deduplicated, true);
  assert.equal(backend.uploadCallCount, 1);
  assert.equal(up2.record.storage_path, up1.record.storage_path);

  // Download succeeds and verifies SHA-256
  const downloaded = await cloudStorageService.downloadAssetBlob({
    userId: userA,
    record: up1.record,
    client: clientA,
  });
  const dlBytes = new Uint8Array(await downloaded.arrayBuffer());
  assert.deepEqual(Array.from(dlBytes), Array.from(imgBytes));

  // Tampered hash fails integrity check
  await assert.rejects(
    () =>
      cloudStorageService.downloadAssetBlob({
        userId: userA,
        record: { ...up1.record, sha256: '0'.repeat(64) },
        client: clientA,
      }),
    /SHA-256 mismatch/i
  );

  // Path traversal & cross-user access blocked
  assert.throws(
    () => assertUserScopedStoragePath(userA, `../other-user/blobs/${'a'.repeat(64)}`),
    /Security block/i
  );
  assert.throws(
    () =>
      assertUserScopedStoragePath(
        userA,
        `22222222-bbbb-4ccc-8ddd-222222222222/blobs/${'a'.repeat(64)}`
      ),
    /Security block/i
  );
  assert.ok(buildUserBlobStoragePath(userA, up1.record.sha256).startsWith(`${userA}/blobs/`));

  // Deleting first blobId keeps shared storage object because second blobId still references it
  await cloudStorageService.softDeleteAssetBlob({
    userId: userA,
    blobId: 'bg_great_hall',
    pruneUnreferencedStorageObject: true,
    client: clientA,
  });
  assert.equal(backend.storageObjects.size, 1);

  // Deleting second blobId prunes unreferenced storage object cleanly
  await cloudStorageService.softDeleteAssetBlob({
    userId: userA,
    blobId: 'bg_great_hall_copy',
    pruneUnreferencedStorageObject: true,
    client: clientA,
  });
  assert.equal(backend.storageObjects.size, 0);
});

test('7. CloudSyncRepository handles canonical hashing, version conflicts, tombstones, deltas, and multi-user RLS isolation', async () => {
  const backend = new MockRlsSupabaseBackend();
  const userA = '11111111-aaaa-4bbb-8ccc-111111111111';
  const userB = '22222222-bbbb-4ccc-8ddd-222222222222';
  const clientA = backend.createClientForUser(userA);
  const clientB = backend.createClientForUser(userB);

  // Canonical hash order-independence
  const h1 = await computeCanonicalContentHash({ b: 2, a: { y: 1, x: 0 } });
  const h2 = await computeCanonicalContentHash({ a: { x: 0, y: 1 }, b: 2 });
  assert.equal(h1, h2);

  // Create book with secret API keys -> stripped before cloud storage
  const bookPayload = {
    id: 'book_hp_1',
    title: 'Year Five',
    updatedAt: 5000,
    aiConfiguration: {
      provider: 'deepseek',
      model: 'deepseek-chat',
      deepseekApiKey: 'sk-never-in-postgres',
      fishAudioApiKey: 'fish-never-in-postgres',
    },
  };

  const created = await cloudSyncRepository.upsertCloudEntity({
    userId: userA,
    entityType: 'books',
    id: 'book_hp_1',
    payload: bookPayload,
    deviceId: 'firefox-desktop',
    client: clientA,
  });
  assert.equal(created.status, 'created');
  assert.equal(created.row.version, 1);
  assert.equal(created.row.payload.aiConfiguration.deepseekApiKey, undefined);
  assert.equal(created.row.payload.aiConfiguration.fishAudioApiKey, undefined);

  const cursorAfterCreate = created.row.updated_at;

  // Idempotent retry returns 'unchanged' without bumping version
  const retry = await cloudSyncRepository.upsertCloudEntity({
    userId: userA,
    entityType: 'books',
    id: 'book_hp_1',
    payload: bookPayload,
    expectedVersion: 1,
    client: clientA,
  });
  assert.equal(retry.status, 'unchanged');
  assert.equal(retry.row.version, 1);

  // Device 1 updates to version 2
  const updated = await cloudSyncRepository.upsertCloudEntity({
    userId: userA,
    entityType: 'books',
    id: 'book_hp_1',
    payload: { ...bookPayload, title: 'Year Five — Revised on Firefox', updatedAt: 6000 },
    expectedVersion: 1,
    deviceId: 'firefox-desktop',
    client: clientA,
  });
  assert.equal(updated.status, 'updated');
  assert.equal(updated.row.version, 2);

  // Device 2 tries to push stale edit expecting version 1 -> CONFLICT (non-destructive!)
  const conflict = await cloudSyncRepository.upsertCloudEntity({
    userId: userA,
    entityType: 'books',
    id: 'book_hp_1',
    payload: { ...bookPayload, title: 'Year Five — Edited Offline on Chrome', updatedAt: 6500 },
    expectedVersion: 1,
    deviceId: 'chrome-laptop',
    client: clientA,
  });
  assert.equal(conflict.status, 'conflict');
  assert.equal(conflict.row.version, 2);
  assert.equal(conflict.row.payload.title, 'Year Five — Revised on Firefox');

  // Incremental delta pull returns only changes after cursorAfterCreate
  const deltas = await cloudSyncRepository.fetchCloudChangesSince({
    userId: userA,
    entityType: 'books',
    cursorIso: cursorAfterCreate,
    client: clientA,
  });
  assert.equal(deltas.length, 1);
  assert.equal(deltas[0].version, 2);

  // Refuses to sync device-local setting key
  await assert.rejects(
    () =>
      cloudSyncRepository.upsertCloudEntity({
        userId: userA,
        entityType: 'user_settings',
        id: 'active_book_id',
        payload: 'book_hp_1',
        client: clientA,
      }),
    /device-local/i
  );

  // Multi-user RLS isolation: User B sees zero of User A's books and cannot write as User A
  const summaryB = await cloudSyncRepository.getCloudWorkspaceSummary({
    userId: userB,
    client: clientB,
  });
  assert.equal(summaryB.hasAnyData, false);
  assert.equal(summaryB.counts.books, 0);

  const crossRead = await cloudSyncRepository.fetchCloudEntityById({
    userId: userA,
    entityType: 'books',
    id: 'book_hp_1',
    client: clientB,
  });
  assert.equal(crossRead, null);

  await assert.rejects(
    () =>
      cloudSyncRepository.upsertCloudEntity({
        userId: userA,
        entityType: 'books',
        id: 'book_injected',
        payload: { id: 'book_injected', title: 'Hijack' },
        client: clientB,
      }),
    /row-level security/i
  );

  // Tombstone deletion propagates cleanly in delta query
  const cursorBeforeDelete = updated.row.updated_at;
  const del = await cloudSyncRepository.softDeleteCloudEntity({
    userId: userA,
    entityType: 'books',
    id: 'book_hp_1',
    expectedVersion: 2,
    deviceId: 'firefox-desktop',
    client: clientA,
  });
  assert.equal(del.status, 'deleted');
  assert.ok(del.row?.deleted_at);

  const deleteDeltas = await cloudSyncRepository.fetchCloudChangesSince({
    userId: userA,
    entityType: 'books',
    cursorIso: cursorBeforeDelete,
    includeDeleted: true,
    client: clientA,
  });
  assert.equal(deleteDeltas.length, 1);
  assert.ok(deleteDeltas[0].deleted_at);
});

test('8. checkCloudSchemaHealth distinguishes permission_denied (42501), missing_tables, not_authenticated, and ready cleanly', async () => {
  const makeProbeClient = (opts: {
    session?: { access_token: string } | null;
    sessionError?: { code?: string; message: string } | null;
    queryError?: { code?: string; message: string } | null;
  }) =>
    ({
      auth: {
        getSession: async () => ({
          data: { session: opts.session ?? null },
          error: opts.sessionError ?? null,
        }),
      },
      from: () => ({
        select: () => ({
          limit: async () => ({
            data: opts.queryError ? null : [],
            error: opts.queryError ?? null,
          }),
        }),
      }),
    }) as unknown as SupabaseClient;

  // 1. Missing session is reported clearly instead of blaming database tables
  const noSession = await cloudSyncRepository.checkCloudSchemaHealth(
    makeProbeClient({ session: null })
  );
  assert.equal(noSession.ready, false);
  assert.equal(noSession.reason, 'not_authenticated');
  assert.equal(noSession.errorCode, 'NO_SESSION');
  assert.equal(noSession.needsSqlMigration, false);
  assert.ok(typeof noSession.checkedAt === 'number');

  // 2. PostgreSQL 42501 permission denied is distinguished from missing tables
  const permDenied = await cloudSyncRepository.checkCloudSchemaHealth(
    makeProbeClient({
      session: { access_token: 'valid-jwt' },
      queryError: { code: '42501', message: 'permission denied for table books' },
    })
  );
  assert.equal(permDenied.ready, false);
  assert.equal(permDenied.reason, 'permission_denied');
  assert.equal(permDenied.errorCode, '42501');
  assert.equal(permDenied.needsSqlMigration, false);
  assert.match(permDenied.error || '', /permission denied for table books/i);

  // 3. Missing table (42P01 / PGRST205) flags needsSqlMigration = true
  const missingTbl = await cloudSyncRepository.checkCloudSchemaHealth(
    makeProbeClient({
      session: { access_token: 'valid-jwt' },
      queryError: { code: 'PGRST205', message: "Could not find the table 'public.books' in the schema cache" },
    })
  );
  assert.equal(missingTbl.ready, false);
  assert.equal(missingTbl.reason, 'missing_tables');
  assert.equal(missingTbl.needsSqlMigration, true);

  // 4. Healthy query returns ready = true
  const healthy = await cloudSyncRepository.checkCloudSchemaHealth(
    makeProbeClient({
      session: { access_token: 'valid-jwt' },
      queryError: null,
    })
  );
  assert.equal(healthy.ready, true);
  assert.equal(healthy.reason, 'ready');
  assert.equal(healthy.errorCode, null);
});

async function runAll() {
  let passed = 0;
  for (const t of tests) {
    try {
      await t.run();
      console.log(`PASS: ${t.name}`);
      passed++;
    } catch (err) {
      console.error(`FAIL: ${t.name}`);
      console.error(err);
      process.exitCode = 1;
    }
  }
  console.log(`\nPhase 3 Cloud Schema, RLS & Storage Tests: ${passed}/${tests.length} passed.`);
}

runAll();
