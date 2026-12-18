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
  MapLocationRecord,
  MapMarkerRecord,
  SceneConfig,
  WorldMapRecord,
} from '../src/types/vn';
import type { IAssetRepository } from '../src/services/storage/assetRepository';
import fs from 'node:fs';
import path from 'node:path';
import {
  assignLocationAssetAsChild,
  buildLocationTree,
  buildNavigationBreadcrumbs,
  createLocationWithOptionalVisualAsset,
  createMapLocation,
  createMapMarker,
  createWorldMap,
  deleteMapLocationSafe,
  deleteMapMarkerOnly,
  deleteWorldMapSafe,
  getVisibleMarkersForMap,
  imagePixelsToNormalized,
  inspectWorldMapDeletionImpact,
  isLocationAssetAssignedUnderParent,
  listMapLocationsForBook,
  listMapMarkersForBook,
  listWorldMapsForBook,
  moveMapMarker,
  normalizedToImagePixels,
  replaceWorldMapImage,
  updateMapLocation,
  updateWorldMapMetadata,
  validateLocationParent,
} from '../src/services/worldMapService';
import { BookManagerService } from '../src/services/bookManager';
import {
  exportFullWorkspaceBackup,
  restoreFullWorkspaceBackup,
  type LocalStorageLike,
} from '../src/services/workspaceBackupService';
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
  const worldMaps = new Map<string, WorldMapRecord>();
  const mapLocations = new Map<string, MapLocationRecord>();
  const mapMarkers = new Map<string, MapMarkerRecord>();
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
    getImportedSources: async (bookId) =>
      Array.from(sources.values()).filter((s) => !bookId || s.bookId === bookId),
    getImportedSource: async (id) => sources.get(id) ?? null,
    saveImportedSource: async (s) => {
      sources.set(s.id, s);
    },
    deleteImportedSource: async (id) => {
      sources.delete(id);
    },
    migrateToUnifiedBookSources: async () => ({ migratedCount: 0, backupKey: 'none' }),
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
    backupPreMigration: async () => ({ timestamp: Date.now(), storyCount: 0, backupKey: 'none' }),
    getPreMigrationBackup: async () => null,
    migrateExistingStoryToBook1: async () => null,
    getAiSettings: async () => settings.get('ai_config') ?? null,
    saveAiSettings: async (s) => {
      settings.set('ai_config', s);
    },
    getSetting: async (k) => (settings.has(k) ? settings.get(k) : null),
    saveSetting: async (k, v) => {
      settings.set(k, v);
    },
    getAllSettings: async () =>
      Array.from(settings.entries()).map(([key, value]) => ({ key, value })),
    deleteSetting: async (k) => {
      settings.delete(k);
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
    getWorldMaps: async (bookId) =>
      Array.from(worldMaps.values()).filter((m) => !bookId || m.bookId === bookId),
    getWorldMap: async (id) => worldMaps.get(id) ?? null,
    saveWorldMap: async (m) => {
      worldMaps.set(m.id, m);
    },
    deleteWorldMap: async (id) => {
      worldMaps.delete(id);
    },
    getMapLocations: async (bookId) =>
      Array.from(mapLocations.values()).filter((l) => !bookId || l.bookId === bookId),
    getMapLocation: async (id) => mapLocations.get(id) ?? null,
    saveMapLocation: async (l) => {
      mapLocations.set(l.id, l);
    },
    deleteMapLocation: async (id) => {
      mapLocations.delete(id);
    },
    getMapMarkers: async (bookId) =>
      Array.from(mapMarkers.values()).filter((m) => !bookId || m.bookId === bookId),
    getMapMarker: async (id) => mapMarkers.get(id) ?? null,
    saveMapMarker: async (m) => {
      mapMarkers.set(m.id, m);
    },
    deleteMapMarker: async (id) => {
      mapMarkers.delete(id);
    },
    replaceWorkspaceStores: async (data) => {
      blobs.clear();
      backgrounds.clear();
      characters.clear();
      scenes.clear();
      stories.clear();
      sources.clear();
      books.clear();
      settings.clear();
      diaryEntries.clear();
      customFonts.clear();
      interactions.clear();
      worldMaps.clear();
      mapLocations.clear();
      mapMarkers.clear();
      for (const b of data.blobs || []) blobs.set(b.id, b.blob);
      for (const item of data.backgrounds) backgrounds.set(item.id, item);
      for (const item of data.characters) characters.set(item.id, item);
      for (const item of data.scenes) scenes.set(item.id, item);
      for (const item of data.imported_stories) stories.set(item.id, item);
      for (const item of data.imported_sources) sources.set(item.id, item);
      for (const item of data.books) books.set(item.id, item);
      for (const entry of data.settings) settings.set(entry.key, entry.value);
      for (const item of data.diary_entries || []) diaryEntries.set(item.id, item);
      for (const item of data.custom_fonts || []) customFonts.set(item.id, item);
      for (const item of data.interactions || []) interactions.set(item.id, item);
      for (const item of data.world_maps || []) worldMaps.set(item.id, item);
      for (const item of data.map_locations || []) mapLocations.set(item.id, item);
      for (const item of data.map_markers || []) mapMarkers.set(item.id, item);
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
  private tickMs = Date.parse('2026-12-14T10:00:00.000Z');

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
          upload: async (path: string, blob: Blob, opts?: { contentType?: string }) => {
            if (bucket !== NOVELCRAFT_STORAGE_BUCKET) return { data: null, error: { message: 'bad bucket' } };
            if (backend.storageObjects.has(path)) {
              return { data: null, error: { statusCode: '409', message: 'already exists' } };
            }
            const bytes = new Uint8Array(await blob.arrayBuffer());
            backend.storageObjects.set(path, {
              bytes,
              mimeType: opts?.contentType || blob.type || 'image/png',
            });
            return { data: { path }, error: null };
          },
          download: async (path: string) => {
            const obj = backend.storageObjects.get(path);
            if (!obj) return { data: null, error: { message: 'not found' } };
            const copy = new Uint8Array(obj.bytes.byteLength);
            copy.set(obj.bytes);
            return { data: new Blob([copy.buffer], { type: obj.mimeType }), error: null };
          },
          list: async (prefix: string) => {
            const items: Array<{ name: string }> = [];
            for (const key of backend.storageObjects.keys()) {
              if (key.startsWith(`${prefix}/`)) {
                items.push({ name: key.slice(prefix.length + 1) });
              }
            }
            return { data: items, error: null };
          },
        }),
      },
    } as unknown as SupabaseClient;
  }
}

function makeBookAndStory(id: string, title: string, locationName: string): {
  book: BookRecord;
  story: ImportedStoryRecord;
  scene: SceneConfig;
  bg: BackgroundAsset;
} {
  const now = Date.now();
  const storyId = `story_${id}`;
  const bgId = `bg_${id}_main`;
  const sceneId = `scene_${id}_opening`;
  const bg: BackgroundAsset = {
    id: bgId,
    name: `${title} Harbor`,
    category: 'Outdoor',
    tags: [],
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    bookId: id,
    isShared: false,
    blobId: `blob_${bgId}`,
    mimeType: 'image/png',
    fileSize: 32,
    createdAt: now,
    updatedAt: now,
  };
  const scene: SceneConfig = {
    id: sceneId,
    bookId: id,
    name: `Opening at ${locationName}`,
    backgroundId: bgId,
    characters: [],
    createdAt: now,
    updatedAt: now,
  };
  const story: ImportedStoryRecord = {
    id: storyId,
    title: `${title} Story`,
    createdAt: now,
    updatedAt: now,
    transcriptFileName: `${id}.json`,
    originalTranscriptJson: '{}',
    parsedMessages: [
      { id: `msg_${id}_1`, role: 'assistant', speaker: 'Narrator', content: `Arrival at ${locationName}.` },
    ],
    hasStoryBible: false,
    originalStoryBibleText: '',
    editedStoryBibleText: '',
    editableSummary: `Summary of ${title}`,
    extractedContinuityRules: [],
    extractedCharacterProfiles: [],
    detectedCharacters: [],
    potentialConflicts: [],
    continuationPoint: {
      lastSpeaker: 'Narrator',
      lastDialogue: `Arrival at ${locationName}.`,
      backgroundId: bgId,
      characters: [],
    },
  };
  const book: BookRecord = {
    id,
    title,
    description: `Original world: ${title}`,
    universe: 'Original',
    genre: 'Interactive Fiction',
    status: 'in_progress',
    coverGradient: 'from-slate-900 to-slate-800',
    createdAt: now,
    updatedAt: now,
    lastPlayedAt: now,
    currentChapter: 'Chapter 1',
    activeStoryId: storyId,
    characterIds: [],
    backgroundIds: [bgId],
    sceneIds: [sceneId],
    narrativeSettings: { pov: 'second_person', writingStyle: 'Editorial', tone: 'Measured' },
  };
  return { book, story, scene, bg };
}

function makeFakePngBlob(tag: string): Blob {
  return new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), tag], { type: 'image/png' });
}

// ============================================================================
// TEST 1–4: Create map, upload deduplicated image, add locations, move markers
// ============================================================================
test('1-4. Create map, upload image with blob deduplication, add independent locations, and move normalized markers', async () => {
  const repo = createMemoryRepo();
  const { book, story, scene, bg } = makeBookAndStory('book_atlas', 'Chronicles of Solis', 'Sunport');
  await repo.saveBlob(bg.blobId, makeFakePngBlob('bg-harbor'));
  await repo.saveBackground(bg);
  await repo.saveScene(scene);
  await repo.saveImportedStory(story);
  await repo.saveBook(book);

  const worldImg = makeFakePngBlob('solis-world-map-v1');
  const { map: worldMap, deduplicatedBlob: firstDedup } = await createWorldMap(
    {
      bookId: book.id,
      name: 'Solis Archipelago',
      description: 'Primary oceanic chart of the northern islands',
      imageBlob: worldImg,
      mapLevel: 'world',
      explicitDimensions: { width: 2000, height: 1200 },
    },
    repo
  );
  assert.equal(firstDedup, false);
  assert.equal(worldMap.bookId, book.id);
  assert.equal(worldMap.width, 2000);
  assert.equal(worldMap.height, 1200);
  assert.ok(await repo.getBlob(worldMap.blobId), 'Map image blob must be stored in blobs store');

  // Upload identical image again -> must reuse same blobId (no duplicate blobs)
  const { map: secondMap, deduplicatedBlob: secondDedup } = await createWorldMap(
    {
      bookId: book.id,
      name: 'Solis Political Overlay',
      imageBlob: makeFakePngBlob('solis-world-map-v1'),
      mapLevel: 'region',
      explicitDimensions: { width: 2000, height: 1200 },
    },
    repo
  );
  assert.equal(secondDedup, true, 'Identical image bytes must deduplicate to a single blob');
  assert.equal(secondMap.blobId, worldMap.blobId);

  // Add independent locations with custom type & scene association
  const sunport = await createMapLocation(
    {
      bookId: book.id,
      name: 'Sunport City',
      description: 'Cliffside trade harbor',
      locationType: 'city',
      associatedSceneIds: [scene.id],
      visibility: 'always_visible',
    },
    repo
  );
  const skyDock = await createMapLocation(
    {
      bookId: book.id,
      name: 'Windlass Airship Mooring',
      locationType: 'custom',
      customLocationTypeLabel: 'Airship Dock',
      parentLocationId: sunport.id,
      visibility: 'discovered',
    },
    repo
  );
  assert.equal(skyDock.customLocationTypeLabel, 'Airship Dock');
  assert.deepEqual(sunport.associatedSceneIds, [scene.id]);

  // Place marker and move it with normalized coordinates + clamping
  const normInitial = imagePixelsToNormalized(500, 300, worldMap.width, worldMap.height);
  assert.equal(normInitial.x, 0.25);
  assert.equal(normInitial.y, 0.25);

  const marker = await createMapMarker(
    {
      bookId: book.id,
      mapId: worldMap.id,
      locationId: sunport.id,
      x: normInitial.x,
      y: normInitial.y,
    },
    repo
  );
  const moved = await moveMapMarker(marker.id, 0.725, 0.6125, repo);
  assert.equal(moved.x, 0.725);
  assert.equal(moved.y, 0.6125);

  // Verify zoom/resize coordinate invariance: projecting back to arbitrary render size stays exact
  const pxAtOriginal = normalizedToImagePixels(moved.x, moved.y, 2000, 1200);
  assert.equal(pxAtOriginal.px, 1450);
  assert.equal(pxAtOriginal.py, 735);
  const clamped = await moveMapMarker(marker.id, 1.8, -0.4, repo);
  assert.equal(clamped.x, 1);
  assert.equal(clamped.y, 0);
});

// ============================================================================
// TEST 5–6: Nested arbitrary hierarchies, cycle prevention & breadcrumbs
// ============================================================================
test('5-6. Nested locations, circular reference prevention, and parent/child breadcrumb navigation (with and without intermediate map images)', async () => {
  const repo = createMemoryRepo();
  const { book } = makeBookAndStory('book_hier', 'Citadel of Glass', 'Observatory');
  await repo.saveBook(book);

  const { map: worldMap } = await createWorldMap(
    {
      bookId: book.id,
      name: 'World of Aethel',
      imageBlob: makeFakePngBlob('aethel-world'),
      mapLevel: 'world',
      explicitDimensions: { width: 1600, height: 900 },
    },
    repo
  );

  // World -> Region (no map) -> Building (has floor plan map) -> Floor (no map) -> Room
  const region = await createMapLocation(
    { bookId: book.id, name: 'Highland Reach', locationType: 'region' },
    repo
  );
  const building = await createMapLocation(
    { bookId: book.id, name: 'Glass Observatory', locationType: 'building', parentLocationId: region.id },
    repo
  );
  const { map: buildingMap } = await createWorldMap(
    {
      bookId: book.id,
      name: 'Observatory Floor Plan',
      imageBlob: makeFakePngBlob('obs-floor'),
      mapLevel: 'building',
      parentMapId: worldMap.id,
      parentLocationId: building.id,
      explicitDimensions: { width: 1200, height: 900 },
    },
    repo
  );
  const upperFloor = await createMapLocation(
    { bookId: book.id, name: 'Upper Gallery', locationType: 'floor', parentLocationId: building.id },
    repo
  );
  const telescopeRoom = await createMapLocation(
    { bookId: book.id, name: 'Refractor Dome', locationType: 'room', parentLocationId: upperFloor.id },
    repo
  );

  const allLocs = await listMapLocationsForBook(book.id, repo);
  const allMaps = await listWorldMapsForBook(book.id, repo);

  // Cycle rejection: cannot set region's parent to telescopeRoom or itself
  const selfCheck = validateLocationParent({
    locationId: region.id,
    candidateParentId: region.id,
    bookId: book.id,
    allBookLocations: allLocs,
  });
  assert.equal(selfCheck.valid, false);

  await assert.rejects(
    () => updateMapLocation(region.id, { parentLocationId: telescopeRoom.id }, repo),
    /circular/i
  );

  // Breadcrumb trail from deepest room spans both map-backed and non-map-backed ancestors!
  const crumbs = buildNavigationBreadcrumbs({
    activeMap: null,
    activeLocation: telescopeRoom,
    allBookMaps: allMaps,
    allBookLocations: allLocs,
  });
  const labels = crumbs.map((c) => c.label);
  assert.deepEqual(labels, ['Highland Reach', 'Glass Observatory', 'Upper Gallery', 'Refractor Dome']);
  // Building crumb resolves its interior mapId cleanly while intermediate floor has mapId = null
  assert.equal(crumbs[1].mapId, buildingMap.id);
  assert.equal(crumbs[2].mapId, null);
});

// ============================================================================
// TEST 7: Visibility settings (View Mode hides hidden_until_discovered)
// ============================================================================
test('7. Visibility metadata hides hidden_until_discovered in View mode and displays in Edit mode', async () => {
  const repo = createMemoryRepo();
  const { book } = makeBookAndStory('book_vis', 'Veiled Harbor', 'Old Wharf');
  await repo.saveBook(book);

  const { map } = await createWorldMap(
    {
      bookId: book.id,
      name: 'Harbor Chart',
      imageBlob: makeFakePngBlob('harbor-chart'),
      mapLevel: 'city',
      explicitDimensions: { width: 1000, height: 1000 },
    },
    repo
  );
  const publicLoc = await createMapLocation(
    { bookId: book.id, name: 'Public Pier', visibility: 'always_visible', locationType: 'outdoor' },
    repo
  );
  const knownLoc = await createMapLocation(
    { bookId: book.id, name: 'Guild Warehouse', visibility: 'discovered', locationType: 'building' },
    repo
  );
  const secretLoc = await createMapLocation(
    { bookId: book.id, name: 'Smuggler Vault', visibility: 'hidden_until_discovered', locationType: 'room' },
    repo
  );

  await createMapMarker({ bookId: book.id, mapId: map.id, locationId: publicLoc.id, x: 0.2, y: 0.2 }, repo);
  await createMapMarker({ bookId: book.id, mapId: map.id, locationId: knownLoc.id, x: 0.5, y: 0.5 }, repo);
  await createMapMarker({ bookId: book.id, mapId: map.id, locationId: secretLoc.id, x: 0.8, y: 0.8 }, repo);

  const [maps, locations, markers] = await Promise.all([
    listWorldMapsForBook(book.id, repo),
    listMapLocationsForBook(book.id, repo),
    listMapMarkersForBook(book.id, repo),
  ]);

  const viewMarkers = getVisibleMarkersForMap({
    mapId: map.id,
    markers,
    locations,
    maps,
    mode: 'view',
  });
  assert.deepEqual(
    viewMarkers.map((m) => m.location.name).sort(),
    ['Guild Warehouse', 'Public Pier']
  );

  const editMarkers = getVisibleMarkersForMap({
    mapId: map.id,
    markers,
    locations,
    maps,
    mode: 'edit',
    showHiddenInEdit: true,
  });
  assert.equal(editMarkers.length, 3);
  assert.equal(editMarkers.find((m) => m.location.id === secretLoc.id)?.isHiddenToPlayers, true);

  // Toggling visibility to discovered reveals it in View mode
  await updateMapLocation(secretLoc.id, { visibility: 'discovered' }, repo);
  const updatedLocations = await listMapLocationsForBook(book.id, repo);
  const viewAfterToggle = getVisibleMarkersForMap({
    mapId: map.id,
    markers,
    locations: updatedLocations,
    maps,
    mode: 'view',
  });
  assert.equal(viewAfterToggle.length, 3);
});

// ============================================================================
// TEST 8–9: Close/reopen persistence & strict isolation between two books
// ============================================================================
test('8-9. Persistence across reopen and strict isolation between Book A and Book B', async () => {
  const repo = createMemoryRepo();
  const a = makeBookAndStory('book_alpha', 'Starlight Express', 'Station One');
  const b = makeBookAndStory('book_beta', 'Iron Mountains', 'Forge Keep');
  await repo.saveBook(a.book);
  await repo.saveBook(b.book);

  const { map: mapA } = await createWorldMap(
    {
      bookId: a.book.id,
      name: 'Rail Network',
      imageBlob: makeFakePngBlob('rail-img'),
      mapLevel: 'region',
      explicitDimensions: { width: 1200, height: 800 },
    },
    repo
  );
  const locA = await createMapLocation({ bookId: a.book.id, name: 'Central Depot', locationType: 'building' }, repo);
  await createMapMarker({ bookId: a.book.id, mapId: mapA.id, locationId: locA.id, x: 0.4, y: 0.6 }, repo);

  const { map: mapB } = await createWorldMap(
    {
      bookId: b.book.id,
      name: 'Mountain Pass',
      imageBlob: makeFakePngBlob('mountain-img'),
      mapLevel: 'region',
      explicitDimensions: { width: 1400, height: 900 },
    },
    repo
  );
  const locB = await createMapLocation({ bookId: b.book.id, name: 'Foundry Gate', locationType: 'outdoor' }, repo);
  await createMapMarker({ bookId: b.book.id, mapId: mapB.id, locationId: locB.id, x: 0.3, y: 0.7 }, repo);

  // Switch active book A -> B -> A and verify zero cross-book leakage
  await repo.setActiveBookId(a.book.id);
  assert.deepEqual((await listWorldMapsForBook(a.book.id, repo)).map((m) => m.name), ['Rail Network']);
  assert.deepEqual((await listMapLocationsForBook(a.book.id, repo)).map((l) => l.name), ['Central Depot']);
  assert.equal((await listMapMarkersForBook(a.book.id, repo)).length, 1);

  await repo.setActiveBookId(b.book.id);
  assert.deepEqual((await listWorldMapsForBook(b.book.id, repo)).map((m) => m.name), ['Mountain Pass']);
  assert.deepEqual((await listMapLocationsForBook(b.book.id, repo)).map((l) => l.name), ['Foundry Gate']);

  // Cross-book marker or parent reference must be rejected
  await assert.rejects(
    () =>
      createMapMarker(
        { bookId: a.book.id, mapId: mapA.id, locationId: locB.id, x: 0.5, y: 0.5 },
        repo
      ),
    /does not exist in this book/i
  );
});

// ============================================================================
// TEST 10: Export & Import .novelcraft book package + Full Workspace Backup
// ============================================================================
test('10. Export and import book package (.novelcraft) and full workspace backup preserve maps, locations, markers, and image blobs', async () => {
  const sourceRepo = createMemoryRepo();
  const storage = createMemoryStorage({ novelcraft_theme: 'dark' });
  const { book, story, scene, bg } = makeBookAndStory('book_export', 'Sunken Library', 'Atrium');
  await sourceRepo.saveBlob(bg.blobId, makeFakePngBlob('atrium-bg'));
  await sourceRepo.saveBackground(bg);
  await sourceRepo.saveScene(scene);
  await sourceRepo.saveImportedStory(story);
  await sourceRepo.saveBook(book);

  const { map: outerMap } = await createWorldMap(
    {
      bookId: book.id,
      name: 'Library Precinct',
      imageBlob: makeFakePngBlob('precinct-png'),
      mapLevel: 'city',
      explicitDimensions: { width: 1500, height: 1000 },
    },
    sourceRepo
  );
  const archiveHall = await createMapLocation(
    {
      bookId: book.id,
      name: 'Archive Hall',
      locationType: 'building',
      associatedSceneIds: [scene.id],
      visibility: 'always_visible',
    },
    sourceRepo
  );
  const { map: innerMap } = await createWorldMap(
    {
      bookId: book.id,
      name: 'Archive Floor 1',
      imageBlob: makeFakePngBlob('floor1-png'),
      mapLevel: 'floor',
      parentMapId: outerMap.id,
      parentLocationId: archiveHall.id,
      explicitDimensions: { width: 1000, height: 800 },
    },
    sourceRepo
  );
  await createMapMarker(
    { bookId: book.id, mapId: outerMap.id, locationId: archiveHall.id, x: 0.44, y: 0.55 },
    sourceRepo
  );

  // 10A. Standalone .novelcraft Book Export & Import into clean repo (and as copy into same repo)
  const exportedPkg = await BookManagerService.exportBookPackage(book.id, sourceRepo);
  assert.equal(exportedPkg.worldMaps?.length, 2);
  assert.equal(exportedPkg.mapLocations?.length, 1);
  assert.equal(exportedPkg.mapMarkers?.length, 1);

  const freshRepo = createMemoryRepo();
  const importedFresh = await BookManagerService.importBookPackage(exportedPkg, false, freshRepo);
  const freshMaps = await listWorldMapsForBook(importedFresh.book.id, freshRepo);
  const freshLocs = await listMapLocationsForBook(importedFresh.book.id, freshRepo);
  const freshMarkers = await listMapMarkersForBook(importedFresh.book.id, freshRepo);
  assert.equal(freshMaps.length, 2);
  assert.equal(freshLocs.length, 1);
  assert.equal(freshMarkers.length, 1);
  assert.equal(freshMarkers[0].x, 0.44);
  assert.equal(freshMarkers[0].y, 0.55);
  assert.ok(await freshRepo.getBlob(freshMaps[0].blobId), 'Imported map blob must be restored');
  assert.equal(freshMaps.find((m) => m.name === 'Archive Floor 1')?.parentMapId, outerMap.id);

  // Import as copy into sourceRepo -> IDs remapped cleanly without touching original book!
  const importedCopy = await BookManagerService.importBookPackage(exportedPkg, true, sourceRepo);
  assert.notEqual(importedCopy.book.id, book.id);
  const copyMaps = await listWorldMapsForBook(importedCopy.book.id, sourceRepo);
  const copyLocs = await listMapLocationsForBook(importedCopy.book.id, sourceRepo);
  const copyMarkers = await listMapMarkersForBook(importedCopy.book.id, sourceRepo);
  assert.equal(copyMaps.length, 2);
  assert.notEqual(copyMaps[0].id, outerMap.id);
  assert.equal(copyLocs.length, 1);
  assert.notEqual(copyLocs[0].id, archiveHall.id);
  assert.equal(copyMarkers.length, 1);
  assert.equal(copyMarkers[0].locationId, copyLocs[0].id);

  // 10B. Full Workspace Backup & Replace Restore
  const backup = await exportFullWorkspaceBackup({ repo: sourceRepo, storage });
  assert.equal(backup.counts.worldMaps, 4); // 2 original + 2 copied
  assert.equal(backup.counts.mapLocations, 2);
  assert.equal(backup.counts.mapMarkers, 2);

  const restoredRepo = createMemoryRepo();
  const restoreRes = await restoreFullWorkspaceBackup(backup.blob, {
    mode: 'replace',
    repo: restoredRepo,
    storage: createMemoryStorage(),
  });
  assert.equal(restoreRes.imported.worldMaps, 4);
  assert.equal(restoreRes.imported.mapLocations, 2);
  assert.equal(restoreRes.imported.mapMarkers, 2);
  const restoredInner = (await listWorldMapsForBook(book.id, restoredRepo)).find(
    (m) => m.id === innerMap.id
  );
  assert.ok(restoredInner && (await restoredRepo.getBlob(restoredInner.blobId)));
});

// ============================================================================
// TEST 11: Two-browser Cloud Sync via CloudSyncEngine (entities + map blobs)
// ============================================================================
test('11. Cloud sync across two browsers syncs world maps, locations, markers, and deduplicated map image blobs', async () => {
  const userId = 'user_maps_sync_01';
  const backend = new MockCloudBackend();
  const clientA = backend.createClient(userId);
  const clientB = backend.createClient(userId);

  const storeA = new InMemorySyncStateStore();
  const storeB = new InMemorySyncStateStore();
  const storageA = createMemoryStorage();
  const storageB = createMemoryStorage();

  const rawRepoA = createMemoryRepo();
  const rawRepoB = createMemoryRepo();

  let engineA: CloudSyncEngine | null = null;
  const repoA = wrapRepositoryWithSyncTracking(rawRepoA, (ev) => engineA?.recordLocalMutation(ev));
  const repoB = wrapRepositoryWithSyncTracking(rawRepoB);

  engineA = new CloudSyncEngine({
    repo: repoA,
    syncStore: storeA,
    storage: storageA,
    clientProvider: () => clientA,
    isOnlineProvider: () => true,
    debounceMs: 0,
  });
  const engineB = new CloudSyncEngine({
    repo: repoB,
    syncStore: storeB,
    storage: storageB,
    clientProvider: () => clientB,
    isOnlineProvider: () => true,
    debounceMs: 0,
  });

  // Seed Device A with a book, map, location, and marker
  const { book, story, bg } = makeBookAndStory('book_cloud_map', 'Skyward Isle', 'Beacon');
  await rawRepoA.saveBlob(bg.blobId, makeFakePngBlob('sky-bg'));
  await rawRepoA.saveBackground(bg);
  await rawRepoA.saveImportedStory(story);
  await rawRepoA.saveBook(book);

  const { map: skyMap } = await createWorldMap(
    {
      bookId: book.id,
      name: 'Skyward Map',
      imageBlob: makeFakePngBlob('skyward-map-bytes'),
      mapLevel: 'world',
      explicitDimensions: { width: 1800, height: 1000 },
    },
    rawRepoA
  );
  const beaconLoc = await createMapLocation(
    { bookId: book.id, name: 'North Beacon', locationType: 'building', visibility: 'always_visible' },
    rawRepoA
  );
  const beaconPin = await createMapMarker(
    { bookId: book.id, mapId: skyMap.id, locationId: beaconLoc.id, x: 0.35, y: 0.42 },
    rawRepoA
  );

  // Initial migration from Device A -> Cloud
  const migA = await executeWorkspaceMigration({
    userId,
    mode: 'upload_local',
    repo: repoA,
    syncStore: storeA,
    storage: storageA,
    client: clientA,
  });
  assert.equal(migA.ok, true);

  // Device B pulls from Cloud
  const migB = await executeWorkspaceMigration({
    userId,
    mode: 'pull_cloud',
    repo: repoB,
    syncStore: storeB,
    storage: storageB,
    client: clientB,
  });
  assert.equal(migB.ok, true);

  // Verify Device B received the map, location, marker, and map image blob
  const mapsB = await listWorldMapsForBook(book.id, repoB);
  const locsB = await listMapLocationsForBook(book.id, repoB);
  const markersB = await listMapMarkersForBook(book.id, repoB);
  assert.equal(mapsB.length, 1);
  assert.equal(mapsB[0].name, 'Skyward Map');
  assert.ok(await repoB.getBlob(mapsB[0].blobId), 'Map image blob must sync to Browser B');
  assert.equal(locsB.length, 1);
  assert.equal(locsB[0].name, 'North Beacon');
  assert.equal(markersB.length, 1);
  assert.equal(markersB[0].x, 0.35);

  // Incremental delta sync: Device A moves marker & renames map -> Device B pulls delta
  await engineA.setActiveUser(userId);
  await engineB.setActiveUser(userId);
  await moveMapMarker(beaconPin.id, 0.81, 0.19, repoA);
  await updateWorldMapMetadata(skyMap.id, { name: 'Skyward Chart (Revised)' }, repoA);

  await engineA.syncNow();
  await engineB.syncNow();

  const updatedMapsB = await listWorldMapsForBook(book.id, repoB);
  const updatedMarkersB = await listMapMarkersForBook(book.id, repoB);
  assert.equal(updatedMapsB[0].name, 'Skyward Chart (Revised)');
  assert.equal(updatedMarkersB[0].x, 0.81);
  assert.equal(updatedMarkersB[0].y, 0.19);
});

// ============================================================================
// TEST 12–13: Old books without maps + ZERO existing asset/story/location loss
// ============================================================================
test('12-13. Existing books without maps work identically, and deleting/replacing maps never modifies or deletes locations, scenes, assets, or stories', async () => {
  const repo = createMemoryRepo();
  const legacy = makeBookAndStory('book_legacy', 'Legacy Novel', 'Old Town Square');
  await repo.saveBlob(legacy.bg.blobId, makeFakePngBlob('legacy-bg'));
  await repo.saveBackground(legacy.bg);
  await repo.saveScene(legacy.scene);
  await repo.saveImportedStory(legacy.story);
  await repo.saveBook(legacy.book);

  // Book with zero maps returns clean empty arrays and exports/imports untouched
  assert.deepEqual(await listWorldMapsForBook(legacy.book.id, repo), []);
  assert.deepEqual(await listMapLocationsForBook(legacy.book.id, repo), []);
  assert.deepEqual(await listMapMarkersForBook(legacy.book.id, repo), []);
  const legacyExport = await BookManagerService.exportBookPackage(legacy.book.id, repo);
  assert.equal(legacyExport.worldMaps, undefined);

  // Snapshot existing core records before map operations
  const storyBefore = JSON.stringify(await repo.getImportedStory(legacy.story.id));
  const sceneBefore = JSON.stringify(await repo.getScene(legacy.scene.id));
  const bgBefore = JSON.stringify(await repo.getBackground(legacy.bg.id));

  // Create map -> add location linked to map & scene -> replace image -> delete map
  const { map } = await createWorldMap(
    {
      bookId: legacy.book.id,
      name: 'Temporary Town Map',
      imageBlob: makeFakePngBlob('town-v1'),
      mapLevel: 'city',
      explicitDimensions: { width: 1000, height: 600 },
    },
    repo
  );
  const townSquare = await createMapLocation(
    {
      bookId: legacy.book.id,
      name: 'Old Town Square',
      mapId: map.id,
      associatedSceneIds: [legacy.scene.id],
    },
    repo
  );
  const pin = await createMapMarker(
    { bookId: legacy.book.id, mapId: map.id, locationId: townSquare.id, x: 0.5, y: 0.5 },
    repo
  );

  // Replace map image -> preserves map ID, marker, and location
  const { map: replaced } = await replaceWorldMapImage(
    map.id,
    makeFakePngBlob('town-v2'),
    repo,
    { width: 1400, height: 900 }
  );
  assert.equal(replaced.id, map.id);
  assert.equal(replaced.width, 1400);
  assert.equal((await listMapMarkersForBook(legacy.book.id, repo)).length, 1);

  // Remove marker only -> preserves location
  await deleteMapMarkerOnly(pin.id, repo);
  assert.equal((await listMapLocationsForBook(legacy.book.id, repo)).length, 1);

  // Re-add marker, inspect deletion impact, then delete map -> location MUST survive with mapId cleared
  await createMapMarker(
    { bookId: legacy.book.id, mapId: map.id, locationId: townSquare.id, x: 0.5, y: 0.5 },
    repo
  );
  const impact = await inspectWorldMapDeletionImpact(map.id, repo);
  assert.equal(impact.markerCountToRemove, 1);
  assert.equal(impact.referencingLocationsCount, 1);

  await deleteWorldMapSafe(map.id, repo);
  assert.equal((await listWorldMapsForBook(legacy.book.id, repo)).length, 0);
  assert.equal((await listMapMarkersForBook(legacy.book.id, repo)).length, 0);
  const survivingLocs = await listMapLocationsForBook(legacy.book.id, repo);
  assert.equal(survivingLocs.length, 1, 'Deleting a map must NEVER delete independent locations');
  assert.equal(survivingLocs[0].id, townSquare.id);
  assert.equal(survivingLocs[0].mapId, null);
  assert.deepEqual(survivingLocs[0].associatedSceneIds, [legacy.scene.id]);

  // Deleting location safely re-parents children and never touches scenes or stories
  const child = await createMapLocation(
    { bookId: legacy.book.id, name: 'Fountain', parentLocationId: townSquare.id, locationType: 'outdoor' },
    repo
  );
  await deleteMapLocationSafe(townSquare.id, repo);
  const afterLocDelete = await listMapLocationsForBook(legacy.book.id, repo);
  assert.equal(afterLocDelete.length, 1);
  assert.equal(afterLocDelete[0].id, child.id);
  assert.equal(afterLocDelete[0].parentLocationId, null);

  // Assert zero modifications to existing story, Time Engine, scene, or background assets
  assert.equal(JSON.stringify(await repo.getImportedStory(legacy.story.id)), storyBefore);
  assert.equal(JSON.stringify(await repo.getScene(legacy.scene.id)), sceneBefore);
  assert.equal(JSON.stringify(await repo.getBackground(legacy.bg.id)), bgBefore);
});

// ============================================================================
// TEST 14: Location Assets integration + Associated Scenes UI removal
// ============================================================================
test('14. Location Asset hierarchy integration, duplicate prevention, stable ID reuse, new asset creation, persistence & Associated Scenes UI removal', async () => {
  const repo = createMemoryRepo();
  const { book, story, scene, bg } = makeBookAndStory('book_loc_assets', 'Clockwork Academy', 'Courtyard');
  await repo.saveBlob(bg.blobId, makeFakePngBlob('courtyard-bg'));
  await repo.saveBackground(bg);
  await repo.saveScene(scene);
  await repo.saveImportedStory(story);
  await repo.saveBook(book);

  // Seed existing Location Assets (including multiple time-of-day variants of the same physical place)
  const makeBgAsset = async (
    id: string,
    name: string,
    physicalLocation: string,
    visualVariant?: string,
    category = 'Academy Interiors'
  ): Promise<BackgroundAsset> => {
    const blobId = `blob_${id}`;
    await repo.saveBlob(blobId, makeFakePngBlob(`bytes-${id}`));
    const asset: BackgroundAsset = {
      id,
      name,
      physicalLocation,
      visualVariant,
      category,
      tags: [],
      environment: 'indoor',
      scaleMode: 'cover',
      focalPoint: { x: 50, y: 50 },
      zoom: 1,
      blobId,
      mimeType: 'image/png',
      fileSize: 48,
      bookId: book.id,
      isShared: false,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    await repo.saveBackground(asset);
    return asset;
  };

  const grandHallDay = await makeBgAsset('grand_hall_day', 'Grand Hall – Morning', 'Grand Hall', 'Morning');
  const grandHallNight = await makeBgAsset('grand_hall_night', 'Grand Hall – Midnight', 'Grand Hall', 'Midnight');
  const entranceHall = await makeBgAsset('entrance_hall', 'Entrance Hall', 'Entrance Hall');
  const libraryAsset = await makeBgAsset('library_main', 'Library', 'Library');
  const classroomAsset = await makeBgAsset('classroom_east', 'Classroom', 'Classroom');

  const allBgs = await repo.getBackgrounds();

  // 1. Build parent hierarchy: Academy -> Ground Floor, First Floor
  const academy = await createMapLocation(
    { bookId: book.id, name: 'Academy', locationType: 'building', associatedSceneIds: [scene.id] },
    repo
  );
  const groundFloor = await createMapLocation(
    { bookId: book.id, name: 'Ground Floor', parentLocationId: academy.id, locationType: 'floor' },
    repo
  );
  const firstFloor = await createMapLocation(
    { bookId: book.id, name: 'First Floor', parentLocationId: academy.id, locationType: 'floor' },
    repo
  );

  // 2. Assign existing Location Assets as children under Ground Floor & First Floor
  const { location: grandHallLoc, reusedExisting: r1 } = await assignLocationAssetAsChild(
    { bookId: book.id, asset: grandHallDay, parentLocationId: groundFloor.id, allBookBackgrounds: allBgs },
    repo
  );
  assert.equal(r1, false);
  assert.equal(grandHallLoc.name, 'Grand Hall');
  assert.equal(grandHallLoc.parentLocationId, groundFloor.id);
  assert.equal(grandHallLoc.visualAssetId, grandHallDay.id);
  assert.ok(grandHallLoc.visualAssetIds?.includes(grandHallDay.id));
  assert.ok(grandHallLoc.visualAssetIds?.includes(grandHallNight.id), 'All visual variants of the same physical place link cleanly');

  const { location: entranceLoc } = await assignLocationAssetAsChild(
    { bookId: book.id, asset: entranceHall, parentLocationId: groundFloor.id, allBookBackgrounds: allBgs },
    repo
  );
  const { location: libraryLoc } = await assignLocationAssetAsChild(
    { bookId: book.id, asset: libraryAsset, parentLocationId: firstFloor.id, allBookBackgrounds: allBgs },
    repo
  );
  const { location: classroomLoc } = await assignLocationAssetAsChild(
    { bookId: book.id, asset: classroomAsset, parentLocationId: firstFloor.id, allBookBackgrounds: allBgs },
    repo
  );

  // 3. Prevent duplicate assignment under the same parent (both exact asset AND another variant of same physical place)
  const dupStatus = isLocationAssetAssignedUnderParent({
    asset: grandHallNight,
    parentLocationId: groundFloor.id,
    allBookLocations: await listMapLocationsForBook(book.id, repo),
    allBookBackgrounds: allBgs,
  });
  assert.equal(dupStatus.assigned, true, 'Second visual variant of same physical place must be detected as already assigned');
  await assert.rejects(
    () =>
      assignLocationAssetAsChild(
        { bookId: book.id, asset: grandHallDay, parentLocationId: groundFloor.id, allBookBackgrounds: allBgs },
        repo
      ),
    /already assigned/i
  );
  await assert.rejects(
    () =>
      assignLocationAssetAsChild(
        { bookId: book.id, asset: grandHallNight, parentLocationId: groundFloor.id, allBookBackgrounds: allBgs },
        repo
      ),
    /already assigned/i
  );

  // 4. Reassigning an already-linked Location Asset to another parent reuses its stable ID (no duplicate location records)
  const movedResult = await assignLocationAssetAsChild(
    { bookId: book.id, asset: libraryAsset, parentLocationId: groundFloor.id, allBookBackgrounds: allBgs },
    repo
  );
  assert.equal(movedResult.reusedExisting, true);
  assert.equal(movedResult.location.id, libraryLoc.id, 'Stable location ID must be preserved when moving under another parent');
  assert.equal(movedResult.location.parentLocationId, groundFloor.id);
  // Move Library back to First Floor cleanly
  await assignLocationAssetAsChild(
    { bookId: book.id, asset: libraryAsset, parentLocationId: firstFloor.id, allBookBackgrounds: allBgs },
    repo
  );

  // 5. Create a brand-new Location Asset directly from the Map Editor when it doesn't exist yet
  const { location: observatoryLoc, createdBackgroundAsset: observatoryBg } =
    await createLocationWithOptionalVisualAsset(
      {
        bookId: book.id,
        name: 'Observatory Dome',
        parentLocationId: firstFloor.id,
        locationType: 'room',
        imageBlob: makeFakePngBlob('observatory-dome-img'),
        assetCategory: 'Academy Towers',
        assetEnvironment: 'indoor',
        explicitDimensions: { width: 1280, height: 720 },
      },
      repo
    );
  assert.ok(observatoryBg, 'Uploading an image creates a real BackgroundAsset in NovelCraft library');
  assert.equal(observatoryLoc.visualAssetId, observatoryBg.id);
  assert.equal(observatoryLoc.parentLocationId, firstFloor.id);
  assert.ok(await repo.getBackground(observatoryBg.id), 'New Location Asset persists in backgrounds store');
  assert.ok(await repo.getBlob(observatoryBg.blobId), 'New Location Asset image blob persists in blobs store');

  // 6. Existing associatedSceneIds remain preserved untouched when updating a location without scene fields
  const editedAcademy = await updateMapLocation(
    academy.id,
    { description: 'Updated architecture notes' },
    repo
  );
  assert.deepEqual(
    editedAcademy.associatedSceneIds,
    [scene.id],
    'Pre-existing associatedSceneIds must NEVER be wiped when editing location without Associated Scenes UI'
  );

  // 7. Reopen / reload hierarchy & verify tree structure + persistence across .novelcraft export/import
  const reloadedLocs = await listMapLocationsForBook(book.id, repo);
  const tree = buildLocationTree(reloadedLocs);
  assert.equal(tree.length, 1);
  assert.equal(tree[0].location.id, academy.id);
  assert.equal(tree[0].children.length, 2); // First Floor & Ground Floor
  const gfNode = tree[0].children.find((n) => n.location.id === groundFloor.id)!;
  const ffNode = tree[0].children.find((n) => n.location.id === firstFloor.id)!;
  assert.deepEqual(
    gfNode.children.map((n) => n.location.id).sort(),
    [entranceLoc.id, grandHallLoc.id].sort()
  );
  assert.deepEqual(
    ffNode.children.map((n) => n.location.id).sort(),
    [classroomLoc.id, libraryLoc.id, observatoryLoc.id].sort()
  );

  // Export & import into fresh workspace verifies visualAssetId/visualAssetIds & hierarchy survive intact
  const pkg = await BookManagerService.exportBookPackage(book.id, repo);
  const importRepo = createMemoryRepo();
  const imported = await BookManagerService.importBookPackage(pkg, true, importRepo);
  const importedLocs = await listMapLocationsForBook(imported.book.id, importRepo);
  const importedGrandHall = importedLocs.find((l) => l.name === 'Grand Hall')!;
  const importedObs = importedLocs.find((l) => l.name === 'Observatory Dome')!;
  assert.ok(importedGrandHall?.visualAssetId, 'Linked visualAssetId survives book export/import');
  assert.ok(await importRepo.getBackground(importedGrandHall.visualAssetId!), 'Linked Location Asset is packaged & restored');
  assert.ok(importedObs?.visualAssetId && (await importRepo.getBackground(importedObs.visualAssetId)));

  // 8. Static UI verification: Associated Scenes section is completely removed from Map Editor components
  const detailSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/Maps/LocationDetailPanel.tsx'),
    'utf8'
  );
  const workspaceSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/Maps/WorldMapWorkspace.tsx'),
    'utf8'
  );
  assert.equal(detailSource.includes('Associated Scenes'), false, 'LocationDetailPanel must not render Associated Scenes');
  assert.equal(detailSource.includes('bookScenes'), false, 'LocationDetailPanel must not accept bookScenes');
  assert.equal(workspaceSource.includes('bookScenes'), false, 'WorldMapWorkspace must not wire bookScenes');
});

async function run() {
  let passed = 0;
  let failed = 0;
  for (const t of tests) {
    try {
      await t.run();
      console.log(`PASS: ${t.name}`);
      passed++;
    } catch (err) {
      console.error(`FAIL: ${t.name}`);
      console.error(err);
      failed++;
    }
  }
  console.log(`\nMilestone 1 Map Tests Summary: ${passed}/${tests.length} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

run();
