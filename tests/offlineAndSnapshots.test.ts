import assert from 'node:assert/strict';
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
  SceneConfig,
} from '../src/types/vn';
import type { IAssetRepository } from '../src/services/storage/assetRepository';
import type { LocalStorageLike } from '../src/services/workspaceBackupService';
import { InMemorySyncStateStore } from '../src/services/syncStateStore';
import { wrapRepositoryWithSyncTracking } from '../src/services/syncChangeTracker';
import { executeWorkspaceMigration } from '../src/services/cloudMigrationService';
import {
  CloudSyncEngine,
  CloudSyncStatusSnapshot,
  getSyncStatusDisplay,
} from '../src/services/cloudSyncEngine';
import {
  createRecoverySnapshot,
  deleteRecoverySnapshot,
  listRecoverySnapshots,
  restoreRecoverySnapshot,
} from '../src/services/recoverySnapshotService';
import { NOVELCRAFT_STORAGE_BUCKET } from '../src/services/cloudStorageService';

interface TestCase {
  name: string;
  run: () => Promise<void> | void;
}

const tests: TestCase[] = [];
function test(name: string, run: () => Promise<void> | void) {
  tests.push({ name, run });
}

function createMemoryStorage(initial: Record<string, string> = {}): LocalStorageLike & {
  map: Map<string, string>;
} {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    map,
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
  const sources = new Map<string, ImportedSourceRecord>();
  const backgrounds = new Map<string, BackgroundAsset>();
  const characters = new Map<string, CharacterAsset>();
  const scenes = new Map<string, SceneConfig>();
  const diaryEntries = new Map<string, DiaryEntry>();
  const customFonts = new Map<string, CustomFontAsset>();
  const interactions = new Map<string, InteractionAsset>();
  const settings = new Map<string, any>();
  const blobs = new Map<string, Blob>();

  return {
    getBackgrounds: async () => Array.from(backgrounds.values()),
    getBackground: async (id) => backgrounds.get(id) ?? null,
    saveBackground: async (bg, blob) => {
      if (blob) blobs.set(bg.blobId, blob);
      backgrounds.set(bg.id, bg);
    },
    deleteBackground: async (id) => {
      backgrounds.delete(id);
    },
    getCharacters: async () => Array.from(characters.values()),
    getCharacter: async (id) => characters.get(id) ?? null,
    saveCharacter: async (c) => {
      characters.set(c.id, c);
    },
    saveCharacterExpression: async () => {},
    deleteCharacterExpression: async () => {},
    deleteCharacter: async (id) => {
      characters.delete(id);
    },
    getBlob: async (id) => blobs.get(id) ?? null,
    getBlobUrl: async () => null,
    saveBlob: async (id, b) => {
      blobs.set(id, b);
    },
    deleteBlob: async (id) => {
      blobs.delete(id);
    },
    getAllBlobIds: async () => Array.from(blobs.keys()),
    getScenes: async () => Array.from(scenes.values()),
    getScene: async (id) => scenes.get(id) ?? null,
    saveScene: async (s) => {
      scenes.set(s.id, s);
    },
    deleteScene: async (id) => {
      scenes.delete(id);
    },
    getImportedStories: async () => Array.from(stories.values()),
    getImportedStory: async (id) => stories.get(id) ?? null,
    saveImportedStory: async (s) => {
      stories.set(s.id, s);
    },
    deleteImportedStory: async (id) => {
      stories.delete(id);
    },
    getActiveStoryId: async () => settings.get('active_story_id') ?? null,
    setActiveStoryId: async (id) => {
      if (id === null) settings.delete('active_story_id');
      else settings.set('active_story_id', id);
    },
    repairPollutedStories: async () => ({ repairedCount: 0 }),
    getImportedSources: async () => Array.from(sources.values()),
    getImportedSource: async (id) => sources.get(id) ?? null,
    saveImportedSource: async (s) => {
      sources.set(s.id, s);
    },
    deleteImportedSource: async (id) => {
      sources.delete(id);
    },
    migrateToUnifiedBookSources: async () => ({ migratedCount: 0, backupKey: '' }),
    getBooks: async () => Array.from(books.values()),
    getBook: async (id) => books.get(id) ?? null,
    saveBook: async (b) => {
      books.set(b.id, b);
    },
    deleteBook: async (id) => {
      books.delete(id);
    },
    getActiveBookId: async () => settings.get('active_book_id') ?? null,
    setActiveBookId: async (id) => {
      if (id === null) settings.delete('active_book_id');
      else settings.set('active_book_id', id);
    },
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
    getDiaryEntries: async (bookId) =>
      Array.from(diaryEntries.values()).filter((d) => !bookId || d.bookId === bookId),
    saveDiaryEntry: async (d) => {
      diaryEntries.set(d.id, d);
    },
    deleteDiaryEntry: async (id) => {
      diaryEntries.delete(id);
    },
    getCustomFonts: async () => Array.from(customFonts.values()),
    saveCustomFont: async (f) => {
      customFonts.set(f.id, f);
    },
    deleteCustomFont: async (id) => {
      customFonts.delete(id);
    },
    getInteractions: async () => Array.from(interactions.values()),
    getInteraction: async (id) => interactions.get(id) ?? null,
    saveInteraction: async (i) => {
      interactions.set(i.id, i);
    },
    deleteInteraction: async (id) => {
      interactions.delete(id);
    },
    exportPackage: async () => ({
      version: 1,
      exportedAt: '',
      backgrounds: [],
      characters: [],
      scenes: [],
    }),
    importPackage: async () => ({ importedBgs: 0, importedChars: 0, importedScenes: 0 }),
    getStorageEstimate: async () => ({ usedBytes: 0, quotaBytes: 1000, percent: 0 }),
    clearAll: async () => {
      books.clear();
      stories.clear();
      sources.clear();
      backgrounds.clear();
      characters.clear();
      scenes.clear();
      diaryEntries.clear();
      customFonts.clear();
      interactions.clear();
      settings.clear();
      blobs.clear();
    },
  };
}

class MockCloudBackend {
  tables = new Map<string, Map<string, Record<string, any>>>();
  storageObjects = new Map<string, { bytes: Uint8Array; mimeType: string }>();
  private tickMs = Date.parse('2026-12-10T02:00:00.000Z');

  nextIso(): string {
    this.tickMs += 1000;
    return new Date(this.tickMs).toISOString();
  }

  getTable(name: string): Map<string, Record<string, any>> {
    if (!this.tables.has(name)) this.tables.set(name, new Map());
    return this.tables.get(name)!;
  }

  createClient(authUserId: string): SupabaseClient {
    const backend = this;
    const makeBuilder = (table: string) => {
      const filters: Array<(r: Record<string, any>) => boolean> = [];
      let orderBy: { col: string; ascending: boolean } | null = null;
      let limitVal: number | null = null;
      let mode: 'select' | 'upsert' | 'update' = 'select';
      let countHead = false;
      let writePayload: Record<string, any> | null = null;
      let singleMode: 'none' | 'single' | 'maybeSingle' = 'none';

      const exec = async (): Promise<any> => {
        const store = backend.getTable(table);
        const idCol = table === 'asset_blobs' ? 'blob_id' : 'id';

        if (mode === 'upsert' && writePayload) {
          if (writePayload.user_id !== authUserId) {
            return { data: null, error: { message: 'RLS violation', code: '42501' } };
          }
          const key = `${writePayload.user_id}::${writePayload[idCol]}`;
          const saved = { ...structuredClone(writePayload), updated_at: backend.nextIso() };
          store.set(key, saved);
          return { data: singleMode === 'none' ? [saved] : saved, error: null };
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
              matched.push(updated);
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
        if (singleMode === 'single') {
          return rows.length === 1
            ? { data: structuredClone(rows[0]), error: null }
            : { data: null, error: { message: 'Not found' } };
        }
        if (singleMode === 'maybeSingle') {
          return { data: rows[0] ? structuredClone(rows[0]) : null, error: null };
        }
        return { data: rows.map((r) => structuredClone(r)), count: rows.length, error: null };
      };

      const b: any = {
        select(_c?: string, opts?: { count?: string; head?: boolean }) {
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
          remove: async (paths: string[]) => {
            for (const p of paths) {
              backend.storageObjects.delete(`${bucket}/${p}`);
            }
            return { data: [], error: null };
          },
        }),
      },
    } as unknown as SupabaseClient;
  }
}

function makeBook(id: string, title: string, extra?: Partial<BookRecord>): BookRecord {
  return {
    id,
    title,
    description: `Description for ${title}`,
    genre: 'Fantasy',
    universe: 'Original',
    status: 'in_progress',
    activeStoryId: `story_${id}`,
    characterIds: [],
    backgroundIds: [],
    sceneIds: [],
    createdAt: 1700000000000,
    updatedAt: 1700000001000,
    lastPlayedAt: 1700000001000,
    hasStoryBible: true,
    ...extra,
  };
}

function makeStory(id: string, _bookId: string, title: string, text: string): ImportedStoryRecord {
  return {
    id,
    title,
    transcriptFileName: 'transcript.json',
    originalTranscriptJson: '[]',
    originalStoryBibleText: '',
    editedStoryBibleText: '',
    editableSummary: '',
    detectedCharacters: [],
    detectedLocations: [],
    createdAt: 1700000000000,
    updatedAt: 1700000001000,
    parsedMessages: [
      {
        id: `msg_${id}_1`,
        role: 'assistant',
        speaker: 'Narrator',
        content: text,
        timestamp: 1700000001000,
      },
    ],
    continuationPoint: {
      narration: text,
      lastSpeaker: 'Narrator',
      lastDialogue: text,
      backgroundId: '',
      characters: [],
    },
    hasStoryBible: true,
    extractedContinuityRules: [],
    importedSourceIds: [],
  } as unknown as ImportedStoryRecord;
}

test('1. Sync Status Display covers all 6 requested user-facing status states accurately', () => {
  const base: CloudSyncStatusSnapshot = {
    status: 'synced',
    userId: 'user-1',
    isOnline: true,
    pendingCount: 0,
    conflictCount: 0,
    lastSyncAt: '2026-06-01T12:00:00.000Z',
    lastError: null,
    activeMessage: null,
  };

  assert.equal(getSyncStatusDisplay({ ...base, status: 'synced' }).label, 'Synced');
  assert.equal(getSyncStatusDisplay({ ...base, status: 'syncing' }).label, 'Syncing...');
  assert.equal(
    getSyncStatusDisplay({ ...base, status: 'offline', isOnline: false, pendingCount: 2 }).label,
    'Offline — changes saved locally'
  );
  assert.equal(
    getSyncStatusDisplay({ ...base, status: 'pending', pendingCount: 3 }).label,
    'Pending changes'
  );
  assert.equal(
    getSyncStatusDisplay({ ...base, status: 'conflict', conflictCount: 1 }).label,
    'Conflict requires attention'
  );
  assert.equal(
    getSyncStatusDisplay({ ...base, status: 'error', lastError: 'Network timeout' }).label,
    'Sync failed'
  );
});

test('2. Offline edits survive simulated page reload and auto-sync when connectivity returns', async () => {
  const userId = 'user-offline-reload';
  const backend = new MockCloudBackend();
  const client = backend.createClient(userId);
  const rawRepo = createMemoryRepo();
  const syncStore = new InMemorySyncStateStore('dev-browser-1');
  const storage = createMemoryStorage();

  await rawRepo.saveBook(makeBook('book_1', 'Original Title'));
  await rawRepo.saveImportedStory(makeStory('story_book_1', 'book_1', 'Original Title', 'Turn 1'));

  await executeWorkspaceMigration({
    userId,
    mode: 'upload_local',
    repo: rawRepo,
    syncStore,
    storage,
    client,
  });

  // Session 1: User goes offline and edits the book & story locally
  let online = false;
  let engine1!: CloudSyncEngine;
  const trackedRepo1 = wrapRepositoryWithSyncTracking(rawRepo, (ev) =>
    engine1.recordLocalMutation(ev)
  );
  engine1 = new CloudSyncEngine({
    repo: trackedRepo1,
    syncStore,
    storage,
    clientProvider: () => client,
    isOnlineProvider: () => online,
    debounceMs: 0,
  });
  await engine1.setActiveUser(userId);
  assert.equal(engine1.getStatus().status, 'offline');
  assert.equal(getSyncStatusDisplay(engine1.getStatus()).label, 'Offline — changes saved locally');

  await trackedRepo1.saveBook(makeBook('book_1', 'Edited Offline Before Reload'));
  await trackedRepo1.saveImportedStory(
    makeStory('story_book_1', 'book_1', 'Edited Offline Before Reload', 'Turn 1 + Offline Turn 2')
  );
  assert.equal(engine1.getStatus().pendingCount, 2);

  // Simulate full browser reload: fresh CloudSyncEngine instance attached to same persisted stores
  let engine2!: CloudSyncEngine;
  const trackedRepo2 = wrapRepositoryWithSyncTracking(rawRepo, (ev) =>
    engine2.recordLocalMutation(ev)
  );
  engine2 = new CloudSyncEngine({
    repo: trackedRepo2,
    syncStore,
    storage,
    clientProvider: () => client,
    isOnlineProvider: () => online,
    debounceMs: 0,
  });
  await engine2.setActiveUser(userId);
  assert.equal(engine2.getStatus().status, 'offline');
  assert.equal(engine2.getStatus().pendingCount, 2, 'Queued offline changes survive reload');

  // Reconnect network -> automatic flush pushes queued edits cleanly
  online = true;
  await engine2.handleConnectivityChange(true);
  assert.equal(engine2.getStatus().status, 'synced');
  assert.equal(engine2.getStatus().pendingCount, 0);

  const cloudBook = backend.tables.get('books')?.get(`${userId}::book_1`);
  assert.equal(cloudBook?.payload?.title, 'Edited Offline Before Reload');
  const cloudStory = backend.tables.get('stories')?.get(`${userId}::story_book_1`);
  assert.equal(cloudStory?.payload?.parsedMessages?.[0]?.content, 'Turn 1 + Offline Turn 2');
});

test('3. Recovery snapshots restore workspace cleanly, create pre-restore undo checkpoint, and preserve device API keys', async () => {
  const repo = createMemoryRepo();
  const syncStore = new InMemorySyncStateStore('dev-snap-1');
  const storage = createMemoryStorage({
    novelcraft_player_profile_default: JSON.stringify({ name: 'Elena' }),
  });

  // Initial good state (no API key yet)
  await repo.saveBook(makeBook('book_good', 'Good Chapter 1'));
  await repo.saveImportedStory(
    makeStory('story_book_good', 'book_good', 'Good Chapter 1', 'Opening scene')
  );
  await repo.saveBlob('blob_bg_1', new Blob(['image-bytes-v1'], { type: 'image/png' }));
  await repo.saveBackground({
    id: 'bg_1',
    name: 'Great Hall',
    tags: ['indoor'],
    blobId: 'blob_bg_1',
    scaleMode: 'cover',
    focalPoint: { x: 0.5, y: 0.5 },
    zoom: 1,
    mimeType: 'image/png',
    fileSize: 14,
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
  });
  await repo.saveSetting('ai_config', {
    provider: 'deepseek',
    model: 'deepseek-chat',
  });

  // Take manual checkpoint before destructive edits
  const checkpoint = await createRecoverySnapshot({
    label: 'Safe Before Rewrite',
    reason: 'manual',
    repo,
    syncStore,
    storage,
  });
  assert.equal(checkpoint.counts.books, 1);
  assert.equal(checkpoint.counts.blobs, 1);

  // User later configures local API keys AND accidentally deletes/corrupts workspace data
  await repo.saveSetting('ai_config', {
    provider: 'deepseek',
    model: 'deepseek-chat',
    deepseekApiKey: 'sk-local-secret-must-survive',
    fishAudioApiKey: 'fish-local-secret-must-survive',
  });
  await repo.saveBook(
    makeBook('book_good', 'Corrupted Accident', {
      aiConfiguration: {
        provider: 'deepseek',
        model: 'deepseek-chat',
        deepseekApiKey: 'sk-book-local-key',
      },
    })
  );
  await repo.deleteBackground('bg_1');
  await repo.deleteBlob('blob_bg_1');

  // Restore the safe checkpoint
  const restoreRes = await restoreRecoverySnapshot({
    snapshotId: checkpoint.id,
    createPreRestoreBackup: true,
    preserveDeviceApiKeys: true,
    enqueueSyncDiff: false,
    repo,
    syncStore,
    storage,
  });
  assert.equal(restoreRes.ok, true);
  assert.ok(restoreRes.preRestoreSnapshotId, 'Automatic pre_restore undo checkpoint created');

  // Verify original book, background, and media blob were restored
  const restoredBook = await repo.getBook('book_good');
  assert.equal(restoredBook?.title, 'Good Chapter 1');
  assert.equal(restoredBook?.aiConfiguration?.deepseekApiKey, 'sk-book-local-key');

  const restoredBg = await repo.getBackground('bg_1');
  assert.equal(restoredBg?.name, 'Great Hall');
  const restoredBlob = await repo.getBlob('blob_bg_1');
  assert.equal(await restoredBlob?.text(), 'image-bytes-v1');

  // Verify global device-local API keys survived the restore untouched!
  const restoredAiConfig = await repo.getSetting('ai_config');
  assert.equal(restoredAiConfig?.deepseekApiKey, 'sk-local-secret-must-survive');
  assert.equal(restoredAiConfig?.fishAudioApiKey, 'fish-local-secret-must-survive');

  // Verify snapshots list contains pre_restore undo checkpoint first (monotonic newest-first)
  const snaps = await listRecoverySnapshots({ syncStore });
  assert.equal(snaps.length, 2);
  assert.equal(snaps[0].reason, 'pre_restore');

  // Step back using the pre_restore undo checkpoint
  await restoreRecoverySnapshot({
    snapshotId: restoreRes.preRestoreSnapshotId!,
    createPreRestoreBackup: false,
    preserveDeviceApiKeys: true,
    enqueueSyncDiff: false,
    repo,
    syncStore,
    storage,
  });
  assert.equal((await repo.getBook('book_good'))?.title, 'Corrupted Accident');

  await deleteRecoverySnapshot(checkpoint.id, { syncStore });
  const remaining = await listRecoverySnapshots({ syncStore });
  assert.equal(remaining.some((s) => s.id === checkpoint.id), false);
});

test('4. Signed-in snapshot restore queues clean diff for cloud sync without leaking API keys', async () => {
  const userId = 'user-snap-sync';
  const backend = new MockCloudBackend();
  const client = backend.createClient(userId);
  const repo = createMemoryRepo();
  const syncStore = new InMemorySyncStateStore('dev-snap-sync');
  const storage = createMemoryStorage();

  await repo.saveBook(makeBook('book_a', 'Version 1 Book'));
  await repo.saveImportedStory(makeStory('story_book_a', 'book_a', 'Version 1 Book', 'Draft 1'));
  await repo.saveSetting('ai_config', {
    provider: 'deepseek',
    model: 'deepseek-chat',
    deepseekApiKey: 'sk-never-upload',
  });

  // Initial migration to cloud
  await executeWorkspaceMigration({
    userId,
    mode: 'upload_local',
    repo,
    syncStore,
    storage,
    client,
  });

  // Save checkpoint of Version 1
  const snapV1 = await createRecoverySnapshot({
    label: 'Version 1',
    reason: 'manual',
    userId,
    repo,
    syncStore,
    storage,
  });

  // Advance workspace to Version 2 and sync to cloud
  const engine = new CloudSyncEngine({
    repo,
    syncStore,
    storage,
    clientProvider: () => client,
    isOnlineProvider: () => true,
    debounceMs: 0,
  });
  const trackedRepo = wrapRepositoryWithSyncTracking(repo, (ev) => engine.recordLocalMutation(ev));
  await engine.setActiveUser(userId);

  await trackedRepo.saveBook(makeBook('book_a', 'Version 2 Book'));
  await trackedRepo.saveBook(makeBook('book_extra', 'Temporary Extra Book'));
  await engine.syncNow();
  assert.equal(
    backend.tables.get('books')?.get(`${userId}::book_a`)?.payload?.title,
    'Version 2 Book'
  );
  assert.ok(backend.tables.get('books')?.get(`${userId}::book_extra`));

  // Restore Version 1 checkpoint with enqueueSyncDiff: true
  const restoreRes = await restoreRecoverySnapshot({
    snapshotId: snapV1.id,
    userId,
    createPreRestoreBackup: true,
    preserveDeviceApiKeys: true,
    enqueueSyncDiff: true,
    repo,
    syncStore,
    storage,
  });
  assert.ok(restoreRes.queuedSyncMutations >= 2, 'Restored book edit and removed extra book queued');

  await engine.refreshStatus();
  assert.equal(engine.getStatus().status, 'pending');

  // Sync restored workspace to cloud
  const syncRes = await engine.syncNow();
  assert.equal(syncRes.ok, true);
  assert.equal(engine.getStatus().status, 'synced');
  assert.equal(
    backend.tables.get('books')?.get(`${userId}::book_a`)?.payload?.title,
    'Version 1 Book'
  );
  assert.ok(
    backend.tables.get('books')?.get(`${userId}::book_extra`)?.deleted_at,
    'Extra book removed by snapshot restore is soft-deleted in cloud'
  );

  // Confirm plaintext API key stayed strictly local and never reached cloud
  const cloudAi = backend.tables.get('user_settings')?.get(`${userId}::ai_config`)?.payload;
  assert.equal(cloudAi?.deepseekApiKey, undefined);
  assert.equal((await repo.getSetting('ai_config'))?.deepseekApiKey, 'sk-never-upload');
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
  console.log(`\nOffline & Snapshots Tests: ${passed}/${tests.length} passed.`);
}

main();
