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
import { CloudSyncEngine } from '../src/services/cloudSyncEngine';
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

interface SimulatedDevice {
  repo: IAssetRepository;
  storage: ReturnType<typeof createMemoryStorage>;
  syncStore: InMemorySyncStateStore;
  engine: CloudSyncEngine;
  setOnline: (online: boolean) => Promise<void>;
  remoteRefreshCount: number;
}

function createDevice(params: {
  deviceId: string;
  client: SupabaseClient;
}): SimulatedDevice {
  let online = true;
  let remoteRefreshCount = 0;
  const rawRepo = createMemoryRepo();
  const storage = createMemoryStorage();
  const syncStore = new InMemorySyncStateStore(params.deviceId);
  let engineRef: CloudSyncEngine | null = null;

  const repo = wrapRepositoryWithSyncTracking(rawRepo, (ev) =>
    engineRef?.recordLocalMutation(ev)
  );

  const engine = new CloudSyncEngine({
    repo,
    syncStore,
    storage,
    clientProvider: () => params.client,
    isOnlineProvider: () => online,
    debounceMs: 0, // manual explicit syncNow() in deterministic tests
    onRemoteChangesApplied: () => {
      remoteRefreshCount++;
    },
  });
  engineRef = engine;

  return {
    repo,
    storage,
    syncStore,
    engine,
    get remoteRefreshCount() {
      return remoteRefreshCount;
    },
    setOnline: async (val: boolean) => {
      online = val;
      await engine.handleConnectivityChange(val);
    },
  };
}

async function setupSyncedPair(userId: string) {
  const backend = new MockCloudBackend();
  const client = backend.createClient(userId);
  const firefox = createDevice({ deviceId: 'firefox_desktop', client });
  const chrome = createDevice({ deviceId: 'chrome_laptop', client });

  await firefox.repo.saveBook({
    id: 'book_1',
    title: 'Hogwarts Year 5',
    activeStoryId: 'story_1',
    characterIds: [],
    backgroundIds: [],
    sceneIds: ['scene_1'],
    createdAt: 1000,
    updatedAt: 1000,
  } as unknown as BookRecord);
  await firefox.repo.saveImportedStory({
    id: 'story_1',
    bookId: 'book_1',
    title: 'Story 1',
    parsedMessages: [{ id: 'm1', speaker: 'Narrator', text: 'Opening scene.' }],
    createdAt: 1000,
    updatedAt: 1000,
  } as unknown as ImportedStoryRecord);
  await firefox.repo.saveScene({
    id: 'scene_1',
    bookId: 'book_1',
    name: 'Courtyard',
    backgroundId: '',
    characters: [],
  } as unknown as SceneConfig);
  await firefox.repo.saveDiaryEntry!({
    id: 'diary_1',
    bookId: 'book_1',
    title: 'Day 1',
    content: 'Arrived at castle.',
    createdAt: 1000,
    updatedAt: 1000,
  } as unknown as DiaryEntry);

  const up = await executeWorkspaceMigration({
    userId,
    mode: 'upload_local',
    repo: firefox.repo,
    syncStore: firefox.syncStore,
    storage: firefox.storage,
    client,
  });
  assert.equal(up.ok, true);

  const pull = await executeWorkspaceMigration({
    userId,
    mode: 'pull_cloud',
    repo: chrome.repo,
    syncStore: chrome.syncStore,
    storage: chrome.storage,
    client,
  });
  assert.equal(pull.ok, true);

  await firefox.engine.setActiveUser(userId);
  await chrome.engine.setActiveUser(userId);

  return { backend, client, firefox, chrome };
}

test('1. Two-device incremental sync propagates story progress, new binary assets, and preferences without echo loops', async () => {
  const userId = '11111111-aaaa-4bbb-8ccc-111111111111';
  const { firefox, chrome } = await setupSyncedPair(userId);

  // Devices keep independent active_book_id locally
  await firefox.repo.setActiveBookId('book_1');
  await chrome.repo.setActiveBookId('book_other_local');

  // Firefox makes edits: updates story, adds new background with binary blob, updates custom scene categories
  await firefox.repo.saveImportedStory({
    id: 'story_1',
    bookId: 'book_1',
    title: 'Story 1',
    parsedMessages: [
      { id: 'm1', speaker: 'Narrator', text: 'Opening scene.' },
      { id: 'm2', speaker: 'Hermione', text: 'Have you seen the library notes?' },
    ],
    createdAt: 1000,
    updatedAt: 5000,
  } as unknown as ImportedStoryRecord);

  const bgBlob = new Blob([new Uint8Array([10, 20, 30, 40, 50])], { type: 'image/png' });
  await firefox.repo.saveBackground(
    {
      id: 'bg_library',
      bookId: 'book_1',
      name: 'Hogwarts Library',
      blobId: 'blob_bg_library',
      updatedAt: 5000,
    } as unknown as BackgroundAsset,
    bgBlob
  );
  firefox.storage.setItem(
    'novelcraft_custom_scene_categories_v1',
    JSON.stringify(['Hogwarts – Restricted Section'])
  );

  // Push from Firefox
  const ffSync = await firefox.engine.syncNow();
  assert.equal(ffSync.ok, true);
  assert.equal(ffSync.pushedBlobs, 1);
  assert.ok(ffSync.pushedUpserts >= 3);

  // Pull on Chrome
  const chSync = await chrome.engine.syncNow();
  assert.equal(chSync.ok, true);
  assert.equal(chSync.pulledBlobs, 1);
  assert.ok(chSync.pulledUpserts >= 3);
  assert.equal(chrome.remoteRefreshCount, 1);

  const chStory = await chrome.repo.getImportedStory('story_1');
  assert.equal(chStory?.parsedMessages.length, 2);
  assert.equal((await chrome.repo.getBackground('bg_library'))?.name, 'Hogwarts Library');
  assert.ok(await chrome.repo.getBlob('blob_bg_library'));
  assert.equal(
    chrome.storage.getItem('novelcraft_custom_scene_categories_v1'),
    JSON.stringify(['Hogwarts – Restricted Section'])
  );

  // Active book pointers remain independent!
  assert.equal(await firefox.repo.getActiveBookId(), 'book_1');
  assert.equal(await chrome.repo.getActiveBookId(), 'book_other_local');

  // Echo suppression: Chrome's queue is empty and second sync pulls ZERO rows
  assert.equal((await chrome.syncStore.listSyncQueue()).length, 0);
  const chSync2 = await chrome.engine.syncNow();
  assert.equal(chSync2.pulledUpserts, 0);
  assert.equal(chSync2.pulledBlobs, 0);
  assert.equal(chSync2.pushedUpserts, 0);
});

test('2. Deletion tombstones propagate cleanly across devices without resurrection', async () => {
  const userId = '11111111-aaaa-4bbb-8ccc-111111111111';
  const { firefox, chrome } = await setupSyncedPair(userId);

  await firefox.repo.deleteScene('scene_1');
  await firefox.repo.deleteDiaryEntry!('diary_1');

  const ffSync = await firefox.engine.syncNow();
  assert.equal(ffSync.ok, true);
  assert.equal(ffSync.pushedDeletes, 2);

  const chSync = await chrome.engine.syncNow();
  assert.equal(chSync.ok, true);
  assert.equal(chSync.pulledDeletes, 2);
  assert.equal(await chrome.repo.getScene('scene_1'), null);
  assert.equal((await chrome.repo.getDiaryEntries!()).length, 0);

  // Subsequent sync on Firefox must NOT resurrect deleted records
  const ffSync2 = await firefox.engine.syncNow();
  assert.equal(ffSync2.pulledUpserts, 0);
  assert.equal(await firefox.repo.getScene('scene_1'), null);
});

test('3. Offline mutations queue locally without errors and sync automatically on reconnect', async () => {
  const userId = '11111111-aaaa-4bbb-8ccc-111111111111';
  const { firefox, chrome } = await setupSyncedPair(userId);

  // Chrome goes offline and makes edits
  await chrome.setOnline(false);
  assert.equal(chrome.engine.getStatus().status, 'offline');

  await chrome.repo.saveDiaryEntry!({
    id: 'diary_offline',
    bookId: 'book_1',
    title: 'Written Offline',
    content: 'Saved safely in IndexedDB while disconnected.',
    createdAt: 7000,
    updatedAt: 7000,
  } as unknown as DiaryEntry);

  assert.equal(chrome.engine.getStatus().pendingCount, 1);
  const offlineSync = await chrome.engine.syncNow();
  assert.equal(offlineSync.skippedReason, 'offline');
  assert.equal((await chrome.syncStore.listSyncQueue()).length, 1);

  // Chrome reconnects -> auto-flushes queued edits to cloud
  await chrome.setOnline(true);
  // Wait microtask / explicit syncNow to ensure completion
  await chrome.engine.syncNow();
  assert.equal((await chrome.syncStore.listSyncQueue()).length, 0);
  assert.equal(chrome.engine.getStatus().status, 'synced');

  // Firefox pulls Chrome's offline entry
  const ffPull = await firefox.engine.syncNow();
  assert.equal(ffPull.pulledUpserts, 1);
  const ffEntries = await firefox.repo.getDiaryEntries!();
  assert.ok(ffEntries.some((d) => d.id === 'diary_offline' && d.title === 'Written Offline'));
});

test('4. Concurrent edits trigger non-destructive conflict preservation and Keep Both preserves both versions across devices', async () => {
  const userId = '11111111-aaaa-4bbb-8ccc-111111111111';
  const { firefox, chrome } = await setupSyncedPair(userId);

  // Firefox edits story_1 and pushes (version 1 -> 2)
  await firefox.repo.saveImportedStory({
    id: 'story_1',
    bookId: 'book_1',
    title: 'Story 1',
    parsedMessages: [
      { id: 'm1', speaker: 'Narrator', text: 'Opening scene.' },
      { id: 'm_ff', speaker: 'Harry', text: 'Firefox timeline turn.' },
    ],
    createdAt: 1000,
    updatedAt: 8000,
  } as unknown as ImportedStoryRecord);
  await firefox.engine.syncNow();

  // Chrome edits story_1 BEFORE pulling (baseVersion still 1)
  await chrome.repo.saveImportedStory({
    id: 'story_1',
    bookId: 'book_1',
    title: 'Story 1',
    parsedMessages: [
      { id: 'm1', speaker: 'Narrator', text: 'Opening scene.' },
      { id: 'm_ch', speaker: 'Hermione', text: 'Chrome offline branch turn.' },
    ],
    createdAt: 1000,
    updatedAt: 8500,
  } as unknown as ImportedStoryRecord);

  const chSync = await chrome.engine.syncNow();
  assert.equal(chSync.conflictsDetected, 1);
  assert.equal(chrome.engine.getStatus().status, 'conflict');
  assert.equal(chrome.engine.getStatus().conflictCount, 1);

  const conflicts = await chrome.engine.listPendingConflicts();
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].entityId, 'story_1');
  assert.equal(conflicts[0].localPayload.parsedMessages[1].text, 'Chrome offline branch turn.');
  assert.equal(conflicts[0].remotePayload.parsedMessages[1].text, 'Firefox timeline turn.');

  // Resolve with Keep Both -> Cloud version stays on story_1 AND Chrome branch becomes a new synced copy!
  const resolved = await chrome.engine.resolveConflict({
    conflictId: conflicts[0].conflictId,
    strategy: 'keep_both',
  });
  assert.equal(resolved.ok, true);
  assert.ok(resolved.createdCopyId);
  assert.equal(chrome.engine.getStatus().conflictCount, 0);

  // Automatic pre-conflict recovery snapshot was captured
  const snaps = await chrome.syncStore.listRecoverySnapshots();
  assert.ok(snaps.some((s) => s.reason === 'pre_conflict_resolution'));

  // Chrome has BOTH stories; Firefox receives the copy on next sync
  const chMain = await chrome.repo.getImportedStory('story_1');
  const chCopy = await chrome.repo.getImportedStory(resolved.createdCopyId!);
  assert.equal((chMain?.parsedMessages[1] as any)?.text, 'Firefox timeline turn.');
  assert.equal((chCopy?.parsedMessages[1] as any)?.text, 'Chrome offline branch turn.');

  await firefox.engine.syncNow();
  const ffCopy = await firefox.repo.getImportedStory(resolved.createdCopyId!);
  assert.ok(ffCopy);
  assert.equal((ffCopy?.parsedMessages[1] as any)?.text, 'Chrome offline branch turn.');
});

test('5. Delete-vs-Edit conflict is caught and can be resolved cleanly via Keep Remote or Keep Local', async () => {
  const userId = '11111111-aaaa-4bbb-8ccc-111111111111';
  const { firefox, chrome } = await setupSyncedPair(userId);

  // Firefox edits diary_1 and syncs (version 1 -> 2)
  await firefox.repo.saveDiaryEntry!({
    id: 'diary_1',
    bookId: 'book_1',
    title: 'Day 1 — Expanded Entry',
    content: 'Added important new memories.',
    createdAt: 1000,
    updatedAt: 9000,
  } as unknown as DiaryEntry);
  await firefox.engine.syncNow();

  // Chrome deletes diary_1 while still at version 1
  await chrome.repo.deleteDiaryEntry!('diary_1');
  const chSync = await chrome.engine.syncNow();
  assert.equal(chSync.conflictsDetected, 1);

  const conflicts = await chrome.engine.listPendingConflicts();
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].reason, 'delete_vs_edit');
  assert.equal(conflicts[0].localPayload, null);
  assert.equal(conflicts[0].remotePayload.title, 'Day 1 — Expanded Entry');

  // User chooses Keep Cloud -> restores Firefox's expanded entry on Chrome!
  const res = await chrome.engine.resolveConflict({
    conflictId: conflicts[0].conflictId,
    strategy: 'keep_remote',
  });
  assert.equal(res.ok, true);
  const restoredEntries = await chrome.repo.getDiaryEntries!();
  assert.equal(restoredEntries.length, 1);
  assert.equal(restoredEntries[0].title, 'Day 1 — Expanded Entry');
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
  console.log(`\nPhase 5 Incremental Two-Way Sync & Conflict Tests: ${passed}/${tests.length} passed.`);
}

runAll();
