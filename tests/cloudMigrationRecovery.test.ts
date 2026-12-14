import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { BookRecord, ImportedStoryRecord } from '../src/types/vn';
import type { IAssetRepository } from '../src/services/storage/assetRepository';
import type { LocalStorageLike } from '../src/services/workspaceBackupService';
import { InMemorySyncStateStore } from '../src/services/syncStateStore';
import {
  cloudSyncRepository,
  computeCanonicalContentHash,
  decodePostgresSafeJsonb,
  encodePostgresSafeJsonb,
  isStoragePayloadEnvelope,
  LIGHTWEIGHT_ENTITY_COLUMNS,
} from '../src/services/cloudSyncRepository';
import { NOVELCRAFT_STORAGE_BUCKET } from '../src/services/cloudStorageService';
import {
  executeWorkspaceMigration,
  inspectMigrationPlan,
  MigrationProgressEvent,
} from '../src/services/cloudMigrationService';
import { CloudMigrationManager } from '../src/services/cloudMigrationManager';
import { CloudSyncEngine } from '../src/services/cloudSyncEngine';
import {
  assertNoPlaintextSecrets,
  isLikelyPlaintextCredentialValue,
} from '../src/services/syncSecretSanitizer';

interface TestCase {
  name: string;
  run: () => Promise<void> | void;
}

const tests: TestCase[] = [];
function test(name: string, run: () => Promise<void> | void) {
  tests.push({ name, run });
}

function createStorage(): LocalStorageLike {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    keys: () => Array.from(map.keys()),
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

function createMemoryRepo(): IAssetRepository {
  const books = new Map<string, BookRecord>();
  const stories = new Map<string, ImportedStoryRecord>();
  const blobs = new Map<string, Blob>();
  const settings = new Map<string, any>();

  return {
    getBackgrounds: async () => [],
    getBackground: async () => null,
    saveBackground: async () => {},
    deleteBackground: async () => {},
    getCharacters: async () => [],
    getCharacter: async () => null,
    saveCharacter: async () => {},
    saveCharacterExpression: async () => {},
    deleteCharacterExpression: async () => {},
    deleteCharacter: async () => {},
    getBlob: async (id) => blobs.get(id) ?? null,
    getBlobUrl: async () => null,
    saveBlob: async (id, b) => {
      blobs.set(id, b);
    },
    deleteBlob: async (id) => {
      blobs.delete(id);
    },
    getAllBlobIds: async () => Array.from(blobs.keys()),
    getScenes: async () => [],
    getScene: async () => null,
    saveScene: async () => {},
    deleteScene: async () => {},
    getImportedStories: async () => Array.from(stories.values()),
    getImportedStory: async (id) => stories.get(id) ?? null,
    saveImportedStory: async (s) => {
      stories.set(s.id, s);
    },
    deleteImportedStory: async (id) => {
      stories.delete(id);
    },
    getActiveStoryId: async () => null,
    setActiveStoryId: async () => {},
    repairPollutedStories: async () => ({ repairedCount: 0 }),
    getImportedSources: async () => [],
    getImportedSource: async () => null,
    saveImportedSource: async () => {},
    deleteImportedSource: async () => {},
    migrateToUnifiedBookSources: async () => ({ migratedCount: 0, backupKey: '' }),
    getBooks: async () => Array.from(books.values()),
    getBook: async (id) => books.get(id) ?? null,
    saveBook: async (b) => {
      books.set(b.id, b);
    },
    deleteBook: async (id) => {
      books.delete(id);
    },
    getActiveBookId: async () => null,
    setActiveBookId: async () => {},
    backupPreMigration: async () => ({ timestamp: Date.now(), storyCount: 0, backupKey: '' }),
    getPreMigrationBackup: async () => null,
    migrateExistingStoryToBook1: async () => null,
    getAiSettings: async () => settings.get('ai_config') ?? null,
    saveAiSettings: async (cfg) => {
      settings.set('ai_config', cfg);
    },
    getSetting: async (key) => (settings.has(key) ? settings.get(key) : null),
    saveSetting: async (key, val) => {
      settings.set(key, val);
    },
    getAllSettings: async () =>
      Array.from(settings.entries()).map(([key, value]) => ({ key, value })),
    deleteSetting: async (key) => {
      settings.delete(key);
    },
    getDiaryEntries: async () => [],
    saveDiaryEntry: async () => {},
    deleteDiaryEntry: async () => {},
    getCustomFonts: async () => [],
    saveCustomFont: async () => {},
    deleteCustomFont: async () => {},
    getInteractions: async () => [],
    getInteraction: async () => null,
    saveInteraction: async () => {},
    deleteInteraction: async () => {},
    exportPackage: async () => ({ version: 1, exportedAt: '', backgrounds: [], characters: [], scenes: [] }),
    importPackage: async () => ({ importedBgs: 0, importedChars: 0, importedScenes: 0 }),
    getStorageEstimate: async () => ({ usedBytes: 0, quotaBytes: 1000, percent: 0 }),
    clearAll: async () => {},
  };
}

class InstrumentedCloudBackend {
  tables = new Map<string, Map<string, Record<string, any>>>();
  storageObjects = new Map<string, { bytes: Uint8Array; mimeType: string }>();
  writeSelectColumns: Array<{ table: string; mode: string; columns: string | undefined }> = [];
  storyWriteAttempts = new Map<string, number>();
  injectWriteErrorQueue = new Map<string, Array<{ code?: string; status?: number; message: string }>>();
  rejectRawNulInJsonb = true;
  private tickMs = Date.parse('2026-12-10T09:00:00.000Z');

  nextIso(): string {
    this.tickMs += 1000;
    return new Date(this.tickMs).toISOString();
  }

  getTable(name: string): Map<string, Record<string, any>> {
    if (!this.tables.has(name)) this.tables.set(name, new Map());
    return this.tables.get(name)!;
  }

  projectColumns(row: Record<string, any>, cols?: string): Record<string, any> {
    if (!cols || cols.trim() === '*') return structuredClone(row);
    const out: Record<string, any> = {};
    for (const c of cols.split(',').map((s) => s.trim())) {
      if (c in row) out[c] = structuredClone(row[c]);
    }
    return out;
  }

  createClient(authUserId: string): SupabaseClient {
    const backend = this;
    const makeBuilder = (table: string) => {
      const filters: Array<(r: Record<string, any>) => boolean> = [];
      let selectCols: string | undefined;
      let orderBy: { col: string; ascending: boolean } | null = null;
      let limitVal: number | null = null;
      let mode: 'select' | 'upsert' | 'update' = 'select';
      let countHead = false;
      let writePayload: Record<string, any> | null = null;
      let singleMode: 'none' | 'single' | 'maybeSingle' = 'none';

      const exec = async (): Promise<any> => {
        const store = backend.getTable(table);
        const idCol = table === 'asset_blobs' ? 'blob_id' : 'id';

        if ((mode === 'upsert' || mode === 'update') && writePayload) {
          backend.writeSelectColumns.push({ table, mode, columns: selectCols });
          const targetId =
            writePayload[idCol] ??
            Array.from(store.values()).find((r) => r.user_id === authUserId && filters.every((f) => f(r)))?.[
              idCol
            ];
          const errKey = `${table}:${targetId}`;
          if (table === 'stories' && targetId) {
            backend.storyWriteAttempts.set(
              targetId,
              (backend.storyWriteAttempts.get(targetId) || 0) + 1
            );
          }

          if (backend.rejectRawNulInJsonb && writePayload.payload !== undefined) {
            const rawStr = JSON.stringify(writePayload.payload);
            if (rawStr.includes('\\u0000')) {
              return {
                data: null,
                error: {
                  code: '22P05',
                  message: 'unsupported Unicode escape sequence',
                  details: '\\u0000 cannot be converted to text.',
                },
              };
            }
          }

          const queuedErrors = backend.injectWriteErrorQueue.get(errKey);
          if (queuedErrors && queuedErrors.length > 0) {
            const nextErr = queuedErrors.shift()!;
            return { data: null, error: nextErr };
          }
        }

        if (mode === 'upsert' && writePayload) {
          if (writePayload.user_id !== authUserId) {
            return { data: null, error: { message: 'RLS violation', code: '42501' } };
          }
          const key = `${writePayload.user_id}::${writePayload[idCol]}`;
          const saved = { ...structuredClone(writePayload), updated_at: backend.nextIso() };
          store.set(key, saved);
          const projected = backend.projectColumns(saved, selectCols);
          return { data: singleMode === 'none' ? [projected] : projected, error: null };
        }

        if (mode === 'update' && writePayload) {
          const matched: Record<string, any>[] = [];
          for (const [key, row] of store.entries()) {
            if (row.user_id !== authUserId) continue;
            if (filters.every((f) => f(row))) {
              const updated = {
                ...row,
                ...structuredClone(writePayload),
                updated_at: backend.nextIso(),
              };
              store.set(key, updated);
              matched.push(backend.projectColumns(updated, selectCols));
            }
          }
          return { data: singleMode === 'none' ? matched : matched[0] ?? null, error: null };
        }

        let rows = Array.from(store.values()).filter(
          (r) => r.user_id === authUserId && filters.every((f) => f(r))
        );
        if (orderBy) {
          const { col, ascending } = orderBy;
          rows = rows.sort((a, b) =>
            ascending
              ? String(a[col] ?? '').localeCompare(String(b[col] ?? ''))
              : String(b[col] ?? '').localeCompare(String(a[col] ?? ''))
          );
        }
        if (limitVal !== null) rows = rows.slice(0, limitVal);
        if (countHead) return { data: null, count: rows.length, error: null };
        const projectedRows = rows.map((r) => backend.projectColumns(r, selectCols));
        if (singleMode === 'single') {
          return projectedRows.length === 1
            ? { data: projectedRows[0], error: null }
            : { data: null, error: { message: 'Not found' } };
        }
        if (singleMode === 'maybeSingle') return { data: projectedRows[0] ?? null, error: null };
        return { data: projectedRows, count: projectedRows.length, error: null };
      };

      const b: any = {
        select(c?: string, opts?: { count?: string; head?: boolean }) {
          selectCols = c;
          if (opts?.head) countHead = true;
          return b;
        },
        upsert(p: Record<string, any>) {
          mode = 'upsert';
          writePayload = p;
          return b;
        },
        update(p: Record<string, any>) {
          mode = 'update';
          writePayload = p;
          return b;
        },
        eq(col: string, val: any) {
          filters.push((r) => r[col] === val);
          return b;
        },
        is(col: string, val: null) {
          filters.push((r) => (r[col] ?? null) === val);
          return b;
        },
        gt(col: string, val: string) {
          filters.push((r) => String(r[col] ?? '') > val);
          return b;
        },
        order(col: string, opts?: { ascending?: boolean }) {
          orderBy = { col, ascending: opts?.ascending !== false };
          return b;
        },
        limit(n: number) {
          limitVal = n;
          return b;
        },
        single() {
          singleMode = 'single';
          return exec();
        },
        maybeSingle() {
          singleMode = 'maybeSingle';
          return exec();
        },
        then(res: any, rej: any) {
          return exec().then(res, rej);
        },
      };
      return b;
    };

    return {
      from: (t: string) => makeBuilder(t),
      storage: {
        from: (bucket: string) => ({
          upload: async (objectPath: string, blob: Blob, opts?: { contentType?: string }) => {
            if (bucket !== NOVELCRAFT_STORAGE_BUCKET) {
              return { data: null, error: { message: 'Unknown bucket' } };
            }
            if (objectPath.split('/')[0] !== authUserId) {
              return { data: null, error: { message: 'Storage RLS denied', statusCode: 403 } };
            }
            const key = `${bucket}/${objectPath}`;
            if (backend.storageObjects.has(key)) {
              return { data: null, error: { message: 'already exists', statusCode: 409 } };
            }
            const bytes = new Uint8Array(await blob.arrayBuffer());
            backend.storageObjects.set(key, {
              bytes,
              mimeType: opts?.contentType || blob.type || 'application/octet-stream',
            });
            return { data: { path: objectPath }, error: null };
          },
          download: async (objectPath: string) => {
            if (objectPath.split('/')[0] !== authUserId) {
              return { data: null, error: { message: 'Storage RLS denied', statusCode: 403 } };
            }
            const obj = backend.storageObjects.get(`${bucket}/${objectPath}`);
            if (!obj) return { data: null, error: { message: 'Not found', statusCode: 404 } };
            return { data: new Blob([obj.bytes.slice()], { type: obj.mimeType }), error: null };
          },
          list: async (folder: string, opts?: { limit?: number; offset?: number }) => {
            const prefix = `${bucket}/${folder.replace(/\/$/, '')}/`;
            const names: Array<{ name: string }> = [];
            for (const key of backend.storageObjects.keys()) {
              if (key.startsWith(prefix)) {
                const rest = key.slice(prefix.length);
                if (!rest.includes('/')) {
                  names.push({ name: rest });
                }
              }
            }
            names.sort((a, b) => a.name.localeCompare(b.name));
            const offset = opts?.offset ?? 0;
            const limit = opts?.limit ?? 1000;
            return { data: names.slice(offset, offset + limit), error: null };
          },
          remove: async () => ({ data: [], error: null }),
        }),
      },
    } as unknown as SupabaseClient;
  }
}

test('1. upsertCloudEntity returns lightweight columns only (never .select("*")), retries PostgreSQL 57014 statement timeout, and verifies hash', async () => {
  const userId = '11111111-aaaa-4bbb-8ccc-111111111111';
  const backend = new InstrumentedCloudBackend();
  const client = backend.createClient(userId);

  // Inject two consecutive PostgreSQL 57014 statement timeouts before succeeding on attempt 3
  backend.injectWriteErrorQueue.set('stories:story_timeout_1', [
    { code: '57014', message: 'canceling statement due to statement timeout' },
    { code: '57014', message: 'canceling statement due to statement timeout' },
  ]);

  const story = {
    id: 'story_timeout_1',
    bookId: 'book_1',
    title: 'Long Winter Chapter',
    parsedMessages: [{ id: 'm1', role: 'assistant', content: 'Snow blanketed the courtyard.' }],
    updatedAt: 5000,
  };

  const res = await cloudSyncRepository.upsertCloudEntity({
    userId,
    entityType: 'stories',
    id: story.id,
    payload: story,
    client,
    retryBaseDelayMs: 1,
  });

  assert.equal(res.status, 'created');
  assert.equal(backend.storyWriteAttempts.get('story_timeout_1'), 3);
  assert.equal(res.row.content_hash, await computeCanonicalContentHash(story));
  assert.ok(backend.writeSelectColumns.length >= 1);
  for (const call of backend.writeSelectColumns) {
    assert.equal(call.columns, LIGHTWEIGHT_ENTITY_COLUMNS, 'Write must not call .select("*")');
  }
});

test('2. Lossless PostgreSQL Unicode safety preserves \\u0000 and unpaired surrogates without altering story content', async () => {
  const userId = '11111111-aaaa-4bbb-8ccc-111111111111';
  const backend = new InstrumentedCloudBackend();
  const client = backend.createClient(userId);

  const trickyText = 'Chapter 1\u0000with NUL and lone surrogate \uD800 and marker __NC_U0000__ end.';
  const story = {
    id: 'story_unicode_1',
    bookId: 'book_1',
    title: 'Imported DOCX Transcript',
    originalTranscriptJson: trickyText,
    updatedAt: 5000,
  };

  const encoded = encodePostgresSafeJsonb(story);
  assert.equal(encoded.usedUnicodeEncoding, true);
  assert.deepEqual(decodePostgresSafeJsonb(encoded.encodedPayload), story);

  // Upload against backend that strictly rejects raw \u0000 with SQLSTATE 22P05
  const up = await cloudSyncRepository.upsertCloudEntity({
    userId,
    entityType: 'stories',
    id: story.id,
    payload: story,
    client,
    retryBaseDelayMs: 1,
  });
  assert.equal(up.status, 'created');
  assert.equal(up.row.content_hash, await computeCanonicalContentHash(story));

  // Round-trip fetch restores the EXACT original characters bit-for-bit
  const fetched = await cloudSyncRepository.fetchCloudEntityById<typeof story>({
    userId,
    entityType: 'stories',
    id: story.id,
    client,
  });
  assert.ok(fetched);
  assert.equal(fetched.payload.originalTranscriptJson, trickyText);
});

test('3. Large story payloads offload cleanly to private Storage with SHA-256 verification and transparent read-back', async () => {
  const userId = '11111111-aaaa-4bbb-8ccc-111111111111';
  const backend = new InstrumentedCloudBackend();
  const client = backend.createClient(userId);

  const largeStory = {
    id: 'story_large_1',
    bookId: 'book_1',
    title: 'Epic 500-Turn Chronicle',
    originalTranscriptJson: 'A'.repeat(20_000),
    updatedAt: 9000,
  };

  const up = await cloudSyncRepository.upsertCloudEntity({
    userId,
    entityType: 'stories',
    id: largeStory.id,
    payload: largeStory,
    client,
    inlinePayloadSoftLimitBytes: 4096, // Lower threshold in test
    retryBaseDelayMs: 1,
  });

  assert.equal(up.status, 'created');
  assert.equal(up.offloadedToStorage, true);
  assert.equal(up.row.content_hash, await computeCanonicalContentHash(largeStory));

  // Verify DB row stores compact pointer envelope while full JSON lives in private Storage
  const rawDbRow = backend.getTable('stories').get(`${userId}::story_large_1`);
  assert.ok(rawDbRow);
  assert.equal(isStoragePayloadEnvelope(rawDbRow.payload), true);
  assert.ok(rawDbRow.payload.storagePath.startsWith(`${userId}/payloads/stories/`));

  // Transparent fetch hydrates full story and verifies SHA-256
  const fetched = await cloudSyncRepository.fetchCloudEntityById<typeof largeStory>({
    userId,
    entityType: 'stories',
    id: largeStory.id,
    client,
  });
  assert.deepEqual(fetched?.payload, largeStory);

  // Also test automatic Storage fallback when inline write hits HTTP 413 Payload Too Large
  backend.injectWriteErrorQueue.set('stories:story_413', [
    { status: 413, message: 'Payload Too Large' },
  ]);
  const fallbackStory = {
    id: 'story_413',
    bookId: 'book_1',
    title: 'Story Hitting 413',
    originalTranscriptJson: 'B'.repeat(2048),
    updatedAt: 9100,
  };
  const up413 = await cloudSyncRepository.upsertCloudEntity({
    userId,
    entityType: 'stories',
    id: fallbackStory.id,
    payload: fallbackStory,
    client,
    inlinePayloadSoftLimitBytes: 1024 * 1024,
    retryBaseDelayMs: 1,
  });
  assert.equal(up413.status, 'created');
  assert.equal(up413.offloadedToStorage, true);
  const fetched413 = await cloudSyncRepository.fetchCloudEntityById<typeof fallbackStory>({
    userId,
    entityType: 'stories',
    id: fallbackStory.id,
    client,
  });
  assert.deepEqual(fetched413?.payload, fallbackStory);
});

test('4. Secret sanitizer avoids false positives on ordinary story metadata while strictly blocking real credentials', () => {
  // Ordinary RPG character attribute / story memory metadata -> allowed
  assertNoPlaintextSecrets(
    {
      id: 'story_rpg',
      title: 'Chamber of Secrets',
      playerCharacterProfile: {
        name: 'Elena',
        attributes: {
          secretKey: 'Silver Brass Key of the Restricted Section',
          accessToken: 'Hogwarts Prefect Library Pass',
        },
      },
      storyMemory: {
        items: [{ secretKey: 'Old Brass Key' }],
      },
    },
    'story_rpg'
  );

  assert.equal(isLikelyPlaintextCredentialValue('Silver Brass Key of the Restricted Section'), false);
  assert.equal(isLikelyPlaintextCredentialValue('sk-proj-1234567890abcdefghij'), true);

  // Real credential token even inside story narrative subtree -> STILL BLOCKED
  assert.throws(
    () =>
      assertNoPlaintextSecrets(
        {
          id: 'story_leaked_token',
          playerCharacterProfile: {
            attributes: {
              accessToken: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc123def456ghi789',
            },
          },
        },
        'story_leaked_token'
      ),
    /Security block/i
  );

  // Provider API key fields anywhere -> STILL BLOCKED
  assert.throws(
    () =>
      assertNoPlaintextSecrets(
        {
          id: 'story_leaked_api_key',
          storyMemory: {
            deepseekApiKey: 'any-non-empty-value',
          },
        },
        'story_leaked_api_key'
      ),
    /Security block/i
  );
});

test('5. Targeted recovery retries ONLY the 4 failed stories (3 creates + 1 safe update), reuses existing checkpoint, verifies Storage objects, and unlocks two-way sync only after full verification', async () => {
  const userId = '11111111-aaaa-4bbb-8ccc-111111111111';
  const backend = new InstrumentedCloudBackend();
  const client = backend.createClient(userId);
  const repo = createMemoryRepo();
  const storage = createStorage();
  const syncStore = new InMemorySyncStateStore('preview_browser');

  // Seed 4 books, 14 stories, and 3 media blobs
  for (let b = 1; b <= 4; b++) {
    await repo.saveBook({
      id: `book_${b}`,
      title: `Book ${b}`,
      activeStoryId: `story_${b}`,
      characterIds: [],
      backgroundIds: [],
      sceneIds: [],
      createdAt: 1000 + b,
      updatedAt: 2000 + b,
    } as unknown as BookRecord);
  }
  for (let s = 1; s <= 14; s++) {
    await repo.saveImportedStory({
      id: `story_${s}`,
      bookId: `book_${((s - 1) % 4) + 1}`,
      title: `Story ${s}`,
      parsedMessages: [{ id: `m_${s}`, role: 'assistant', content: `Content for story ${s}` }],
      createdAt: 1000 + s,
      updatedAt: 3000 + s,
    } as unknown as ImportedStoryRecord);
  }
  await repo.saveBlob('blob_1', new Blob(['img-bytes-1'], { type: 'image/png' }));
  await repo.saveBlob('blob_2', new Blob(['img-bytes-2'], { type: 'image/png' }));
  await repo.saveBlob('blob_3', new Blob(['img-bytes-3'], { type: 'image/png' }));

  // Pre-seed story_11 in cloud with an older version AND matching local entity_meta
  // (simulating 1 existing story that will later fail to update on Attempt 1)
  const oldStory11 = {
    id: 'story_11',
    bookId: 'book_3',
    title: 'Story 11 (Earlier Revision)',
    parsedMessages: [{ id: 'm_11_old', role: 'assistant', content: 'Old text' }],
    createdAt: 1011,
    updatedAt: 2500,
  };
  const preSeed = await cloudSyncRepository.upsertCloudEntity({
    userId,
    entityType: 'stories',
    id: 'story_11',
    payload: oldStory11,
    client,
    retryBaseDelayMs: 1,
  });
  await syncStore.saveEntitySyncMeta({
    key: `entity_meta:${userId}:stories:story_11`,
    kind: 'entity_meta',
    userId,
    entityType: 'stories',
    entityId: 'story_11',
    remoteVersion: preSeed.row.version,
    contentHash: preSeed.row.content_hash,
    remoteUpdatedAt: preSeed.row.updated_at,
    deletedAt: null,
  });

  // Fail 4 stories permanently during Attempt 1 (1 update + 3 creates)
  for (const failingId of ['story_11', 'story_12', 'story_13', 'story_14']) {
    backend.injectWriteErrorQueue.set(`stories:${failingId}`, [
      { code: '57014', message: 'canceling statement due to statement timeout' },
      { code: '57014', message: 'canceling statement due to statement timeout' },
      { code: '57014', message: 'canceling statement due to statement timeout' },
    ]);
  }

  // Attempt 1: initial upload_local creates 1 checkpoint, uploads 10 stories + 4 books + 3 blobs, fails on 4 stories
  const attempt1 = await executeWorkspaceMigration({
    userId,
    mode: 'upload_local',
    repo,
    syncStore,
    storage,
    client,
    retryBaseDelayMs: 1,
  });

  assert.equal(attempt1.ok, false);
  assert.equal(attempt1.failures.length, 4);
  assert.equal(attempt1.reusedExistingSnapshot, false);
  assert.equal((await syncStore.listRecoverySnapshots()).length, 1);

  // Two-way sync MUST NOT start before migration verification passes!
  const engine = new CloudSyncEngine({
    repo,
    syncStore,
    storage,
    clientProvider: () => client,
    isOnlineProvider: () => true,
    debounceMs: 0,
  });
  await engine.setActiveUser(userId);
  const blockedSync = await engine.syncNow();
  assert.equal(blockedSync.skippedReason, 'not_migrated');

  // Persisted migration state retains ALL 4 untruncated errors across reload
  const persistedAfterAttempt1 = await syncStore.getMigrationState(userId);
  assert.equal(persistedAfterAttempt1?.status, 'partial_failure');
  assert.equal(persistedAfterAttempt1?.failures.length, 4);
  assert.match(persistedAfterAttempt1?.failures[0].error || '', /statement timeout/i);

  // Re-inspecting detects `incomplete_migration` (NOT blindly recommending merge_both)
  const plan = await inspectMigrationPlan({ userId, repo, syncStore, storage, client });
  assert.equal(plan.scenario, 'incomplete_migration');
  assert.equal(plan.recommendedMode, 'retry_pending');
  assert.equal(plan.pendingRecoverySummary?.missingInCloud.length, 3);
  assert.equal(plan.pendingRecoverySummary?.fastForwardUpdates.length, 1);
  assert.equal(plan.pendingRecoverySummary?.conflictingInCloud.length, 0);
  assert.equal(plan.pendingRecoverySummary?.verifiedMediaCount, 3);

  // Reset write counters so we can PROVE ONLY the 4 pending stories are uploaded during retry!
  backend.storyWriteAttempts.clear();
  const progressEvents: MigrationProgressEvent[] = [];

  // Attempt 2 via CloudMigrationManager: targeted retry + duplicate job guard
  const manager = new CloudMigrationManager();
  const p1 = manager.startMigration({
    userId,
    mode: 'retry_pending',
    reuseExistingSnapshot: true,
    repo,
    syncStore,
    storage,
    client,
    retryBaseDelayMs: 1,
  });
  const p2 = manager.startMigration({
    userId,
    mode: 'retry_pending',
    reuseExistingSnapshot: true,
    repo,
    syncStore,
    storage,
    client,
    retryBaseDelayMs: 1,
  });
  assert.equal(p1, p2, 'Concurrent duplicate migration call must return the active promise');

  const unsub = manager.subscribe((st) => {
    if (st.progress) progressEvents.push(st.progress);
  });
  const attempt2 = await p1;
  unsub();

  assert.equal(attempt2.ok, true);
  assert.equal(attempt2.failures.length, 0);
  assert.equal(attempt2.reusedExistingSnapshot, true);
  assert.equal(attempt2.snapshotId, attempt1.snapshotId);
  assert.equal((await syncStore.listRecoverySnapshots()).length, 1, 'Must NOT create redundant snapshot');

  // Verify ONLY the 4 failed stories were written to Supabase (zero redundant writes for stories 1..10!)
  assert.equal(backend.storyWriteAttempts.size, 4);
  for (const id of ['story_11', 'story_12', 'story_13', 'story_14']) {
    assert.equal(backend.storyWriteAttempts.get(id), 1, `Expected 1 write for ${id}`);
  }
  for (let s = 1; s <= 10; s++) {
    assert.equal(
      backend.storyWriteAttempts.has(`story_${s}`),
      false,
      `Already-matched story_${s} must not be re-uploaded`
    );
  }

  // Verify all 14 stories, 4 books, and 3 media storage objects passed hash & Storage verification
  assert.equal(attempt2.verification?.verified, true);
  assert.equal(attempt2.verification?.checkedBookIds.length, 4);
  assert.equal(attempt2.verification?.missingBookIds.length, 0);
  assert.equal(attempt2.verification?.mismatchedBookIds.length, 0);
  assert.equal(attempt2.verification?.checkedStoryIds.length, 14);
  assert.equal(attempt2.verification?.missingStoryIds.length, 0);
  assert.equal(attempt2.verification?.mismatchedStoryIds.length, 0);
  assert.equal(attempt2.verification?.storageObjectsVerified, true);
  assert.equal(attempt2.verification?.verifiedMediaCount, 3);
  assert.equal(attempt2.verification?.missingStorageObjectBlobIds.length, 0);

  // Confirm per-record progress was emitted for stories
  assert.ok(
    progressEvents.some((ev) => ev.phase === 'syncing_records' && ev.entityType === 'stories'),
    'Expected per-record progress events for stories'
  );

  // Confirm two-way sync NOW activates cleanly after migration verification succeeded!
  await engine.refreshStatus();
  const postVerifySync = await engine.syncNow();
  assert.equal(postVerifySync.ok, true);
  assert.equal(postVerifySync.skippedReason, undefined);
});

test('6. Targeted retry NEVER overwrites a conflicting cloud story with unknown divergent content', async () => {
  const userId = '11111111-aaaa-4bbb-8ccc-111111111111';
  const backend = new InstrumentedCloudBackend();
  const client = backend.createClient(userId);
  const repo = createMemoryRepo();
  const storage = createStorage();
  const syncStore = new InMemorySyncStateStore('browser_a');

  await repo.saveImportedStory({
    id: 'story_conflict',
    bookId: 'book_1',
    title: 'Local Unsynced Version',
    parsedMessages: [{ id: 'm_local', role: 'assistant', content: 'Local branch' }],
    createdAt: 1000,
    updatedAt: 5000,
  } as unknown as ImportedStoryRecord);

  // Cloud already has a different version created by another device (NO matching local entity_meta)
  await cloudSyncRepository.upsertCloudEntity({
    userId,
    entityType: 'stories',
    id: 'story_conflict',
    payload: {
      id: 'story_conflict',
      bookId: 'book_1',
      title: 'Cloud Independent Version',
      parsedMessages: [{ id: 'm_cloud', role: 'assistant', content: 'Cloud branch' }],
      createdAt: 1000,
      updatedAt: 5500,
    },
    client,
    retryBaseDelayMs: 1,
  });

  const res = await executeWorkspaceMigration({
    userId,
    mode: 'retry_pending',
    repo,
    syncStore,
    storage,
    client,
    retryBaseDelayMs: 1,
  });

  // Cloud row was NOT overwritten, local row was NOT overwritten, conflict preserved safely!
  assert.equal(res.ok, false, 'Migration must not claim verified while conflict is unresolved');
  assert.equal(res.conflictsCreated.length, 1);
  assert.equal(res.conflictsCreated[0].entityId, 'story_conflict');
  assert.equal((await repo.getImportedStory('story_conflict'))?.title, 'Local Unsynced Version');
  const cloudRow = backend.getTable('stories').get(`${userId}::story_conflict`);
  assert.equal(cloudRow?.payload.title, 'Cloud Independent Version');
  assert.equal(await syncStore.getAccountSyncMeta(userId), null, 'Two-way sync stays blocked until resolved');
});

async function main() {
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
  console.log(`\nCloud Migration Recovery & Hardening Tests: ${passed}/${tests.length} passed.`);
}

main();
