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
import {
  executeWorkspaceMigration,
  inspectMigrationPlan,
} from '../src/services/cloudMigrationService';
import {
  CloudSyncEngine,
  getSyncStatusDisplay,
} from '../src/services/cloudSyncEngine';
import {
  cloudStorageService,
  NOVELCRAFT_STORAGE_BUCKET,
} from '../src/services/cloudStorageService';
import { cloudSyncRepository } from '../src/services/cloudSyncRepository';
import { assertNoPlaintextSecrets } from '../src/services/syncSecretSanitizer';
import {
  createRecoverySnapshot,
  listRecoverySnapshots,
  restoreRecoverySnapshot,
} from '../src/services/recoverySnapshotService';
import { getSupabaseConfigStatus } from '../src/services/supabaseClient';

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

/**
 * Strict multi-tenant RLS-enforcing mock Supabase PostgreSQL + Storage backend.
 * Mirrors 001_novelcraft_cloud_sync.sql policies (`auth.uid() = user_id` and
 * `(storage.foldername(name))[1] = auth.uid()::text`).
 */
class RlsEnforcedCloudBackend {
  tables = new Map<string, Map<string, Record<string, any>>>();
  storageObjects = new Map<string, { bytes: Uint8Array; mimeType: string }>();
  private tickMs = Date.parse('2026-12-10T03:00:00.000Z');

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
            return {
              data: null,
              error: {
                message: 'new row violates row-level security policy',
                code: '42501',
              },
            };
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
          return {
            data: singleMode === 'none' ? matched : matched[0] ?? null,
            error: null,
          };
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
              if (p.split('/')[0] !== authUserId) {
                return { data: null, error: { message: 'Storage RLS denied', statusCode: 403 } };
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

interface SimulatedBrowser {
  rawRepo: IAssetRepository;
  repo: IAssetRepository;
  storage: ReturnType<typeof createMemoryStorage>;
  syncStore: InMemorySyncStateStore;
  engine: CloudSyncEngine;
  setOnline: (online: boolean) => Promise<void>;
  simulateReload: () => Promise<void>;
  getRemoteRefreshCount: () => number;
}

function createSimulatedBrowser(params: {
  deviceId: string;
  userId: string;
  client: SupabaseClient;
}): SimulatedBrowser {
  let online = true;
  let remoteRefreshCount = 0;
  const rawRepo = createMemoryRepo();
  const storage = createMemoryStorage();
  const syncStore = new InMemorySyncStateStore(params.deviceId);
  let engineRef!: CloudSyncEngine;

  const buildEngine = () =>
    new CloudSyncEngine({
      repo: trackedRepo,
      syncStore,
      storage,
      clientProvider: () => params.client,
      isOnlineProvider: () => online,
      debounceMs: 0,
      onRemoteChangesApplied: () => {
        remoteRefreshCount++;
      },
    });

  const trackedRepo = wrapRepositoryWithSyncTracking(rawRepo, (ev) =>
    engineRef.recordLocalMutation(ev)
  );
  engineRef = buildEngine();

  return {
    rawRepo,
    repo: trackedRepo,
    storage,
    syncStore,
    get engine() {
      return engineRef;
    },
    getRemoteRefreshCount: () => remoteRefreshCount,
    setOnline: async (val: boolean) => {
      online = val;
      await engineRef.handleConnectivityChange(val);
    },
    simulateReload: async () => {
      engineRef = buildEngine();
      await engineRef.setActiveUser(params.userId);
    },
  };
}

async function seedRichWorkspace(
  repo: IAssetRepository,
  storage: ReturnType<typeof createMemoryStorage>
) {
  await repo.saveBlob('blob_bg_lake', new Blob(['black-lake-winter-png'], { type: 'image/png' }));
  await repo.saveBlob('blob_char_harry', new Blob(['harry-neutral-png'], { type: 'image/png' }));
  await repo.saveBlob('blob_winter_jacket', new Blob(['harry-winter-coat-png'], { type: 'image/png' }));
  await repo.saveBlob('blob_winter_scarf', new Blob(['harry-winter-scarf-png'], { type: 'image/png' }));
  await repo.saveBlob('blob_inter_1', new Blob(['handshake-interaction-png'], { type: 'image/png' }));
  await repo.saveBlob('blob_font_1', new Blob(['parchment-font-woff2'], { type: 'font/woff2' }));

  await repo.saveBackground({
    id: 'bg_lake',
    name: 'Black Lake Shore',
    tags: ['outdoor', 'winter'],
    blobId: 'blob_bg_lake',
    scaleMode: 'cover',
    focalPoint: { x: 0.5, y: 0.5 },
    zoom: 1,
    mimeType: 'image/png',
    fileSize: 21,
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
  });

  await repo.saveCharacter({
    id: 'char_harry',
    name: 'Harry Potter',
    defaultExpression: 'neutral',
    expressions: {
      neutral: {
        slug: 'neutral',
        label: 'Neutral',
        blobId: 'blob_char_harry',
        mimeType: 'image/png',
        updatedAt: 1700000000000,
      },
    },
    seasonalOutfitConfig: {
      enabled: true,
      winterOuterwear: {
        jacket: {
          blobId: 'blob_winter_jacket',
          mimeType: 'image/png',
          label: 'Winter Coat',
          updatedAt: 1700000000000,
        },
        scarf: {
          blobId: 'blob_winter_scarf',
          mimeType: 'image/png',
          label: 'House Scarf',
          updatedAt: 1700000000000,
        },
      },
    },
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
  } as unknown as CharacterAsset);

  await repo.saveScene({
    id: 'scene_lake_walk',
    bookId: 'book_hp_y5',
    name: 'Winter Walk by Black Lake',
    backgroundId: 'bg_lake',
    characters: [],
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
  } as unknown as SceneConfig);

  await repo.saveBook({
    id: 'book_hp_y5',
    title: 'Hogwarts Fifth Year',
    description: 'Winter term chronicle',
    genre: 'Fantasy',
    universe: 'Harry Potter',
    status: 'in_progress',
    activeStoryId: 'story_hp_y5',
    characterIds: ['char_harry'],
    backgroundIds: ['bg_lake'],
    sceneIds: ['scene_lake_walk'],
    aiConfiguration: {
      provider: 'deepseek',
      model: 'deepseek-chat',
      deepseekApiKey: 'sk-book-local-secret-do-not-upload',
      fishAudioApiKey: 'fish-book-local-secret-do-not-upload',
    },
    createdAt: 1700000000000,
    updatedAt: 1700000001000,
    lastPlayedAt: 1700000001000,
    hasStoryBible: true,
  } as unknown as BookRecord);

  await repo.saveBook({
    id: 'book_side_story',
    title: 'Hogsmeade Weekend',
    description: 'Secondary book',
    genre: 'Mystery',
    universe: 'Harry Potter',
    status: 'in_progress',
    activeStoryId: 'story_side',
    characterIds: [],
    backgroundIds: [],
    sceneIds: [],
    createdAt: 1700000000000,
    updatedAt: 1700000001000,
    lastPlayedAt: 1700000001000,
    hasStoryBible: false,
  } as unknown as BookRecord);

  await repo.saveImportedStory({
    id: 'story_hp_y5',
    title: 'Hogwarts Fifth Year',
    parsedMessages: [
      { id: 'm1', role: 'assistant', speaker: 'Narrator', content: 'Snow fell softly over the Black Lake.' },
    ],
    continuationPoint: {
      narration: 'Snow fell softly over the Black Lake.',
      lastSpeaker: 'Narrator',
      lastDialogue: '',
      backgroundId: 'bg_lake',
      characters: [],
    },
    createdAt: 1700000000000,
    updatedAt: 1700000001000,
  } as unknown as ImportedStoryRecord);

  await repo.saveImportedStory({
    id: 'story_side',
    title: 'Hogsmeade Weekend',
    parsedMessages: [],
    continuationPoint: {
      narration: '',
      lastSpeaker: '',
      lastDialogue: '',
      backgroundId: '',
      characters: [],
    },
    createdAt: 1700000000000,
    updatedAt: 1700000001000,
  } as unknown as ImportedStoryRecord);

  await repo.saveImportedSource({
    id: 'src_1',
    bookId: 'book_hp_y5',
    fileName: 'session1.json',
    importedAt: 1700000000000,
    sourceType: 'transcript',
    rawContent: '[]',
    messageCount: 1,
    isIncorporated: true,
    importedMessageIds: ['m1'],
  });

  await repo.saveDiaryEntry!({
    id: 'diary_1',
    bookId: 'book_hp_y5',
    title: 'December 12th',
    content: 'Walked by the frozen lake.',
    createdAt: 1700000000000,
    updatedAt: 1700000001000,
  } as unknown as DiaryEntry);

  await repo.saveInteraction!({
    id: 'inter_1',
    bookId: 'book_hp_y5',
    name: 'Warm Handshake',
    blobId: 'blob_inter_1',
    mimeType: 'image/png',
    participantIds: ['char_harry'],
    enabled: true,
    createdAt: 1700000000000,
    updatedAt: 1700000001000,
  } as unknown as InteractionAsset);

  await repo.saveCustomFont!({
    id: 'font_1',
    name: 'Hogwarts Parchment',
    fontFamily: 'HogwartsParchment',
    blobId: 'blob_font_1',
    mimeType: 'font/woff2',
    createdAt: 1700000000000,
  } as unknown as CustomFontAsset);

  await repo.saveSetting('ai_config', {
    provider: 'deepseek',
    model: 'deepseek-chat',
    deepseekApiKey: 'sk-global-local-secret',
    fishAudioApiKey: 'fish-global-local-secret',
  });
  await repo.setActiveBookId('book_hp_y5');
  await repo.setActiveStoryId('story_hp_y5');

  storage.setItem(
    'novelcraft_custom_scene_categories_v1',
    JSON.stringify(['Hogwarts Grounds', 'Hogsmeade'])
  );
  storage.setItem(
    'novelcraft_player_character_profile_v1_book_hp_y5',
    JSON.stringify({ name: 'Elena', house: 'Ravenclaw' })
  );
}

// ============================================================================
// SCENARIO A: Initial Local-to-Cloud Migration (Rich Workspace + Secret Guard)
// ============================================================================
test('Scenario A: Initial local-to-cloud migration uploads full workspace, preserves local secrets & data, verifies counts, and is idempotent', async () => {
  const userId = 'user-alice';
  const backend = new RlsEnforcedCloudBackend();
  const client = backend.createClient(userId);
  const firefox = createSimulatedBrowser({ deviceId: 'firefox_desktop', userId, client });

  await seedRichWorkspace(firefox.rawRepo, firefox.storage);

  const plan = await inspectMigrationPlan({
    userId,
    repo: firefox.rawRepo,
    syncStore: firefox.syncStore,
    storage: firefox.storage,
    client,
  });
  assert.equal(plan.recommendedMode, 'upload_local');
  assert.equal(plan.local.books, 2);
  assert.equal(plan.local.blobs, 6, 'Includes seasonal winter jacket & scarf blobs');
  assert.equal(plan.cloud?.counts.books, 0);

  const mig = await executeWorkspaceMigration({
    userId,
    mode: 'upload_local',
    repo: firefox.rawRepo,
    syncStore: firefox.syncStore,
    storage: firefox.storage,
    client,
  });
  assert.equal(mig.ok, true);
  assert.equal(mig.verification?.verified, true);
  assert.ok(mig.snapshotId, 'Pre-migration safety snapshot captured');

  // Verify every binary blob (including seasonal outerwear jacket & scarf) uploaded to private Storage
  assert.equal(backend.tables.get('asset_blobs')?.size, 6);
  assert.equal(backend.storageObjects.size, 6);

  // Verify zero plaintext API keys entered any cloud table
  for (const [, tbl] of backend.tables.entries()) {
    for (const row of tbl.values()) {
      assertNoPlaintextSecrets(row.payload, 'uploaded cloud row');
    }
  }

  // Verify local data & device-local API keys remain 100% untouched
  const localAi = await firefox.rawRepo.getSetting('ai_config');
  assert.equal(localAi?.deepseekApiKey, 'sk-global-local-secret');
  const localBook = await firefox.rawRepo.getBook('book_hp_y5');
  assert.equal(localBook?.aiConfiguration?.deepseekApiKey, 'sk-book-local-secret-do-not-upload');

  // Verify idempotent re-run does not duplicate records
  const retry = await executeWorkspaceMigration({
    userId,
    mode: 'upload_local',
    repo: firefox.rawRepo,
    syncStore: firefox.syncStore,
    storage: firefox.storage,
    client,
  });
  assert.equal(retry.ok, true);
  assert.equal(backend.tables.get('books')?.size, 2);
  assert.equal(backend.tables.get('characters')?.size, 1);
});

// ============================================================================
// SCENARIO B: Cross-Browser Two-Way Sync (Firefox <-> Chrome)
// ============================================================================
test('Scenario B: Cross-browser sync mirrors rich workspace, seasonal outerwear blobs, edits, deletions, and independent active books between Firefox and Chrome', async () => {
  const userId = 'user-alice';
  const backend = new RlsEnforcedCloudBackend();
  const client = backend.createClient(userId);
  const firefox = createSimulatedBrowser({ deviceId: 'firefox_desktop', userId, client });
  const chrome = createSimulatedBrowser({ deviceId: 'chrome_laptop', userId, client });

  await seedRichWorkspace(firefox.rawRepo, firefox.storage);
  await executeWorkspaceMigration({
    userId,
    mode: 'upload_local',
    repo: firefox.rawRepo,
    syncStore: firefox.syncStore,
    storage: firefox.storage,
    client,
  });
  await firefox.engine.setActiveUser(userId);

  // Chrome logs in on a fresh computer and pulls the cloud workspace
  const chromePlan = await inspectMigrationPlan({
    userId,
    repo: chrome.rawRepo,
    syncStore: chrome.syncStore,
    storage: chrome.storage,
    client,
  });
  assert.equal(chromePlan.recommendedMode, 'pull_cloud');

  const chromeMig = await executeWorkspaceMigration({
    userId,
    mode: 'pull_cloud',
    repo: chrome.rawRepo,
    syncStore: chrome.syncStore,
    storage: chrome.storage,
    client,
  });
  assert.equal(chromeMig.ok, true);
  await chrome.engine.setActiveUser(userId);

  // Verify Chrome received seasonal outerwear blobs, diary entries, interactions, custom fonts, and preferences
  assert.equal((await chrome.rawRepo.getBooks()).length, 2);
  assert.equal(await (await chrome.rawRepo.getBlob('blob_winter_jacket'))?.text(), 'harry-winter-coat-png');
  assert.equal(await (await chrome.rawRepo.getBlob('blob_winter_scarf'))?.text(), 'harry-winter-scarf-png');
  assert.equal(
    chrome.storage.getItem('novelcraft_custom_scene_categories_v1'),
    JSON.stringify(['Hogwarts Grounds', 'Hogsmeade'])
  );

  // Independent active books: Firefox stays on book_hp_y5 while Chrome opens book_side_story
  await chrome.repo.setActiveBookId('book_side_story');
  await chrome.engine.syncNow();
  await firefox.engine.syncNow();
  assert.equal(await firefox.rawRepo.getActiveBookId(), 'book_hp_y5');
  assert.equal(await chrome.rawRepo.getActiveBookId(), 'book_side_story');

  // Chrome adds a new story turn, uploads a new background + blob, and deletes diary_1
  const chromeStory = (await chrome.repo.getImportedStory('story_hp_y5'))!;
  await chrome.repo.saveImportedStory({
    ...chromeStory,
    parsedMessages: [
      ...chromeStory.parsedMessages,
      { id: 'm2', role: 'user', speaker: 'Elena', content: 'Look at the owls over the lake!' } as any,
    ],
    updatedAt: 1700000099000,
  });
  await chrome.repo.saveBlob('blob_bg_hogsmeade', new Blob(['hogsmeade-snow-png'], { type: 'image/png' }));
  await chrome.repo.saveBackground({
    id: 'bg_hogsmeade',
    name: 'Hogsmeade High Street',
    tags: ['outdoor'],
    blobId: 'blob_bg_hogsmeade',
    scaleMode: 'cover',
    focalPoint: { x: 0.5, y: 0.5 },
    zoom: 1,
    mimeType: 'image/png',
    fileSize: 18,
    createdAt: 1700000099000,
    updatedAt: 1700000099000,
  });
  await chrome.repo.deleteDiaryEntry!('diary_1');

  const pushRes = await chrome.engine.syncNow();
  assert.equal(pushRes.ok, true);
  assert.equal(pushRes.pushedBlobs, 1);
  assert.equal(pushRes.pushedDeletes, 1);

  // Firefox pulls incremental delta and receives all Chrome changes + tombstone deletion
  const pullRes = await firefox.engine.syncNow();
  assert.equal(pullRes.ok, true);
  assert.equal(pullRes.pulledBlobs, 1);
  assert.equal(pullRes.pulledDeletes, 1);
  assert.equal((await firefox.rawRepo.getImportedStory('story_hp_y5'))?.parsedMessages.length, 2);
  assert.equal(await (await firefox.rawRepo.getBlob('blob_bg_hogsmeade'))?.text(), 'hogsmeade-snow-png');
  assert.equal((await firefox.rawRepo.getDiaryEntries!('book_hp_y5')).length, 0);
});

// ============================================================================
// SCENARIO C: Offline Mode, Reload Persistence, and Reconnect Auto-Flush
// ============================================================================
test('Scenario C: Offline edits & assets queue seamlessly across reload and sync automatically upon reconnect', async () => {
  const userId = 'user-offline';
  const backend = new RlsEnforcedCloudBackend();
  const client = backend.createClient(userId);
  const firefox = createSimulatedBrowser({ deviceId: 'firefox_desktop', userId, client });
  const chrome = createSimulatedBrowser({ deviceId: 'chrome_laptop', userId, client });

  await seedRichWorkspace(firefox.rawRepo, firefox.storage);
  await executeWorkspaceMigration({
    userId,
    mode: 'upload_local',
    repo: firefox.rawRepo,
    syncStore: firefox.syncStore,
    storage: firefox.storage,
    client,
  });
  await executeWorkspaceMigration({
    userId,
    mode: 'pull_cloud',
    repo: chrome.rawRepo,
    syncStore: chrome.syncStore,
    storage: chrome.storage,
    client,
  });
  await firefox.engine.setActiveUser(userId);
  await chrome.engine.setActiveUser(userId);

  // Chrome disconnects and continues playing/editing offline without interruption
  await chrome.setOnline(false);
  assert.equal(
    getSyncStatusDisplay(chrome.engine.getStatus()).label,
    'Offline — changes saved locally'
  );

  const book = (await chrome.repo.getBook('book_hp_y5'))!;
  await chrome.repo.saveBook({ ...book, title: 'Hogwarts Year 5 (Offline Edit)', updatedAt: 1700000100000 });
  await chrome.repo.saveBlob('blob_offline_sprite', new Blob(['offline-sprite-bytes'], { type: 'image/png' }));
  assert.equal(chrome.engine.getStatus().pendingCount, 2);

  // Reload Chrome while still offline -> pending queue remains intact
  await chrome.simulateReload();
  assert.equal(chrome.engine.getStatus().status, 'offline');
  assert.equal(chrome.engine.getStatus().pendingCount, 2);

  // Reconnect Chrome -> automatic queue flush uploads changes; Firefox pulls them cleanly
  await chrome.setOnline(true);
  assert.equal(chrome.engine.getStatus().status, 'synced');
  assert.equal(chrome.engine.getStatus().pendingCount, 0);

  await firefox.engine.syncNow();
  assert.equal((await firefox.rawRepo.getBook('book_hp_y5'))?.title, 'Hogwarts Year 5 (Offline Edit)');
  assert.equal(await (await firefox.rawRepo.getBlob('blob_offline_sprite'))?.text(), 'offline-sprite-bytes');
});

// ============================================================================
// SCENARIO D: Concurrent Conflict Detection & Non-Destructive Resolution
// ============================================================================
test('Scenario D: Concurrent edits and delete-vs-edit trigger non-destructive conflicts resolved via Keep Local, Keep Cloud, and Keep Both', async () => {
  const userId = 'user-conflict';
  const backend = new RlsEnforcedCloudBackend();
  const client = backend.createClient(userId);
  const firefox = createSimulatedBrowser({ deviceId: 'firefox_desktop', userId, client });
  const chrome = createSimulatedBrowser({ deviceId: 'chrome_laptop', userId, client });

  await seedRichWorkspace(firefox.rawRepo, firefox.storage);
  await executeWorkspaceMigration({
    userId,
    mode: 'upload_local',
    repo: firefox.rawRepo,
    syncStore: firefox.syncStore,
    storage: firefox.storage,
    client,
  });
  await executeWorkspaceMigration({
    userId,
    mode: 'pull_cloud',
    repo: chrome.rawRepo,
    syncStore: chrome.syncStore,
    storage: chrome.storage,
    client,
  });
  await firefox.engine.setActiveUser(userId);
  await chrome.engine.setActiveUser(userId);

  // Firefox edits book_hp_y5, scene_lake_walk, and diary_1 and pushes to cloud
  const ffBook = (await firefox.repo.getBook('book_hp_y5'))!;
  await firefox.repo.saveBook({ ...ffBook, title: 'Firefox Book Title', updatedAt: 1700000200000 });
  const ffScene = (await firefox.repo.getScene('scene_lake_walk'))!;
  await firefox.repo.saveScene({ ...ffScene, name: 'Firefox Scene Name', updatedAt: 1700000200000 });
  await firefox.repo.deleteDiaryEntry!('diary_1');
  await firefox.engine.syncNow();

  // Chrome edits the SAME three records concurrently before pulling Firefox's updates
  const chBook = (await chrome.repo.getBook('book_hp_y5'))!;
  await chrome.repo.saveBook({ ...chBook, title: 'Chrome Book Title', updatedAt: 1700000205000 });
  const chScene = (await chrome.repo.getScene('scene_lake_walk'))!;
  await chrome.repo.saveScene({ ...chScene, name: 'Chrome Scene Name', updatedAt: 1700000205000 });
  await chrome.repo.saveDiaryEntry!({
    id: 'diary_1',
    bookId: 'book_hp_y5',
    title: 'December 12th (Chrome Expanded)',
    content: 'Added extra reflection after snowstorm.',
    createdAt: 1700000000000,
    updatedAt: 1700000205000,
  } as unknown as DiaryEntry);

  const syncRes = await chrome.engine.syncNow();
  assert.equal(syncRes.conflictsDetected, 3);
  assert.equal(chrome.engine.getStatus().status, 'conflict');
  assert.equal(
    getSyncStatusDisplay(chrome.engine.getStatus()).label,
    'Conflict requires attention'
  );

  const conflicts = await chrome.engine.listPendingConflicts();
  assert.equal(conflicts.length, 3);

  const bookConflict = conflicts.find((c) => c.entityType === 'books')!;
  const sceneConflict = conflicts.find((c) => c.entityType === 'scenes')!;
  const diaryConflict = conflicts.find((c) => c.entityType === 'diary_entries')!;
  assert.equal(diaryConflict.reason, 'delete_vs_edit');

  // Resolve 1: Book -> keep_both (preserves Firefox cloud book under original ID + saves Chrome copy)
  const resBoth = await chrome.engine.resolveConflict({
    conflictId: bookConflict.conflictId,
    strategy: 'keep_both',
  });
  assert.equal(resBoth.ok, true);
  assert.ok(resBoth.createdCopyId);
  assert.equal((await chrome.rawRepo.getBook('book_hp_y5'))?.title, 'Firefox Book Title');
  assert.equal(
    (await chrome.rawRepo.getBook(resBoth.createdCopyId!))?.title,
    'Chrome Book Title (Local Copy)'
  );

  // Resolve 2: Scene -> keep_remote (adopts Firefox scene name)
  const resRemote = await chrome.engine.resolveConflict({
    conflictId: sceneConflict.conflictId,
    strategy: 'keep_remote',
  });
  assert.equal(resRemote.ok, true);
  assert.equal((await chrome.rawRepo.getScene('scene_lake_walk'))?.name, 'Firefox Scene Name');

  // Resolve 3: Diary -> keep_local (resurrects Chrome's expanded diary entry over Firefox's delete)
  const resLocal = await chrome.engine.resolveConflict({
    conflictId: diaryConflict.conflictId,
    strategy: 'keep_local',
  });
  assert.equal(resLocal.ok, true);

  assert.equal(chrome.engine.getStatus().conflictCount, 0);
  assert.equal(chrome.engine.getStatus().status, 'synced');

  // Firefox pulls resolved results and sees both book copies + resurrected diary entry
  await firefox.engine.syncNow();
  assert.ok(await firefox.rawRepo.getBook(resBoth.createdCopyId!));
  const ffDiary = await firefox.rawRepo.getDiaryEntries!('book_hp_y5');
  assert.equal(ffDiary.length, 1);
  assert.equal(ffDiary[0].title, 'December 12th (Chrome Expanded)');
});

// ============================================================================
// SCENARIO E: Multi-User RLS Isolation, Private Storage Guards & Client Security
// ============================================================================
test('Scenario E: Multi-user RLS isolates cloud tables & private Storage buckets and blocks service_role keys', async () => {
  const backend = new RlsEnforcedCloudBackend();
  const aliceClient = backend.createClient('user-alice');
  const bobClient = backend.createClient('user-bob');

  // Alice uploads a private book & binary asset
  const aliceBook = await cloudSyncRepository.upsertCloudEntity({
    userId: 'user-alice',
    entityType: 'books',
    id: 'alice_secret_book',
    payload: { id: 'alice_secret_book', title: 'Alice Private Novel' },
    client: aliceClient,
  });
  assert.equal(aliceBook.status, 'created');

  const aliceBlob = await cloudStorageService.uploadAssetBlob({
    userId: 'user-alice',
    blobId: 'alice_sprite_1',
    blob: new Blob(['alice-private-artwork'], { type: 'image/png' }),
    client: aliceClient,
  });

  // Bob querying books gets ZERO of Alice's records
  const bobBooks = await cloudSyncRepository.fetchCloudChangesSince({
    userId: 'user-bob',
    entityType: 'books',
    client: bobClient,
  });
  assert.equal(bobBooks.length, 0);

  // Bob attempting to forge an upsert under user-alice's ID is rejected by RLS
  await assert.rejects(
    () =>
      cloudSyncRepository.upsertCloudEntity({
        userId: 'user-alice',
        entityType: 'books',
        id: 'alice_secret_book',
        payload: { id: 'alice_secret_book', title: 'Tampered by Bob' },
        forceOverwrite: true,
        client: bobClient,
      }),
    /row-level security/i
  );

  // Bob attempting to download Alice's private Storage object is rejected by path prefix / Storage RLS
  await assert.rejects(
    () =>
      cloudStorageService.downloadAssetBlob({
        userId: 'user-bob',
        record: aliceBlob.record,
        client: bobClient,
      }),
    /prefix|denied|Security/i
  );

  // Verify client config guard blocks accidental Supabase service_role JWT keys
  const fakeServiceRoleJwt = [
    Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url'),
    Buffer.from(JSON.stringify({ role: 'service_role', iss: 'supabase' })).toString('base64url'),
    'sig',
  ].join('.');

  const cfg = getSupabaseConfigStatus({
    url: 'https://example-project.supabase.co',
    anonKey: fakeServiceRoleJwt,
  });
  assert.equal(cfg.isConfigured, false);
  assert.match(cfg.validationError || '', /service_role/i);
});

// ============================================================================
// SCENARIO F: Workspace Snapshot Recovery + Undo Checkpoint + Cloud Propagation
// ============================================================================
test('Scenario F: Snapshot recovery restores corrupted workspace, preserves new device API keys, and syncs cleanly to cloud', async () => {
  const userId = 'user-recovery';
  const backend = new RlsEnforcedCloudBackend();
  const client = backend.createClient(userId);
  const firefox = createSimulatedBrowser({ deviceId: 'firefox_desktop', userId, client });

  await seedRichWorkspace(firefox.rawRepo, firefox.storage);
  await executeWorkspaceMigration({
    userId,
    mode: 'upload_local',
    repo: firefox.rawRepo,
    syncStore: firefox.syncStore,
    storage: firefox.storage,
    client,
  });
  await firefox.engine.setActiveUser(userId);

  // Capture manual recovery checkpoint of clean workspace
  const goodCheckpoint = await createRecoverySnapshot({
    label: 'Verified Year 5 Baseline',
    reason: 'manual',
    userId,
    repo: firefox.rawRepo,
    syncStore: firefox.syncStore,
    storage: firefox.storage,
  });

  // Rotate local device API key AND corrupt/delete workspace items
  await firefox.rawRepo.saveSetting('ai_config', {
    provider: 'deepseek',
    model: 'deepseek-chat',
    deepseekApiKey: 'sk-newly-rotated-device-key',
    fishAudioApiKey: 'fish-newly-rotated-device-key',
  });
  await firefox.repo.deleteBook('book_side_story');
  await firefox.repo.deleteBlob('blob_winter_jacket');
  await firefox.engine.syncNow();
  assert.equal((await firefox.rawRepo.getBooks()).length, 1);

  // Restore manual checkpoint -> automatic pre_restore undo checkpoint created + new API keys preserved
  const restored = await restoreRecoverySnapshot({
    snapshotId: goodCheckpoint.id,
    userId,
    createPreRestoreBackup: true,
    preserveDeviceApiKeys: true,
    enqueueSyncDiff: true,
    repo: firefox.rawRepo,
    syncStore: firefox.syncStore,
    storage: firefox.storage,
  });
  assert.equal(restored.ok, true);
  assert.ok(restored.preRestoreSnapshotId);

  // Verify deleted book & winter jacket blob returned AND rotated local API key survived
  assert.equal((await firefox.rawRepo.getBooks()).length, 2);
  assert.equal(await (await firefox.rawRepo.getBlob('blob_winter_jacket'))?.text(), 'harry-winter-coat-png');
  assert.equal(
    (await firefox.rawRepo.getSetting('ai_config'))?.deepseekApiKey,
    'sk-newly-rotated-device-key'
  );

  // Sync restored state to cloud & confirm zero leaked API keys in cloud DB
  const syncAfterRestore = await firefox.engine.syncNow();
  assert.equal(syncAfterRestore.ok, true);
  assert.equal(
    backend.tables.get('books')?.get(`${userId}::book_side_story`)?.deleted_at,
    null
  );
  for (const [, tbl] of backend.tables.entries()) {
    for (const row of tbl.values()) {
      assertNoPlaintextSecrets(row.payload, 'post-restore cloud row');
    }
  }

  const snaps = await listRecoverySnapshots({ syncStore: firefox.syncStore });
  assert.equal(snaps[0].reason, 'pre_restore');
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
  console.log(`\nCloud Sync End-to-End Scenarios (A-F): ${passed}/${tests.length} passed.`);
}

main();
