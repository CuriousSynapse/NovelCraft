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
import {
  executeWorkspaceMigration,
  inspectMigrationPlan,
} from '../src/services/cloudMigrationService';
import { NOVELCRAFT_STORAGE_BUCKET } from '../src/services/cloudStorageService';

interface TestCase {
  name: string;
  run: () => Promise<void> | void;
}

const tests: TestCase[] = [];
function test(name: string, run: () => Promise<void> | void) {
  tests.push({ name, run });
}

function createInMemoryLocalStorage(initial: Record<string, string> = {}): LocalStorageLike & {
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

function createInMemoryAssetRepo(): IAssetRepository & {
  books: Map<string, BookRecord>;
  stories: Map<string, ImportedStoryRecord>;
  sources: Map<string, ImportedSourceRecord>;
  backgrounds: Map<string, BackgroundAsset>;
  characters: Map<string, CharacterAsset>;
  scenes: Map<string, SceneConfig>;
  diaryEntries: Map<string, DiaryEntry>;
  customFonts: Map<string, CustomFontAsset>;
  interactions: Map<string, InteractionAsset>;
  settings: Map<string, any>;
  blobs: Map<string, Blob>;
} {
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
    books,
    stories,
    sources,
    backgrounds,
    characters,
    scenes,
    diaryEntries,
    customFonts,
    interactions,
    settings,
    blobs,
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
    getInteractions: async (bookId) =>
      Array.from(interactions.values()).filter((i) => !bookId || i.bookId === bookId),
    getInteraction: async (id) => interactions.get(id) ?? null,
    saveInteraction: async (i, blob) => {
      if (blob && i.blobId) blobs.set(i.blobId, blob);
      interactions.set(i.id, i);
    },
    deleteInteraction: async (id) => {
      interactions.delete(id);
    },
    exportPackage: async () => ({ version: 1, exportedAt: '', backgrounds: [], characters: [], scenes: [] }),
    importPackage: async () => ({ importedBgs: 0, importedChars: 0, importedScenes: 0 }),
    getStorageEstimate: async () => ({ usedBytes: 0, quotaBytes: 1000, percent: 0 }),
    clearAll: async () => {},
  };
}

class MockCloudBackend {
  tables = new Map<string, Map<string, Record<string, any>>>();
  storageObjects = new Map<string, { bytes: Uint8Array; mimeType: string }>();
  failBlobUploadOnceForHash: string | null = null;
  private tickMs = Date.parse('2026-12-10T01:00:00.000Z');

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
          const saved = { ...writePayload, updated_at: backend.nextIso() };
          store.set(key, saved);
          return { data: singleMode === 'none' ? [saved] : saved, error: null };
        }

        if (mode === 'update' && writePayload) {
          const matched: Record<string, any>[] = [];
          for (const [key, row] of store.entries()) {
            if (row.user_id !== authUserId) continue;
            if (filters.every((f) => f(row))) {
              const updated = { ...row, ...writePayload, updated_at: backend.nextIso() };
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
            ? { data: rows[0], error: null }
            : { data: null, error: { message: 'Not found' } };
        }
        if (singleMode === 'maybeSingle') return { data: rows[0] ?? null, error: null };
        return { data: rows, count: rows.length, error: null };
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
            const hashPart = objectPath.split('/').pop() || '';
            if (backend.failBlobUploadOnceForHash === hashPart) {
              backend.failBlobUploadOnceForHash = null;
              return { data: null, error: { message: 'Simulated transient network error' } };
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
          remove: async () => ({ data: [], error: null }),
        }),
      },
    } as unknown as SupabaseClient;
  }
}

async function seedRichWorkspace(repo: ReturnType<typeof createInMemoryAssetRepo>, storage: ReturnType<typeof createInMemoryLocalStorage>) {
  await repo.saveBlob('blob_bg_hall', new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/png' }));
  await repo.saveBlob('blob_char_neutral', new Blob([new Uint8Array([5, 6, 7, 8])], { type: 'image/png' }));
  await repo.saveBlob('blob_winter_jacket', new Blob([new Uint8Array([9, 10, 11, 12])], { type: 'image/png' }));
  await repo.saveBlob('blob_font_1', new Blob([new Uint8Array([13, 14, 15, 16])], { type: 'font/ttf' }));

  await repo.saveBook({
    id: 'book_hogwarts',
    title: 'Hogwarts Chronicles',
    activeStoryId: 'story_hogwarts',
    characterIds: ['char_hermione'],
    backgroundIds: ['bg_great_hall'],
    sceneIds: ['scene_1'],
    createdAt: 1000,
    updatedAt: 2000,
    aiConfiguration: {
      provider: 'deepseek',
      model: 'deepseek-chat',
      deepseekApiKey: 'sk-local-secret-book',
      fishAudioApiKey: 'fish-local-secret-book',
      maxOutputTokens: 4096,
    },
  } as unknown as BookRecord);

  await repo.saveImportedStory({
    id: 'story_hogwarts',
    bookId: 'book_hogwarts',
    title: 'Chapter 1',
    parsedMessages: [{ id: 'm1', speaker: 'Narrator', text: 'Snow fell softly outside.' }],
    createdAt: 1000,
    updatedAt: 2500,
  } as unknown as ImportedStoryRecord);

  await repo.saveBackground({
    id: 'bg_great_hall',
    bookId: 'book_hogwarts',
    name: 'Great Hall',
    blobId: 'blob_bg_hall',
    updatedAt: 2000,
  } as unknown as BackgroundAsset);

  await repo.saveCharacter({
    id: 'char_hermione',
    bookId: 'book_hogwarts',
    name: 'Hermione Granger',
    expressions: { neutral: { label: 'Neutral', blobId: 'blob_char_neutral' } },
    seasonalOutfitConfig: {
      winterOuterwear: {
        jacket: { blobId: 'blob_winter_jacket', fileName: 'coat.png', mimeType: 'image/png', uploadedAt: 2000 },
      },
    },
    updatedAt: 2000,
  } as unknown as CharacterAsset);

  await repo.saveScene({
    id: 'scene_1',
    bookId: 'book_hogwarts',
    name: 'Morning Arrival',
    backgroundId: 'bg_great_hall',
    characters: [],
  } as unknown as SceneConfig);

  await repo.saveDiaryEntry!({
    id: 'diary_1',
    bookId: 'book_hogwarts',
    title: 'First Day',
    content: 'The Great Hall looked magical.',
    createdAt: 2000,
    updatedAt: 2000,
  } as unknown as DiaryEntry);

  await repo.saveCustomFont!({
    id: 'font_1',
    name: 'Quill Serif',
    fontFamily: 'QuillSerif',
    blobId: 'blob_font_1',
    format: 'ttf',
    createdAt: 2000,
  } as unknown as CustomFontAsset);

  await repo.saveSetting('ai_config', {
    provider: 'deepseek',
    model: 'deepseek-chat',
    deepseekApiKey: 'sk-local-global-secret',
    fishAudioApiKey: 'fish-local-global-secret',
    maxOutputTokens: 4096,
  });
  await repo.saveSetting('active_book_id', 'book_hogwarts');

  storage.setItem('novelcraft_custom_scene_categories_v1', JSON.stringify(['Hogwarts – Secret Rooms']));
  storage.setItem('novelcraft_workspace_backup_meta_v1', JSON.stringify({ lastExportedAt: '2026-12-09' }));
}

test('1. First-Login Local -> Empty Cloud migration previews, snapshots, uploads, verifies, and preserves local data & secrets', async () => {
  const userId = '11111111-aaaa-4bbb-8ccc-111111111111';
  const backend = new MockCloudBackend();
  const client = backend.createClient(userId);
  const repo = createInMemoryAssetRepo();
  const storage = createInMemoryLocalStorage();
  const syncStore = new InMemorySyncStateStore('firefox_desktop');

  await seedRichWorkspace(repo, storage);

  const plan = await inspectMigrationPlan({ userId, repo, syncStore, storage, client });
  assert.equal(plan.scenario, 'local_to_cloud');
  assert.equal(plan.recommendedMode, 'upload_local');
  assert.equal(plan.local.books, 1);
  assert.equal(plan.local.stories, 1);
  assert.equal(plan.local.characters, 1);
  assert.equal(plan.local.backgrounds, 1);
  assert.equal(plan.local.blobs, 4);
  assert.equal(plan.cloud?.hasAnyData, false);

  const res = await executeWorkspaceMigration({
    userId,
    mode: 'upload_local',
    repo,
    syncStore,
    storage,
    client,
  });

  assert.equal(res.ok, true);
  assert.equal(res.failures.length, 0);
  assert.equal(res.uploadedBlobs, 4);
  assert.equal(res.verification?.verified, true);
  assert.deepEqual(res.verification?.checkedBookIds, ['book_hogwarts']);
  assert.deepEqual(res.verification?.missingBookIds, []);

  // Pre-migration recovery snapshot saved locally
  const snapshots = await syncStore.listRecoverySnapshots();
  assert.equal(snapshots.length, 1);
  assert.equal(snapshots[0].reason, 'pre_migration');
  assert.equal(snapshots[0].counts.books, 1);

  // Cloud stripped API keys and excluded device-local settings/prefs
  const cloudBook = backend.getTable('books').get(`${userId}::book_hogwarts`);
  assert.ok(cloudBook);
  assert.equal(cloudBook.payload.aiConfiguration.deepseekApiKey, undefined);
  assert.equal(cloudBook.payload.aiConfiguration.fishAudioApiKey, undefined);

  const cloudAiSetting = backend.getTable('user_settings').get(`${userId}::ai_config`);
  assert.ok(cloudAiSetting);
  assert.equal(cloudAiSetting.payload.deepseekApiKey, undefined);
  assert.equal(backend.getTable('user_settings').has(`${userId}::active_book_id`), false);
  assert.equal(
    backend.getTable('user_preferences').has(`${userId}::novelcraft_custom_scene_categories_v1`),
    true
  );
  assert.equal(
    backend.getTable('user_preferences').has(`${userId}::novelcraft_workspace_backup_meta_v1`),
    false
  );

  // Local IndexedDB & API keys remain 100% intact
  assert.equal((await repo.getBooks()).length, 1);
  assert.equal((await repo.getBook('book_hogwarts'))?.aiConfiguration?.deepseekApiKey, 'sk-local-secret-book');
  assert.equal((await repo.getSetting('ai_config')).deepseekApiKey, 'sk-local-global-secret');
});

test('2. Interrupted migration retries idempotently with SHA-256 deduplication and zero duplicates', async () => {
  const userId = '11111111-aaaa-4bbb-8ccc-111111111111';
  const backend = new MockCloudBackend();
  const client = backend.createClient(userId);
  const repo = createInMemoryAssetRepo();
  const storage = createInMemoryLocalStorage();
  const syncStore = new InMemorySyncStateStore('firefox_desktop');

  await seedRichWorkspace(repo, storage);

  // Compute exact hash of blob_winter_jacket so we can inject a single transient failure
  const jacketBytes = new Uint8Array(await (await repo.getBlob('blob_winter_jacket'))!.arrayBuffer());
  const digest = await crypto.subtle.digest('SHA-256', jacketBytes);
  const jacketHash = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  backend.failBlobUploadOnceForHash = jacketHash;

  // Attempt 1: partial failure on 1 blob
  const attempt1 = await executeWorkspaceMigration({
    userId,
    mode: 'upload_local',
    repo,
    syncStore,
    storage,
    client,
  });
  assert.equal(attempt1.ok, false);
  assert.equal(attempt1.failures.length, 1);
  assert.equal(attempt1.failures[0].id, 'blob_winter_jacket');
  assert.equal(await syncStore.getAccountSyncMeta(userId), null);

  // Attempt 2: idempotent retry completes cleanly with zero duplicate books/blobs
  const attempt2 = await executeWorkspaceMigration({
    userId,
    mode: 'upload_local',
    repo,
    syncStore,
    storage,
    client,
  });
  assert.equal(attempt2.ok, true);
  assert.equal(attempt2.failures.length, 0);
  assert.equal(attempt2.uploadedBlobs, 1);
  assert.equal(attempt2.deduplicatedBlobs, 3);
  assert.equal(attempt2.uploadedRecords, 0);
  assert.ok(attempt2.unchangedRecords >= 8);
  assert.equal(backend.getTable('books').size, 1);
  assert.equal(backend.getTable('asset_blobs').size, 4);
  assert.ok((await syncStore.getAccountSyncMeta(userId))?.migrationCompletedAt);
});

test('3. Cloud -> Empty Device Pull restores complete workspace & binary assets to second browser', async () => {
  const userId = '11111111-aaaa-4bbb-8ccc-111111111111';
  const backend = new MockCloudBackend();
  const client = backend.createClient(userId);

  // Browser 1 (Firefox) migrates local -> cloud
  const firefoxRepo = createInMemoryAssetRepo();
  const firefoxStorage = createInMemoryLocalStorage();
  const firefoxSyncStore = new InMemorySyncStateStore('firefox_desktop');
  await seedRichWorkspace(firefoxRepo, firefoxStorage);
  const uploadRes = await executeWorkspaceMigration({
    userId,
    mode: 'upload_local',
    repo: firefoxRepo,
    syncStore: firefoxSyncStore,
    storage: firefoxStorage,
    client,
  });
  assert.equal(uploadRes.ok, true);

  // Browser 2 (Chrome) starts empty and inspects migration plan
  const chromeRepo = createInMemoryAssetRepo();
  const chromeStorage = createInMemoryLocalStorage();
  const chromeSyncStore = new InMemorySyncStateStore('chrome_laptop');

  const chromePlan = await inspectMigrationPlan({
    userId,
    repo: chromeRepo,
    syncStore: chromeSyncStore,
    storage: chromeStorage,
    client,
  });
  assert.equal(chromePlan.scenario, 'cloud_to_local');
  assert.equal(chromePlan.recommendedMode, 'pull_cloud');
  assert.equal(chromePlan.cloud?.counts.books, 1);

  const pullRes = await executeWorkspaceMigration({
    userId,
    mode: 'pull_cloud',
    repo: chromeRepo,
    syncStore: chromeSyncStore,
    storage: chromeStorage,
    client,
  });
  assert.equal(pullRes.ok, true);
  assert.equal(pullRes.downloadedBlobs, 4);
  assert.equal((await chromeRepo.getBooks()).length, 1);
  assert.equal((await chromeRepo.getBook('book_hogwarts'))?.title, 'Hogwarts Chronicles');
  assert.equal((await chromeRepo.getImportedStories()).length, 1);
  assert.equal((await chromeRepo.getCharacters()).length, 1);
  assert.equal((await chromeRepo.getBackgrounds()).length, 1);
  assert.equal((await chromeRepo.getDiaryEntries!()).length, 1);
  assert.equal((await chromeRepo.getCustomFonts!()).length, 1);
  assert.ok(await chromeRepo.getBlob('blob_winter_jacket'));
  assert.equal(
    chromeStorage.getItem('novelcraft_custom_scene_categories_v1'),
    JSON.stringify(['Hogwarts – Secret Rooms'])
  );
});

test('4. Both Local & Cloud Have Data: Safe Merge preserves unique items from both sides and flags colliding edits without overwriting', async () => {
  const userId = '11111111-aaaa-4bbb-8ccc-111111111111';
  const backend = new MockCloudBackend();
  const client = backend.createClient(userId);

  // Seed Cloud with book_shared (Cloud Version) + book_cloud_only
  const cloudSeedRepo = createInMemoryAssetRepo();
  await cloudSeedRepo.saveBook({
    id: 'book_shared',
    title: 'Shared Book — Cloud Version',
    activeStoryId: 'story_shared',
    characterIds: [],
    backgroundIds: [],
    sceneIds: [],
    createdAt: 1000,
    updatedAt: 3000,
  } as unknown as BookRecord);
  await cloudSeedRepo.saveBook({
    id: 'book_cloud_only',
    title: 'Cloud Only Book',
    activeStoryId: 'story_cloud_only',
    characterIds: [],
    backgroundIds: [],
    sceneIds: [],
    createdAt: 1000,
    updatedAt: 3000,
  } as unknown as BookRecord);
  await executeWorkspaceMigration({
    userId,
    mode: 'upload_local',
    repo: cloudSeedRepo,
    syncStore: new InMemorySyncStateStore('device_cloud_seed'),
    storage: createInMemoryLocalStorage(),
    client,
  });

  // Seed Local Device with book_shared (Local Version) + book_local_only + local API key
  const localRepo = createInMemoryAssetRepo();
  await localRepo.saveBook({
    id: 'book_shared',
    title: 'Shared Book — Local Version',
    activeStoryId: 'story_shared',
    characterIds: [],
    backgroundIds: [],
    sceneIds: [],
    createdAt: 1000,
    updatedAt: 3500,
  } as unknown as BookRecord);
  await localRepo.saveBook({
    id: 'book_local_only',
    title: 'Local Only Book',
    activeStoryId: 'story_local_only',
    characterIds: [],
    backgroundIds: [],
    sceneIds: [],
    createdAt: 1000,
    updatedAt: 3500,
  } as unknown as BookRecord);
  const localSyncStore = new InMemorySyncStateStore('device_local');

  const plan = await inspectMigrationPlan({
    userId,
    repo: localRepo,
    syncStore: localSyncStore,
    storage: createInMemoryLocalStorage(),
    client,
  });
  assert.equal(plan.scenario, 'both_have_data');
  assert.equal(plan.recommendedMode, 'merge_both');

  const mergeRes = await executeWorkspaceMigration({
    userId,
    mode: 'merge_both',
    repo: localRepo,
    syncStore: localSyncStore,
    storage: createInMemoryLocalStorage(),
    client,
  });
  assert.equal(mergeRes.ok, true);
  assert.equal(mergeRes.conflictsCreated.length, 1);
  assert.equal(mergeRes.conflictsCreated[0].entityId, 'book_shared');
  assert.equal(mergeRes.conflictsCreated[0].localPayload.title, 'Shared Book — Local Version');
  assert.equal(mergeRes.conflictsCreated[0].remotePayload.title, 'Shared Book — Cloud Version');

  // Unique records preserved on BOTH sides
  assert.ok(await localRepo.getBook('book_cloud_only'));
  assert.ok(backend.getTable('books').get(`${userId}::book_local_only`));
  // Neither side overwrote book_shared
  assert.equal((await localRepo.getBook('book_shared'))?.title, 'Shared Book — Local Version');
  assert.equal(
    backend.getTable('books').get(`${userId}::book_shared`)?.payload.title,
    'Shared Book — Cloud Version'
  );
});

test('5. Refuses pulling an empty cloud workspace over a local device', async () => {
  const userId = '11111111-aaaa-4bbb-8ccc-111111111111';
  const backend = new MockCloudBackend();
  const client = backend.createClient(userId);
  const repo = createInMemoryAssetRepo();
  await repo.saveBook({
    id: 'book_precious',
    title: 'Do Not Overwrite',
    activeStoryId: 's1',
    characterIds: [],
    backgroundIds: [],
    sceneIds: [],
    createdAt: 1,
    updatedAt: 2,
  } as unknown as BookRecord);

  await assert.rejects(
    () =>
      executeWorkspaceMigration({
        userId,
        mode: 'pull_cloud',
        repo,
        syncStore: new InMemorySyncStateStore('dev_guard'),
        storage: createInMemoryLocalStorage(),
        client,
      }),
    /Safety block: Cloud workspace is empty/i
  );
  assert.equal((await repo.getBook('book_precious'))?.title, 'Do Not Overwrite');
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
  console.log(`\nPhase 4 First-Login Migration Tests: ${passed}/${tests.length} passed.`);
}

runAll();
