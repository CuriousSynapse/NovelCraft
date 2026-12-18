import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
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
  PlannedEventRecord,
  SceneConfig,
  WorldMapRecord,
} from '../src/types/vn';
import type { IAssetRepository } from '../src/services/storage/assetRepository';
import {
  createMapLocation,
  createMapMarker,
  createWorldMap,
  getVisibleMarkersForMap,
  listMapLocationsForBook,
  listWorldMapsForBook,
} from '../src/services/worldMapService';
import {
  PLAYER_MAP_CHARACTER_ID,
  buildWorldMapPromptContext,
  cleanupWorldMapStateOnLocationDelete,
  clearCharacterMapPositionOnBook,
  deleteMapConnectionOnBook,
  discoverLocationOnBook,
  findRoutesBetweenLocations,
  getCharacterMapOccupancySummary,
  getUpcomingPlannedEventsByLocation,
  getVisibleCharactersAtLocation,
  isLocationVisibleToPlayer,
  mergeBookWorldMapStates,
  normalizeBookWorldMapState,
  resolveCurrentMapLocationForBook,
  resolvePlannedEventMapLocation,
  setCharacterMapPositionOnBook,
  setLocationDiscoveryOnBook,
  syncCharacterPositionsFromValidatedTurn,
  upsertMapConnectionOnBook,
  validateMapConnection,
  validateRouteContinuity,
} from '../src/services/worldMapGameplayService';
import {
  buildBookLocationDirectory,
  formatExplicitLocationTransitionPromptDirective,
} from '../src/services/locationNavigationService';
import { upsertPlannedEventOnBook } from '../src/services/plannedEventsService';
import { BookManagerService } from '../src/services/bookManager';
import {
  exportFullWorkspaceBackup,
  restoreFullWorkspaceBackup,
  type LocalStorageLike,
} from '../src/services/workspaceBackupService';
import {
  commitPreparedStoryTurn,
  type PreparedStoryCommitContext,
} from '../src/services/storyProgressionController';
import { ensureStoryMemoryInitialized } from '../src/services/storyMemoryService';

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
  const blobs = new Map<string, Blob>();
  const settings = new Map<string, any>();

  const repo: Partial<IAssetRepository> = {
    async saveBlob(id, blob) {
      blobs.set(id, blob);
    },
    async getBlob(id) {
      return blobs.get(id) ?? null;
    },
    async getBlobUrl(id) {
      return blobs.has(id) ? `blob:mock/${id}` : null;
    },
    async deleteBlob(id) {
      blobs.delete(id);
    },
    async getAllBlobIds() {
      return Array.from(blobs.keys());
    },
    async saveBackground(bg) {
      backgrounds.set(bg.id, structuredClone(bg));
    },
    async getBackgrounds() {
      return Array.from(backgrounds.values()).map((x) => structuredClone(x));
    },
    async getBackground(id) {
      const x = backgrounds.get(id);
      return x ? structuredClone(x) : null;
    },
    async deleteBackground(id) {
      backgrounds.delete(id);
    },
    async saveCharacter(c) {
      characters.set(c.id, structuredClone(c));
    },
    async getCharacters() {
      return Array.from(characters.values()).map((x) => structuredClone(x));
    },
    async getCharacter(id) {
      const x = characters.get(id);
      return x ? structuredClone(x) : null;
    },
    async deleteCharacter(id) {
      characters.delete(id);
    },
    async saveScene(s) {
      scenes.set(s.id, structuredClone(s));
    },
    async getScenes() {
      return Array.from(scenes.values()).map((x) => structuredClone(x));
    },
    async getScene(id) {
      const x = scenes.get(id);
      return x ? structuredClone(x) : null;
    },
    async deleteScene(id) {
      scenes.delete(id);
    },
    async saveImportedStory(s) {
      stories.set(s.id, structuredClone(s));
    },
    async getImportedStories() {
      return Array.from(stories.values()).map((x) => structuredClone(x));
    },
    async getImportedStory(id) {
      const x = stories.get(id);
      return x ? structuredClone(x) : null;
    },
    async deleteImportedStory(id) {
      stories.delete(id);
    },
    async saveBook(b) {
      books.set(b.id, structuredClone(b));
    },
    async getBooks() {
      return Array.from(books.values()).map((x) => structuredClone(x));
    },
    async getBook(id) {
      const x = books.get(id);
      return x ? structuredClone(x) : null;
    },
    async deleteBook(id) {
      books.delete(id);
    },
    async saveImportedSource(s) {
      sources.set(s.id, structuredClone(s));
    },
    async getImportedSources() {
      return Array.from(sources.values()).map((x) => structuredClone(x));
    },
    async getImportedSource(id) {
      const x = sources.get(id);
      return x ? structuredClone(x) : null;
    },
    async deleteImportedSource(id) {
      sources.delete(id);
    },
    async saveSetting(key, value) {
      settings.set(key, structuredClone(value));
    },
    async getSetting<T = any>(key: string): Promise<T | null> {
      return settings.has(key) ? (structuredClone(settings.get(key)) as T) : null;
    },
    async getAllSettings() {
      return Array.from(settings.entries()).map(([key, value]) => ({
        key,
        value: structuredClone(value),
      }));
    },
    async deleteSetting(key) {
      settings.delete(key);
    },
    async saveDiaryEntry(entry) {
      diaryEntries.set(entry.id, structuredClone(entry));
    },
    async getDiaryEntries() {
      return Array.from(diaryEntries.values()).map((x) => structuredClone(x));
    },
    async deleteDiaryEntry(id) {
      diaryEntries.delete(id);
    },
    async saveCustomFont(font) {
      customFonts.set(font.id, structuredClone(font));
    },
    async getCustomFonts() {
      return Array.from(customFonts.values()).map((x) => structuredClone(x));
    },
    async deleteCustomFont(id) {
      customFonts.delete(id);
    },
    async saveInteraction(inter) {
      interactions.set(inter.id, structuredClone(inter));
    },
    async getInteractions() {
      return Array.from(interactions.values()).map((x) => structuredClone(x));
    },
    async getInteraction(id) {
      const x = interactions.get(id);
      return x ? structuredClone(x) : null;
    },
    async deleteInteraction(id) {
      interactions.delete(id);
    },
    async saveWorldMap(map) {
      worldMaps.set(map.id, structuredClone(map));
    },
    async getWorldMaps() {
      return Array.from(worldMaps.values()).map((x) => structuredClone(x));
    },
    async getWorldMap(id) {
      const x = worldMaps.get(id);
      return x ? structuredClone(x) : null;
    },
    async deleteWorldMap(id) {
      worldMaps.delete(id);
    },
    async saveMapLocation(loc) {
      mapLocations.set(loc.id, structuredClone(loc));
    },
    async getMapLocations() {
      return Array.from(mapLocations.values()).map((x) => structuredClone(x));
    },
    async getMapLocation(id) {
      const x = mapLocations.get(id);
      return x ? structuredClone(x) : null;
    },
    async deleteMapLocation(id) {
      mapLocations.delete(id);
    },
    async saveMapMarker(marker) {
      mapMarkers.set(marker.id, structuredClone(marker));
    },
    async getMapMarkers() {
      return Array.from(mapMarkers.values()).map((x) => structuredClone(x));
    },
    async getMapMarker(id) {
      const x = mapMarkers.get(id);
      return x ? structuredClone(x) : null;
    },
    async deleteMapMarker(id) {
      mapMarkers.delete(id);
    },
  };
  return repo as IAssetRepository;
}

function makeFakePngBlob(): Blob {
  // Minimal valid 1x1 PNG bytes
  const bytes = new Uint8Array([
    137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0,
    0, 0, 31, 21, 196, 137, 0, 0, 0, 10, 73, 68, 65, 84, 120, 156, 99, 0, 1, 0, 0, 5, 0, 1, 13, 10,
    45, 180, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
  ]);
  return new Blob([bytes], { type: 'image/png' });
}

function makeBaseBook(id: string, title: string, storyId: string): BookRecord {
  const now = 1700000000000;
  return {
    id,
    title,
    description: 'Original fictional setting for map integration tests',
    genre: 'Fiction',
    universe: 'Original',
    status: 'in_progress',
    activeStoryId: storyId,
    backgroundIds: ['bg_harbor', 'bg_lighthouse', 'bg_vault'],
    characterIds: ['char_aria', 'char_bram', 'char_corin'],
    sceneIds: [],
    createdAt: now,
    updatedAt: now,
    lastPlayedAt: now,
    playerCharacterProfile: {
      name: 'Kael',
      identity: 'Cartographer',
    } as any,
    timeEngine: {
      bookId: id,
      currentDate: '1894-10-14',
      currentTime: '14:00',
      timeOfDay: 'afternoon',
      timelineStatus: 'confirmed',
      lastUpdatedBy: 'user',
      timelineHistory: [],
    },
  };
}

function makeBaseStory(storyId: string, title: string): ImportedStoryRecord {
  const now = 1700000000000;
  return {
    id: storyId,
    title,
    createdAt: now,
    updatedAt: now,
    transcriptFileName: 'test.json',
    originalTranscriptJson: '{}',
    parsedMessages: [],
    hasStoryBible: false,
    originalStoryBibleText: '',
    editedStoryBibleText: '',
    editableSummary: '',
    extractedContinuityRules: [],
    extractedCharacterProfiles: [],
    detectedCharacters: [],
    potentialConflicts: [],
    continuationPoint: {
      lastSpeaker: 'Narrator',
      lastDialogue: 'The harbor bell tolls.',
      backgroundId: 'bg_harbor',
      characters: [],
    },
  };
}

function makeFixtures(bookId = 'book_port_valen') {
  const backgrounds: BackgroundAsset[] = [
    {
      id: 'bg_harbor',
      name: 'Harbor Promenade',
      blobId: 'blob_bg_harbor',
      category: 'City',
      tags: [],
      scaleMode: 'cover',
      focalPoint: { x: 50, y: 50 },
      zoom: 1,
      width: 1280,
      height: 720,
      mimeType: 'image/png',
      fileSize: 68,
      bookId,
      createdAt: 1,
      updatedAt: 1,
    },
    {
      id: 'bg_lighthouse',
      name: 'Old Lighthouse',
      blobId: 'blob_bg_lighthouse',
      category: 'Coast',
      tags: [],
      scaleMode: 'cover',
      focalPoint: { x: 50, y: 50 },
      zoom: 1,
      width: 1280,
      height: 720,
      mimeType: 'image/png',
      fileSize: 68,
      bookId,
      createdAt: 1,
      updatedAt: 1,
    },
    {
      id: 'bg_vault',
      name: 'Smuggler Vault',
      blobId: 'blob_bg_vault',
      category: 'Secret',
      tags: [],
      scaleMode: 'cover',
      focalPoint: { x: 50, y: 50 },
      zoom: 1,
      width: 1280,
      height: 720,
      mimeType: 'image/png',
      fileSize: 68,
      bookId,
      createdAt: 1,
      updatedAt: 1,
    },
  ];
  const characters: CharacterAsset[] = [
    {
      id: 'char_aria',
      name: 'Aria Vance',
      expressions: {},
      defaultExpression: 'neutral',
      defaultPosition: 'center',
      defaultScale: 1,
      bookId,
      createdAt: 1,
      updatedAt: 1,
    },
    {
      id: 'char_bram',
      name: 'Bram Holt',
      expressions: {},
      defaultExpression: 'neutral',
      defaultPosition: 'center',
      defaultScale: 1,
      bookId,
      createdAt: 1,
      updatedAt: 1,
    },
    {
      id: 'char_corin',
      name: 'Corin Vale',
      expressions: {},
      defaultExpression: 'neutral',
      defaultPosition: 'center',
      defaultScale: 1,
      bookId,
      createdAt: 1,
      updatedAt: 1,
    },
  ];
  return { backgrounds, characters };
}

async function seedWorldHierarchy(repo: IAssetRepository, book: BookRecord) {
  const { map: cityMap } = await createWorldMap(
    {
      bookId: book.id,
      name: 'Port Valen Overview',
      mapLevel: 'city',
      imageBlob: makeFakePngBlob(),
    },
    repo
  );
  const { map: lighthouseMap } = await createWorldMap(
    {
      bookId: book.id,
      name: 'Lighthouse Floor Plan',
      mapLevel: 'floor',
      parentMapId: cityMap.id,
      imageBlob: makeFakePngBlob(),
    },
    repo
  );

  const harbor = await createMapLocation(
    {
      bookId: book.id,
      name: 'Harbor Promenade',
      locationType: 'outdoor',
      visualAssetId: 'bg_harbor',
      visibility: 'always_visible',
    },
    repo
  );
  const market = await createMapLocation(
    {
      bookId: book.id,
      name: 'Clockwork Market',
      locationType: 'city',
      visibility: 'always_visible',
    },
    repo
  );
  const lighthouse = await createMapLocation(
    {
      bookId: book.id,
      name: 'Old Lighthouse',
      locationType: 'building',
      mapId: lighthouseMap.id,
      visualAssetId: 'bg_lighthouse',
      visibility: 'always_visible',
    },
    repo
  );
  const lanternRoom = await createMapLocation(
    {
      bookId: book.id,
      name: 'Lantern Room',
      locationType: 'room',
      parentLocationId: lighthouse.id,
      visibility: 'always_visible',
    },
    repo
  );
  const secretCove = await createMapLocation(
    {
      bookId: book.id,
      name: 'Secret Sea Cave',
      locationType: 'outdoor',
      visibility: 'hidden_until_discovered',
    },
    repo
  );
  const smugglerVault = await createMapLocation(
    {
      bookId: book.id,
      name: 'Smuggler Vault',
      locationType: 'room',
      parentLocationId: secretCove.id,
      visualAssetId: 'bg_vault',
      // Marked always_visible on its own, MUST still be hidden because parent secretCove is undiscovered!
      visibility: 'always_visible',
    },
    repo
  );

  const harborMarker = await createMapMarker(
    { bookId: book.id, mapId: cityMap.id, locationId: harbor.id, x: 0.2, y: 0.5 },
    repo
  );
  const marketMarker = await createMapMarker(
    { bookId: book.id, mapId: cityMap.id, locationId: market.id, x: 0.5, y: 0.4 },
    repo
  );
  const lighthouseMarker = await createMapMarker(
    { bookId: book.id, mapId: cityMap.id, locationId: lighthouse.id, x: 0.8, y: 0.3 },
    repo
  );
  const secretMarker = await createMapMarker(
    { bookId: book.id, mapId: cityMap.id, locationId: secretCove.id, x: 0.85, y: 0.8 },
    repo
  );
  const lanternMarker = await createMapMarker(
    { bookId: book.id, mapId: lighthouseMap.id, locationId: lanternRoom.id, x: 0.5, y: 0.5 },
    repo
  );

  return {
    maps: [cityMap, lighthouseMap],
    locations: [harbor, market, lighthouse, lanternRoom, secretCove, smugglerVault],
    markers: [harborMarker, marketMarker, lighthouseMarker, secretMarker, lanternMarker],
    byKey: {
      cityMap,
      lighthouseMap,
      harbor,
      market,
      lighthouse,
      lanternRoom,
      secretCove,
      smugglerVault,
    },
  };
}

// ============================================================================
// 1. CHARACTER POSITIONS, ROLLUP, AND NON-UPDATE ON MENTIONS / HYPOTHETICALS
// ============================================================================
test('1. Character positions persist by stable ID, support multiple occupants & parent-map rollup without duplicate records', async () => {
  const repo = createMemoryRepo();
  const book = makeBaseBook('book_1', 'Port Valen', 'story_1');
  const { characters } = makeFixtures(book.id);
  const seeded = await seedWorldHierarchy(repo, book);
  const { cityMap, lighthouse, lanternRoom, harbor } = seeded.byKey;

  let b = setCharacterMapPositionOnBook({
    book,
    characterId: PLAYER_MAP_CHARACTER_ID,
    locationId: lanternRoom.id,
    allBookLocations: seeded.locations,
    source: 'travel',
    now: 100,
  });
  b = setCharacterMapPositionOnBook({
    book: b,
    characterId: 'char_aria',
    locationId: lanternRoom.id,
    allBookLocations: seeded.locations,
    source: 'travel',
    now: 101,
  });
  b = setCharacterMapPositionOnBook({
    book: b,
    characterId: 'char_bram',
    locationId: harbor.id,
    allBookLocations: seeded.locations,
    source: 'manual',
    now: 102,
  });

  // Only 3 canonical records — no duplicates for parent rollup
  assert.equal(Object.keys(b.worldMapState!.characterPositions).length, 3);
  assert.equal(b.worldMapState!.characterPositions[PLAYER_MAP_CHARACTER_ID].locationId, lanternRoom.id);
  assert.equal(b.worldMapState!.characterPositions['char_aria'].locationId, lanternRoom.id);

  // On the parent City Map (where Lighthouse is pinned, not Lantern Room), both Player & Aria roll up onto Lighthouse!
  const cityOccupancy = getCharacterMapOccupancySummary({
    mapId: cityMap.id,
    markers: seeded.markers,
    allBookLocations: seeded.locations,
    worldMapState: b.worldMapState,
    bookCharacters: characters,
    playerName: 'Kael',
    mode: 'view',
  });
  assert.equal(cityOccupancy[lighthouse.id]?.length, 2);
  assert.equal(cityOccupancy[lighthouse.id][0].characterId, PLAYER_MAP_CHARACTER_ID);
  assert.equal(cityOccupancy[lighthouse.id][0].rolledUpFromChild, true);
  assert.equal(cityOccupancy[lighthouse.id][0].exactLocationName, 'Lantern Room');
  assert.equal(cityOccupancy[lighthouse.id][1].characterId, 'char_aria');
  assert.equal(cityOccupancy[harbor.id]?.length, 1);
  assert.equal(cityOccupancy[harbor.id][0].characterId, 'char_bram');
  assert.equal(cityOccupancy[harbor.id][0].rolledUpFromChild, false);

  // Clearing a character position removes only that record
  const cleared = clearCharacterMapPositionOnBook(b, 'char_bram');
  assert.equal(Object.keys(cleared.worldMapState!.characterPositions).length, 2);
});

test('2. Mentioned-only / memory / hypothetical locations NEVER move characters or trigger discovery', async () => {
  const repo = createMemoryRepo();
  const book = makeBaseBook('book_2', 'Port Valen', 'story_2');
  const { backgrounds, characters } = makeFixtures(book.id);
  const seeded = await seedWorldHierarchy(repo, book);
  const { harbor, secretCove } = seeded.byKey;

  let b = setCharacterMapPositionOnBook({
    book,
    characterId: PLAYER_MAP_CHARACTER_ID,
    locationId: harbor.id,
    allBookLocations: seeded.locations,
    source: 'scene_arrival',
    now: 200,
  });

  // Turn stays at Harbor Promenade while dialogue merely mentions "Secret Sea Cave"
  const { nextBook, resolvedMapLocation, newlyDiscoveredLocationIds } =
    syncCharacterPositionsFromValidatedTurn({
      book: b,
      turn: {
        speaker: 'Aria Vance',
        dialogue: 'Have you heard the rumors about the Secret Sea Cave? We should check it tomorrow.',
        backgroundId: 'bg_harbor',
        locationName: 'Harbor Promenade',
        characters: [{ characterId: 'char_aria', expression: 'neutral' as any, position: 'center' }],
        sceneUpdate: {
          transition: false,
          location: 'Harbor Promenade',
          reason: 'dialogue_mention',
        },
        locationDecision: {
          accepted: false,
          didTransition: false,
          fromLocationId: 'bg_harbor',
          toLocationId: 'bg_harbor',
          reason: 'dialogue_mention',
        } as any,
      },
      allBookLocations: seeded.locations,
      bookBackgrounds: backgrounds,
      bookCharacters: characters,
      turnId: 'turn_mention_1',
      now: 250,
    });

  assert.equal(resolvedMapLocation?.id, harbor.id);
  assert.deepEqual(newlyDiscoveredLocationIds, []);
  assert.equal(
    isLocationVisibleToPlayer(secretCove.id, seeded.locations, nextBook.worldMapState),
    false
  );
  // Aria was physically present on stage at Harbor, so her position syncs to Harbor,
  // while Bram (absent from stage) is untouched (physical location remains distinct from active stage).
  assert.equal(nextBook.worldMapState!.characterPositions['char_aria'].locationId, harbor.id);
  assert.equal(nextBook.worldMapState!.characterPositions['char_bram'], undefined);
});

// ============================================================================
// 2. CONNECTIONS, VALIDATION, HIERARCHY NAVIGATION & MULTI-ROUTE SELECTION
// ============================================================================
test('3. Connection CRUD rejects self, cross-book & duplicate edges; supports one-way, blocked & multi-route pathfinding', async () => {
  const repo = createMemoryRepo();
  const book = makeBaseBook('book_3', 'Port Valen', 'story_3');
  const otherBook = makeBaseBook('book_other', 'Other World', 'story_other');
  const seeded = await seedWorldHierarchy(repo, book);
  const { harbor, market, lighthouse, lanternRoom } = seeded.byKey;

  const foreignLoc = await createMapLocation(
    { bookId: otherBook.id, name: 'Foreign Citadel', locationType: 'building' },
    repo
  );

  // Reject self-connection
  const selfCheck = validateMapConnection({
    bookId: book.id,
    fromLocationId: harbor.id,
    toLocationId: harbor.id,
    direction: 'bidirectional',
    allBookLocations: seeded.locations,
    existingConnections: [],
  });
  assert.equal(selfCheck.valid, false);

  // Reject cross-book connection
  const crossBookCheck = validateMapConnection({
    bookId: book.id,
    fromLocationId: harbor.id,
    toLocationId: foreignLoc.id,
    direction: 'bidirectional',
    allBookLocations: [...seeded.locations, foreignLoc],
    existingConnections: [],
  });
  assert.equal(crossBookCheck.valid, false);

  // Add Harbor <-> Market <-> Lighthouse AND direct Harbor -> Lighthouse (one-way sea ferry)
  let b = upsertMapConnectionOnBook({
    book,
    allBookLocations: seeded.locations,
    input: {
      fromLocationId: harbor.id,
      toLocationId: market.id,
      direction: 'bidirectional',
      label: 'Cobblestone Avenue',
    },
  }).nextBook;
  b = upsertMapConnectionOnBook({
    book: b,
    allBookLocations: seeded.locations,
    input: {
      fromLocationId: market.id,
      toLocationId: lighthouse.id,
      direction: 'bidirectional',
      label: 'Cliffside Stairway',
      travelConstraint: 'Steep in rain',
    },
  }).nextBook;
  const ferryRes = upsertMapConnectionOnBook({
    book: b,
    allBookLocations: seeded.locations,
    input: {
      fromLocationId: harbor.id,
      toLocationId: lighthouse.id,
      direction: 'one_way',
      label: 'Tide Ferry',
      travelDescription: 'Short skiff ride across the bay',
    },
  });
  b = ferryRes.nextBook;

  // Duplicate identical edge rejected
  assert.throws(() =>
    upsertMapConnectionOnBook({
      book: b,
      allBookLocations: seeded.locations,
      input: {
        fromLocationId: harbor.id,
        toLocationId: market.id,
        direction: 'bidirectional',
      },
    })
  );

  // Multiple valid routes from Harbor -> Lantern Room:
  // Route 1 (2 hops): Harbor -> Lighthouse (ferry) -> Lantern Room (implicit parent-child hierarchy!)
  // Route 2 (3 hops): Harbor -> Market -> Lighthouse -> Lantern Room
  const routes = findRoutesBetweenLocations({
    originId: harbor.id,
    destinationId: lanternRoom.id,
    allBookLocations: seeded.locations,
    worldMapState: b.worldMapState,
    playerVisibleOnly: true,
    maxRoutes: 3,
  });
  assert.equal(routes.length, 2);
  assert.equal(routes[0].hopCount, 2);
  assert.deepEqual(routes[0].pathLocationIds, [harbor.id, lighthouse.id, lanternRoom.id]);
  assert.equal(routes[0].steps[1].edgeKind, 'hierarchy_child');
  assert.equal(routes[1].hopCount, 3);
  assert.deepEqual(routes[1].pathLocationIds, [harbor.id, market.id, lighthouse.id, lanternRoom.id]);

  // Reverse direction respects one-way ferry: Lighthouse -> Harbor cannot take Tide Ferry directly
  const returnRoutes = findRoutesBetweenLocations({
    originId: lighthouse.id,
    destinationId: harbor.id,
    allBookLocations: seeded.locations,
    worldMapState: b.worldMapState,
    playerVisibleOnly: true,
  });
  assert.equal(returnRoutes.length, 1);
  assert.deepEqual(returnRoutes[0].pathLocationIds, [lighthouse.id, market.id, harbor.id]);

  // Blocking the Cliffside Stairway leaves only the Tide Ferry going outbound, and makes return blocked!
  const cliffConn = b.worldMapState!.connections.find(
    (c) => c.fromLocationId === market.id && c.toLocationId === lighthouse.id
  )!;
  b = upsertMapConnectionOnBook({
    book: b,
    allBookLocations: seeded.locations,
    input: {
      ...cliffConn,
      isBlocked: true,
      blockedReason: 'Landslide closed the stairway',
    },
  }).nextBook;

  const returnCheck = validateRouteContinuity({
    bookId: book.id,
    originLocationId: lighthouse.id,
    destinationLocationId: harbor.id,
    allBookLocations: seeded.locations,
    worldMapState: b.worldMapState,
    playerVisibleOnly: true,
  });
  assert.equal(returnCheck.valid, false);
  assert.ok(Boolean(returnCheck.blockedReason));

  // Deleting connection works cleanly
  b = deleteMapConnectionOnBook(b, ferryRes.connection.id);
  assert.equal(b.worldMapState!.connections.length, 2);
});

test('4. Automatic parent-child hierarchy navigation works without manual connections', async () => {
  const repo = createMemoryRepo();
  const book = makeBaseBook('book_4', 'Port Valen', 'story_4');
  const seeded = await seedWorldHierarchy(repo, book);
  const { lighthouse, lanternRoom } = seeded.byKey;

  // Zero explicit connections defined
  const downRoutes = findRoutesBetweenLocations({
    originId: lighthouse.id,
    destinationId: lanternRoom.id,
    allBookLocations: seeded.locations,
    worldMapState: book.worldMapState,
    playerVisibleOnly: true,
  });
  assert.equal(downRoutes.length, 1);
  assert.equal(downRoutes[0].isDirect, true);
  assert.equal(downRoutes[0].steps[0].edgeKind, 'hierarchy_child');

  const upRoutes = findRoutesBetweenLocations({
    originId: lanternRoom.id,
    destinationId: lighthouse.id,
    allBookLocations: seeded.locations,
    worldMapState: book.worldMapState,
    playerVisibleOnly: true,
  });
  assert.equal(upRoutes.length, 1);
  assert.equal(upRoutes[0].steps[0].edgeKind, 'hierarchy_parent');
});

// ============================================================================
// 3. DISCOVERY & HIDDEN LOCATION PROTECTION (ZERO LEAKAGE)
// ============================================================================
test('5. Hidden locations & descendants never leak via markers, routes, Go-To-Location, character occupancy, or AI context', async () => {
  const repo = createMemoryRepo();
  const book = makeBaseBook('book_5', 'Port Valen', 'story_5');
  const { backgrounds, characters } = makeFixtures(book.id);
  const seeded = await seedWorldHierarchy(repo, book);
  const { cityMap, harbor, lighthouse, secretCove, smugglerVault } = seeded.byKey;

  // Connect Harbor <-> Secret Sea Cave, put Corin inside Smuggler Vault, and link a Planned Event there
  let b = upsertMapConnectionOnBook({
    book,
    allBookLocations: seeded.locations,
    input: {
      fromLocationId: harbor.id,
      toLocationId: secretCove.id,
      direction: 'bidirectional',
      label: 'Hidden Sea Tunnel',
    },
  }).nextBook;
  b = setCharacterMapPositionOnBook({
    book: b,
    characterId: PLAYER_MAP_CHARACTER_ID,
    locationId: harbor.id,
    allBookLocations: seeded.locations,
    source: 'travel',
  });
  b = setCharacterMapPositionOnBook({
    book: b,
    characterId: 'char_corin',
    locationId: smugglerVault.id,
    allBookLocations: seeded.locations,
    source: 'manual',
  });
  b = upsertPlannedEventOnBook(
    b,
    {
      bookId: b.id,
      title: 'Midnight Smuggler Parley',
      location: 'Smuggler Vault',
      mapLocationId: smugglerVault.id,
      date: '1894-10-15',
      startTime: '23:00',
    }
  ).nextBook;

  // Ancestor-hidden propagation: smugglerVault has visibility='always_visible' but parent secretCove is hidden!
  assert.equal(isLocationVisibleToPlayer(secretCove.id, seeded.locations, b.worldMapState), false);
  assert.equal(isLocationVisibleToPlayer(smugglerVault.id, seeded.locations, b.worldMapState), false);

  // 1) View-mode markers exclude Secret Sea Cave
  const viewMarkers = getVisibleMarkersForMap({
    mapId: cityMap.id,
    markers: seeded.markers,
    locations: seeded.locations,
    maps: seeded.maps,
    mode: 'view',
    discoveredLocationIds: b.worldMapState?.discoveredLocationIds,
  });
  assert.equal(viewMarkers.some((m) => m.location.id === secretCove.id), false);

  // 2) Player route-finding cannot route to hidden location
  const hiddenRoute = validateRouteContinuity({
    bookId: book.id,
    originLocationId: harbor.id,
    destinationLocationId: secretCove.id,
    allBookLocations: seeded.locations,
    worldMapState: b.worldMapState,
    playerVisibleOnly: true,
  });
  assert.equal(hiddenRoute.valid, false);

  // 3) Go-To-Location directory strictly filters out hidden Smuggler Vault (even though its BackgroundAsset exists!)
  const goToDirectory = buildBookLocationDirectory({
    backgrounds,
    savedScenes: [],
    activeBook: b,
    mapLocations: seeded.locations,
    worldMapState: b.worldMapState,
  });
  assert.equal(
    goToDirectory.allDestinations.some(
      (loc) => loc.destinationName === 'Smuggler Vault' || loc.mapLocationId === smugglerVault.id
    ),
    false
  );
  assert.equal(
    goToDirectory.allDestinations.some(
      (loc) => loc.destinationName === 'Harbor Promenade' && loc.mapLocationId === harbor.id
    ),
    true
  );

  // 4) Character occupancy in view mode hides Corin at undiscovered vault
  const hiddenOcc = getVisibleCharactersAtLocation({
    locationId: smugglerVault.id,
    worldMapState: b.worldMapState,
    allBookLocations: seeded.locations,
    bookCharacters: characters,
    mode: 'view',
  });
  assert.equal(hiddenOcc.length, 0);

  // 5) AI World Map prompt context NEVER leaks Secret Sea Cave, Smuggler Vault, or Corin's secret position
  const aiContext = buildWorldMapPromptContext({
    book: b,
    allBookLocations: seeded.locations,
    bookBackgrounds: backgrounds,
    bookCharacters: characters,
    currentBackgroundId: 'bg_harbor',
    currentLocationName: 'Harbor Promenade',
  });
  assert.equal(aiContext.hiddenLocationCount >= 2, true);
  assert.equal(aiContext.promptText.includes('Secret Sea Cave'), false);
  assert.equal(aiContext.promptText.includes('Smuggler Vault'), false);
  assert.equal(aiContext.promptText.includes('Midnight Smuggler Parley'), false);
  assert.equal(aiContext.promptText.includes('Harbor Promenade'), true);

  // 6) Genuine discovery via physical arrival reveals Secret Sea Cave + Smuggler Vault cleanly
  const discoveredRes = discoverLocationOnBook({
    book: b,
    locationId: smugglerVault.id,
    allBookLocations: seeded.locations,
    source: 'arrival',
    includeAncestors: true,
  });
  b = discoveredRes.nextBook;
  assert.equal(isLocationVisibleToPlayer(secretCove.id, seeded.locations, b.worldMapState), true);
  assert.equal(isLocationVisibleToPlayer(smugglerVault.id, seeded.locations, b.worldMapState), true);

  const postDiscoveryMarkers = getVisibleMarkersForMap({
    mapId: cityMap.id,
    markers: seeded.markers,
    locations: seeded.locations,
    maps: seeded.maps,
    mode: 'view',
    discoveredLocationIds: b.worldMapState?.discoveredLocationIds,
  });
  assert.equal(postDiscoveryMarkers.some((m) => m.location.id === secretCove.id), true);

  const postDiscoveryContext = buildWorldMapPromptContext({
    book: b,
    allBookLocations: seeded.locations,
    bookBackgrounds: backgrounds,
    bookCharacters: characters,
    currentBackgroundId: 'bg_harbor',
    currentLocationName: 'Harbor Promenade',
  });
  assert.equal(postDiscoveryContext.promptText.includes('Secret Sea Cave'), true);

  // User action can also reset discovery cleanly
  b = setLocationDiscoveryOnBook({
    book: b,
    locationId: secretCove.id,
    discovered: false,
    allBookLocations: seeded.locations,
  });
  assert.equal(isLocationVisibleToPlayer(secretCove.id, seeded.locations, b.worldMapState), false);
});

// ============================================================================
// 4. AI TURN COMMIT & GEMINI + DEEPSEEK PARITY (0 EXTRA LLM CALLS)
// ============================================================================
test('6. commitPreparedStoryTurn commits player & NPC map positions + destination discovery only on validated arrival', async () => {
  const repo = createMemoryRepo();
  const book = makeBaseBook('book_6', 'Port Valen', 'story_6');
  const story = makeBaseStory('story_6', 'Port Valen');
  const { backgrounds, characters } = makeFixtures(book.id);
  await repo.saveBook(book);
  await repo.saveImportedStory(story);
  for (const bg of backgrounds) await repo.saveBackground(bg);
  for (const ch of characters) await repo.saveCharacter(ch);

  const seeded = await seedWorldHierarchy(repo, book);
  const { smugglerVault, secretCove } = seeded.byKey;

  const resolverCtx = {
    backgrounds,
    characters,
    activeBook: book,
  } as any;
  const ensuredMemoryResult = ensureStoryMemoryInitialized(story, resolverCtx, book);

  const pendingTurn = {
    speaker: 'Narrator',
    dialogue: 'You descend the damp steps into the Smuggler Vault.',
    backgroundId: 'bg_vault',
    locationName: 'Smuggler Vault',
    characters: [{ characterId: 'char_aria', expression: 'neutral' as any, position: 'center' as const }],
    sceneUpdate: {
      transition: true,
      location: 'Smuggler Vault',
      reason: 'physical_arrival' as const,
    },
    locationDecision: {
      accepted: true,
      didTransition: true,
      fromLocationId: 'bg_harbor',
      toLocationId: 'bg_vault',
      reason: 'physical_arrival',
    } as any,
  };

  const prepared: PreparedStoryCommitContext = {
    requestId: 'req_1',
    isRetry: false,
    startedAt: 450,
    turnTimestamp: 500,
    turnId: 'turn_arrival_1',
    actionText: 'Enter the vault',
    currentTurn: {
      speaker: 'Narrator',
      dialogue: 'The harbor bell tolls.',
      backgroundId: 'bg_harbor',
      locationName: 'Harbor Promenade',
      characters: [],
    },
    synchronousHistory: [],
    backgrounds,
    characters,
    savedScenes: [],
    mapLocations: seeded.locations,
    authoritativeScene: null,
    activeStory: story,
    activeBook: book,
    resolverCtx: {
      backgrounds,
      characters,
      activeBook: book,
    } as any,
    ensuredMemoryResult,
    memoryRetrieval: { timelineSnapshot: undefined } as any,
    canonRetrieval: null as any,
    resolvedCanonConfig: null as any,
    resolvedProvider: 'gemini',
    resolvedModel: 'gemini-2.5-flash',
    timeouts: {
      requestTimeoutMs: 30000,
      maxAttempts: 1,
      retryBaseDelayMs: 0,
    } as any,
    requestStartAuthoritativeLocation: null,
    pendingTurn,
  };

  const committed = await commitPreparedStoryTurn(prepared, {
    repository: repo,
  });

  assert.equal(committed.status, 'committed');
  if (committed.status !== 'committed') throw new Error('Expected committed');
  const savedBook = committed.updatedBook!;
  assert.equal(savedBook.worldMapState?.characterPositions[PLAYER_MAP_CHARACTER_ID]?.locationId, smugglerVault.id);
  assert.equal(savedBook.worldMapState?.characterPositions['char_aria']?.locationId, smugglerVault.id);
  assert.equal(isLocationVisibleToPlayer(smugglerVault.id, seeded.locations, savedBook.worldMapState), true);
  assert.equal(isLocationVisibleToPlayer(secretCove.id, seeded.locations, savedBook.worldMapState), true);
  assert.equal(savedBook.authoritativeLocation?.mapLocationId, smugglerVault.id);
});

test('7. Gemini & DeepSeek parity: both pipelines inject shared worldMapPrompt inside the single turn request (0 extra LLM calls)', () => {
  const orchestratorSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/services/aiOrchestrator.ts'),
    'utf-8'
  );
  const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf-8');

  assert.ok(
    orchestratorSrc.includes('buildWorldMapPromptContext'),
    'aiOrchestrator must build worldMapPrompt via buildWorldMapPromptContext'
  );
  assert.ok(
    orchestratorSrc.includes('worldMapPrompt,'),
    'aiOrchestrator must pass worldMapPrompt to both callDeepSeekApi and callServerGeminiApi'
  );
  assert.ok(
    serverSrc.includes('worldMapPrompt'),
    'server.ts /api/story/generate must inject worldMapPrompt into Gemini prompt'
  );
});

// ============================================================================
// 5. PLANNED EVENTS <-> MAP LINKING & TIME ENGINE CONSERVATION
// ============================================================================
test('8. Planned Events link via stable mapLocationId, appear on visible map markers & AI context, and travel directive preserves Time Engine', async () => {
  const repo = createMemoryRepo();
  const book = makeBaseBook('book_8', 'Port Valen', 'story_8');
  const { backgrounds, characters } = makeFixtures(book.id);
  const seeded = await seedWorldHierarchy(repo, book);
  const { harbor, lighthouse } = seeded.byKey;

  let b = setCharacterMapPositionOnBook({
    book,
    characterId: PLAYER_MAP_CHARACTER_ID,
    locationId: harbor.id,
    allBookLocations: seeded.locations,
    source: 'travel',
  });
  const evRes = upsertPlannedEventOnBook(
    b,
    {
      bookId: b.id,
      title: 'Signal Fire Lighting',
      location: 'Old Lighthouse',
      mapLocationId: lighthouse.id,
      date: '1894-10-15',
      startTime: '19:30',
      description: 'Light the coastal beacon at dusk.',
    }
  );
  b = evRes.nextBook;
  assert.equal(evRes.event.mapLocationId, lighthouse.id);

  // Venue resolution works by stable ID even if location text were renamed
  const resolved = resolvePlannedEventMapLocation(
    { ...evRes.event, location: 'Renamed Text' } as PlannedEventRecord,
    seeded.locations
  );
  assert.equal(resolved?.id, lighthouse.id);

  const byLoc = getUpcomingPlannedEventsByLocation({
    plannedEvents: b.plannedEvents || [],
    timeState: b.timeEngine,
    allBookLocations: seeded.locations,
    worldMapState: b.worldMapState,
    mode: 'view',
  });
  assert.equal(byLoc[lighthouse.id]?.length, 1);
  assert.equal(byLoc[lighthouse.id][0].title, 'Signal Fire Lighting');

  // AI World Map prompt includes upcoming linked event venue
  const aiCtx = buildWorldMapPromptContext({
    book: b,
    allBookLocations: seeded.locations,
    bookBackgrounds: backgrounds,
    bookCharacters: characters,
    currentBackgroundId: 'bg_harbor',
    currentLocationName: 'Harbor Promenade',
  });
  assert.equal(aiCtx.promptText.includes('Signal Fire Lighting'), true);
  assert.equal(aiCtx.promptText.includes('Old Lighthouse'), true);

  // Explicit travel directive preserves Time Engine (no arbitrary day/date skip)
  const directive = formatExplicitLocationTransitionPromptDirective({
    target: {
      destinationId: 'bg_lighthouse',
      destinationName: 'Old Lighthouse',
      backgroundId: 'bg_lighthouse',
      isInitialized: true,
      mapLocationId: lighthouse.id,
      routeLocationNames: ['Harbor Promenade', 'Clockwork Market', 'Old Lighthouse'],
      routeSummary: 'Harbor Promenade -> Clockwork Market -> Old Lighthouse',
      travelConstraints: ['Steep in rain'],
      source: 'map',
    },
    currentLocationName: 'Harbor Promenade',
    currentBackgroundId: 'bg_harbor',
  });
  assert.ok(directive.includes('Harbor Promenade -> Clockwork Market -> Old Lighthouse'));
  assert.ok(directive.includes('Steep in rain'));
  assert.ok(directive.includes('NEVER invent a day skip or date change'));
});

// ============================================================================
// 6. EXPORT / IMPORT, DUPLICATION, BACKUP / RESTORE & CLOUD SYNC MERGE
// ============================================================================
test('9. .novelcraft export/import & book duplication remap worldMapState, plannedEvents[].mapLocationId & authoritativeLocation.mapLocationId cleanly', async () => {
  const repo = createMemoryRepo();
  const book = makeBaseBook('book_export_1', 'Port Valen', 'story_export_1');
  const story = makeBaseStory('story_export_1', 'Port Valen');
  const { backgrounds, characters } = makeFixtures(book.id);

  for (const bg of backgrounds) {
    await repo.saveBlob(bg.blobId, makeFakePngBlob());
    await repo.saveBackground(bg);
  }
  for (const ch of characters) await repo.saveCharacter(ch);

  const seeded = await seedWorldHierarchy(repo, book);
  const { harbor, lighthouse, secretCove } = seeded.byKey;

  let b = upsertMapConnectionOnBook({
    book,
    allBookLocations: seeded.locations,
    input: {
      fromLocationId: harbor.id,
      toLocationId: lighthouse.id,
      direction: 'bidirectional',
      label: 'Breakwater Causeway',
    },
  }).nextBook;
  b = setCharacterMapPositionOnBook({
    book: b,
    characterId: PLAYER_MAP_CHARACTER_ID,
    locationId: harbor.id,
    allBookLocations: seeded.locations,
    source: 'travel',
  });
  b = setCharacterMapPositionOnBook({
    book: b,
    characterId: 'char_aria',
    locationId: lighthouse.id,
    allBookLocations: seeded.locations,
    source: 'manual',
  });
  b = discoverLocationOnBook({
    book: b,
    locationId: secretCove.id,
    allBookLocations: seeded.locations,
    source: 'story_event',
  }).nextBook;
  b = upsertPlannedEventOnBook(
    b,
    {
      bookId: b.id,
      title: 'Harbor Festival',
      location: 'Harbor Promenade',
      mapLocationId: harbor.id,
      date: '1894-10-16',
    }
  ).nextBook;
  b.authoritativeLocation = {
    locationId: 'bg_harbor',
    locationName: 'Harbor Promenade',
    backgroundId: 'bg_harbor',
    mapLocationId: harbor.id,
    updatedAt: 999,
    source: 'manual_override',
    overrideActive: false,
    version: 1,
  };
  await repo.saveImportedStory(story);
  await repo.saveBook(b);

  // A) Duplicate book -> gets remapped location IDs in worldMapState, plannedEvents & authoritativeLocation
  const dup = await BookManagerService.duplicateBook(b.id, repo);
  const dupLocations = await listMapLocationsForBook(dup.book.id, repo);
  const dupHarbor = dupLocations.find((l) => l.name === 'Harbor Promenade')!;
  const dupLighthouse = dupLocations.find((l) => l.name === 'Old Lighthouse')!;
  assert.notEqual(dupHarbor.id, harbor.id);
  assert.equal(dup.book.worldMapState?.connections.length, 1);
  assert.equal(dup.book.worldMapState?.connections[0].bookId, dup.book.id);
  assert.equal(dup.book.worldMapState?.connections[0].fromLocationId, dupHarbor.id);
  assert.equal(dup.book.worldMapState?.connections[0].toLocationId, dupLighthouse.id);
  assert.equal(
    dup.book.worldMapState?.characterPositions[PLAYER_MAP_CHARACTER_ID]?.locationId,
    dupHarbor.id
  );
  assert.equal(dup.book.plannedEvents?.[0]?.mapLocationId, dupHarbor.id);
  assert.equal(dup.book.authoritativeLocation?.mapLocationId, dupHarbor.id);

  // B) Export .novelcraft & import into SAME repo (forces rename + full ID remapping!)
  const pkg = await BookManagerService.exportBookPackage(b.id, repo);
  const imported = await BookManagerService.importBookPackage(pkg, true, repo);
  const impLocations = await listMapLocationsForBook(imported.book.id, repo);
  const impHarbor = impLocations.find((l) => l.name === 'Harbor Promenade')!;
  const impLighthouse = impLocations.find((l) => l.name === 'Old Lighthouse')!;
  const impSecret = impLocations.find((l) => l.name === 'Secret Sea Cave')!;

  assert.notEqual(imported.book.id, b.id);
  assert.notEqual(impHarbor.id, harbor.id);
  assert.equal(imported.book.worldMapState?.connections[0].bookId, imported.book.id);
  assert.equal(imported.book.worldMapState?.connections[0].fromLocationId, impHarbor.id);
  assert.equal(imported.book.worldMapState?.connections[0].toLocationId, impLighthouse.id);
  assert.equal(imported.book.worldMapState?.discoveredLocationIds.includes(impSecret.id), true);
  assert.equal(imported.book.plannedEvents?.[0]?.mapLocationId, impHarbor.id);
  assert.equal(imported.book.authoritativeLocation?.mapLocationId, impHarbor.id);
  assert.equal((await listWorldMapsForBook(imported.book.id, repo)).length, 2);
});

test('10. Workspace Backup export & merge-restore preserves and remaps worldMapState + planned event map links', async () => {
  const sourceRepo = createMemoryRepo();
  const storage = createMemoryStorage();
  const book = makeBaseBook('book_bk_1', 'Port Valen', 'story_bk_1');
  const story = makeBaseStory('story_bk_1', 'Port Valen');
  const { backgrounds, characters } = makeFixtures(book.id);

  for (const bg of backgrounds) {
    await sourceRepo.saveBlob(bg.blobId, makeFakePngBlob());
    await sourceRepo.saveBackground(bg);
  }
  for (const ch of characters) await sourceRepo.saveCharacter(ch);
  const seeded = await seedWorldHierarchy(sourceRepo, book);
  const { harbor, lighthouse } = seeded.byKey;

  let b = upsertMapConnectionOnBook({
    book,
    allBookLocations: seeded.locations,
    input: {
      fromLocationId: harbor.id,
      toLocationId: lighthouse.id,
      direction: 'bidirectional',
      label: 'Sea Wall',
    },
  }).nextBook;
  b = setCharacterMapPositionOnBook({
    book: b,
    characterId: PLAYER_MAP_CHARACTER_ID,
    locationId: lighthouse.id,
    allBookLocations: seeded.locations,
    source: 'travel',
  });
  b = upsertPlannedEventOnBook(
    b,
    {
      bookId: b.id,
      title: 'Watch Relief',
      location: 'Old Lighthouse',
      mapLocationId: lighthouse.id,
      date: '1894-10-17',
    }
  ).nextBook;
  b.authoritativeLocation = {
    locationId: 'bg_lighthouse',
    locationName: 'Old Lighthouse',
    backgroundId: 'bg_lighthouse',
    mapLocationId: lighthouse.id,
    updatedAt: 1000,
    source: 'manual_override',
    overrideActive: false,
    version: 1,
  };
  await sourceRepo.saveImportedStory(story);
  await sourceRepo.saveBook(b);

  const backup = await exportFullWorkspaceBackup({
    repo: sourceRepo,
    storage,
  });

  // Merge restore onto the SAME repo (colliding IDs must remap cleanly!)
  await restoreFullWorkspaceBackup(backup.blob, {
    mode: 'merge',
    repo: sourceRepo,
    storage,
  });

  const allBooks = await sourceRepo.getBooks();
  assert.equal(allBooks.length, 2);
  const restoredBook = allBooks.find((x) => x.id !== b.id)!;
  const restoredLocs = await listMapLocationsForBook(restoredBook.id, sourceRepo);
  const restoredHarbor = restoredLocs.find((l) => l.name === 'Harbor Promenade')!;
  const restoredLighthouse = restoredLocs.find((l) => l.name === 'Old Lighthouse')!;

  assert.notEqual(restoredLighthouse.id, lighthouse.id);
  assert.equal(restoredBook.worldMapState?.connections[0].bookId, restoredBook.id);
  assert.equal(restoredBook.worldMapState?.connections[0].fromLocationId, restoredHarbor.id);
  assert.equal(restoredBook.worldMapState?.connections[0].toLocationId, restoredLighthouse.id);
  assert.equal(
    restoredBook.worldMapState?.characterPositions[PLAYER_MAP_CHARACTER_ID]?.locationId,
    restoredLighthouse.id
  );
  assert.equal(restoredBook.plannedEvents?.[0]?.mapLocationId, restoredLighthouse.id);
  assert.equal(restoredBook.authoritativeLocation?.mapLocationId, restoredLighthouse.id);
});

test('11. Cloud sync mergeBookWorldMapStates & safe location deletion cleanup preserve data integrity', () => {
  const local = normalizeBookWorldMapState({
    connections: [
      {
        id: 'conn_1',
        bookId: 'book_1',
        fromLocationId: 'loc_a',
        toLocationId: 'loc_b',
        direction: 'bidirectional',
        isBlocked: false,
        createdAt: 10,
        updatedAt: 100,
      },
    ],
    characterPositions: {
      [PLAYER_MAP_CHARACTER_ID]: {
        characterId: PLAYER_MAP_CHARACTER_ID,
        locationId: 'loc_a',
        updatedAt: 100,
        source: 'travel',
      },
      char_aria: {
        characterId: 'char_aria',
        locationId: 'loc_a',
        updatedAt: 300,
        source: 'travel',
      },
    },
    discoveredLocationIds: ['loc_secret_1'],
    updatedAt: 300,
  });

  const remote = normalizeBookWorldMapState({
    connections: [
      {
        id: 'conn_1',
        bookId: 'book_1',
        fromLocationId: 'loc_a',
        toLocationId: 'loc_b',
        direction: 'bidirectional',
        isBlocked: true,
        blockedReason: 'Flooded',
        createdAt: 10,
        updatedAt: 250,
      },
    ],
    characterPositions: {
      [PLAYER_MAP_CHARACTER_ID]: {
        characterId: PLAYER_MAP_CHARACTER_ID,
        locationId: 'loc_b',
        updatedAt: 250,
        source: 'travel',
      },
      char_aria: {
        characterId: 'char_aria',
        locationId: 'loc_c',
        updatedAt: 150,
        source: 'manual',
      },
    },
    discoveredLocationIds: ['loc_secret_2'],
    updatedAt: 250,
  });

  const merged = mergeBookWorldMapStates(local, remote);
  // Union discoveries from both devices
  assert.deepEqual(merged.discoveredLocationIds.sort(), ['loc_secret_1', 'loc_secret_2']);
  // Newest connection wins (remote blocked=true at 250 > 100)
  assert.equal(merged.connections[0].isBlocked, true);
  // Newest character position per character wins
  assert.equal(merged.characterPositions[PLAYER_MAP_CHARACTER_ID].locationId, 'loc_b');
  assert.equal(merged.characterPositions['char_aria'].locationId, 'loc_a');

  // Cleanup on location delete removes broken references without deleting planned events
  const book = makeBaseBook('book_1', 'Test', 'story_1');
  book.worldMapState = merged;
  book.plannedEvents = [
    {
      id: 'ev_1',
      bookId: 'book_1',
      title: 'Meeting at B',
      date: '1894-10-18',
      location: 'B',
      mapLocationId: 'loc_b',
      status: 'planned',
      createdAt: 1,
      updatedAt: 1,
    },
  ];
  book.authoritativeLocation = {
    locationId: 'bg_b',
    locationName: 'B',
    mapLocationId: 'loc_b',
    updatedAt: 1,
    source: 'manual_override',
    overrideActive: false,
    version: 1,
  };

  const cleaned = cleanupWorldMapStateOnLocationDelete(book, 'loc_b');
  assert.equal(cleaned.worldMapState?.connections.length, 0);
  assert.equal(cleaned.worldMapState?.characterPositions[PLAYER_MAP_CHARACTER_ID], undefined);
  assert.equal(cleaned.worldMapState?.characterPositions['char_aria']?.locationId, 'loc_a');
  // Planned event itself is preserved; only broken mapLocationId link is cleared
  assert.equal(cleaned.plannedEvents?.length, 1);
  assert.equal(cleaned.plannedEvents?.[0].mapLocationId, undefined);
  assert.equal(cleaned.authoritativeLocation?.mapLocationId, undefined);
});

test('12. Resolve current map location falls back cleanly across mapLocationId, visualAssetId, name, and persisted player position', async () => {
  const repo = createMemoryRepo();
  const book = makeBaseBook('book_12', 'Port Valen', 'story_12');
  const { backgrounds } = makeFixtures(book.id);
  const seeded = await seedWorldHierarchy(repo, book);
  const { harbor, lighthouse } = seeded.byKey;

  // Match via backgroundId -> visualAssetId
  const viaBg = resolveCurrentMapLocationForBook({
    book,
    allBookLocations: seeded.locations,
    bookBackgrounds: backgrounds,
    currentBackgroundId: 'bg_lighthouse',
  });
  assert.equal(viaBg?.id, lighthouse.id);

  // Match via persisted player map position when no background/name matches
  const withPos = setCharacterMapPositionOnBook({
    book,
    characterId: PLAYER_MAP_CHARACTER_ID,
    locationId: harbor.id,
    allBookLocations: seeded.locations,
    source: 'travel',
  });
  const viaPos = resolveCurrentMapLocationForBook({
    book: withPos,
    allBookLocations: seeded.locations,
    bookBackgrounds: backgrounds,
  });
  assert.equal(viaPos?.id, harbor.id);
});

// ============================================================================
// RUNNER
// ============================================================================
async function run() {
  let passed = 0;
  for (const t of tests) {
    try {
      await t.run();
      console.log(`  PASS  ${t.name}`);
      passed++;
    } catch (err: any) {
      console.error(`  FAIL  ${t.name}`);
      console.error(err?.stack || err);
      process.exitCode = 1;
    }
  }
  console.log(`\n${passed}/${tests.length} World Map Full Integration tests passed.`);
}

run();
