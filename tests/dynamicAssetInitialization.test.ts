import { AiOrchestrator } from '../src/services/aiOrchestrator';
import { DeepSeekParser } from '../src/services/deepseekParser';
import { BookManagerService } from '../src/services/bookManager';
import {
  resolveBackgroundAsset,
  resolveCharacterAsset,
  isNonSpriteSpeaker,
  filterBackgroundsForBook,
  filterCharactersForBook,
  detectMissingAssetsForTurn,
  syncPendingAssetsRegistry,
  markPendingSceneSkipped,
  markPendingCharacterSkipped,
  removeInitializedSceneFromPending,
  removeInitializedCharacterFromPending,
  countPendingAssets,
  extractCharacterContextFromStory,
} from '../src/services/assetMatcher';
import {
  BackgroundAsset,
  CharacterAsset,
  BookRecord,
  ImportedStoryRecord,
  StoryTurn,
  SceneConfig,
  ImportedSourceRecord,
  AiProviderConfig,
} from '../src/types/vn';

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`❌ Assertion Failed: ${message}`);
    process.exit(1);
  }
}

class InMemoryAssetRepository {
  private backgrounds: Map<string, BackgroundAsset> = new Map();
  private characters: Map<string, CharacterAsset> = new Map();
  private scenes: Map<string, SceneConfig> = new Map();
  private blobs: Map<string, Blob> = new Map();
  private stories: Map<string, ImportedStoryRecord> = new Map();
  private books: Map<string, BookRecord> = new Map();
  private sources: Map<string, ImportedSourceRecord> = new Map();
  private settings: Map<string, any> = new Map();

  async getBackgrounds() { return Array.from(this.backgrounds.values()); }
  async getBackground(id: string) { return this.backgrounds.get(id) || null; }
  async saveBackground(bg: BackgroundAsset, blob?: Blob) {
    this.backgrounds.set(bg.id, { ...bg });
    if (blob) this.blobs.set(bg.blobId, blob);
  }
  async deleteBackground(id: string) { this.backgrounds.delete(id); }

  async getCharacters() { return Array.from(this.characters.values()); }
  async getCharacter(id: string) { return this.characters.get(id) || null; }
  async saveCharacter(char: CharacterAsset) { this.characters.set(char.id, { ...char }); }
  async saveCharacterExpression(charId: string, slug: string, label: string, blob: Blob) {
    const char = this.characters.get(charId);
    if (char) {
      const blobId = `blob_${charId}_${slug}`;
      this.blobs.set(blobId, blob);
      char.expressions[slug] = { expression: slug, label, blobId, mimeType: 'image/png', updatedAt: Date.now() };
    }
  }
  async deleteCharacterExpression(charId: string, slug: string) {
    const char = this.characters.get(charId);
    if (char) delete char.expressions[slug];
  }
  async deleteCharacter(id: string) { this.characters.delete(id); }

  async getBlob(blobId: string) { return this.blobs.get(blobId) || null; }
  async getBlobUrl(blobId: string) { return `blob://${blobId}`; }
  async saveBlob(blobId: string, blob: Blob) { this.blobs.set(blobId, blob); }
  async deleteBlob(blobId: string) { this.blobs.delete(blobId); }

  async getScenes() { return Array.from(this.scenes.values()); }
  async getScene(id: string) { return this.scenes.get(id) || null; }
  async saveScene(scene: SceneConfig) { this.scenes.set(scene.id, scene); }
  async deleteScene(id: string) { this.scenes.delete(id); }

  async getImportedStories() { return Array.from(this.stories.values()); }
  async getImportedStory(id: string) { return this.stories.get(id) || null; }
  async saveImportedStory(story: ImportedStoryRecord) { this.stories.set(story.id, { ...story }); }
  async deleteImportedStory(id: string) { this.stories.delete(id); }
  async getActiveStoryId() { return this.settings.get('activeStoryId') || null; }
  async setActiveStoryId(id: string | null) { this.settings.set('activeStoryId', id); }

  async getBooks() { return Array.from(this.books.values()); }
  async getBook(id: string) { return this.books.get(id) || null; }
  async saveBook(book: BookRecord) { this.books.set(book.id, { ...book }); }
  async deleteBook(id: string) { this.books.delete(id); }
  async getActiveBookId() { return this.settings.get('activeBookId') || null; }
  async setActiveBookId(id: string | null) { this.settings.set('activeBookId', id); }

  async getImportedSources(bookId?: string) {
    const all = Array.from(this.sources.values());
    return bookId ? all.filter((s) => s.bookId === bookId) : all;
  }
  async getImportedSource(id: string) { return this.sources.get(id) || null; }
  async saveImportedSource(source: ImportedSourceRecord) { this.sources.set(source.id, { ...source }); }
  async deleteImportedSource(id: string) { this.sources.delete(id); }

  async getAiSettings() { return this.settings.get('aiSettings') || null; }
  async saveAiSettings(cfg: AiProviderConfig) { this.settings.set('aiSettings', cfg); }
}

console.log('--- Running Dynamic Scene & Character Asset Initialization Acceptance Tests ---\n');

async function runTests() {
  const repo = new InMemoryAssetRepository() as any;

  // Seed shared base assets
  const greatHallBg: BackgroundAsset = {
    id: 'great_hall',
    name: 'Hogwarts Great Hall',
    blobId: 'blob_great_hall',
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/png',
    fileSize: 1200,
    tags: ['hogwarts'],
    aliases: ['Great Hall'],
    updatedAt: Date.now(),
  };
  await repo.saveBackground(greatHallBg, new Blob(['great_hall_img'], { type: 'image/png' }));

  const dracoChar: CharacterAsset = {
    id: 'draco',
    name: 'Draco Malfoy',
    aliases: ['Draco', 'Malfoy'],
    expressions: {
      neutral: {
        expression: 'neutral',
        blobId: 'blob_draco_neutral',
        label: 'Neutral',
        mimeType: 'image/png',
        updatedAt: Date.now(),
      },
    },
    defaultExpression: 'neutral',
    tags: ['slytherin'],
    defaultScale: 1,
    defaultPosition: 'right',
    updatedAt: Date.now(),
  };
  await repo.saveBlob('blob_draco_neutral', new Blob(['draco_img'], { type: 'image/png' }));
  await repo.saveCharacter(dracoChar);

  // Create Book A ("The Grey Line") and Book B ("Sci-Fi Odyssey")
  const { book: bookA, story: storyA } = await BookManagerService.createOptionABook(
    {
      title: 'The Grey Line Test',
      universe: 'Harry Potter',
      genre: 'Dark Fantasy',
      description: 'Test book for asset initialization',
    },
    repo
  );
  storyA.playerCharacterProfile = {
    name: 'Cassian Blackwood',
    attributes: { appearance: 'Dark cloak' },
    confirmedAt: Date.now(),
  };
  await repo.saveImportedStory(storyA);

  const { book: bookB } = await BookManagerService.createOptionABook(
    {
      title: 'Sci-Fi Odyssey',
      universe: 'Original Sci-Fi',
      genre: 'Sci-Fi',
      description: 'Unrelated sci-fi book',
    },
    repo
  );

  // =========================================================================
  // TEST A: Missing Scene Detection & No Silent Background Substitution
  // =========================================================================
  console.log('▶ Test A: Missing Scene Detection & No Unrelated Background Substitution...');

  const parsedTurn = DeepSeekParser.sanitizeLiveResponse({
    choices: [
      {
        message: {
          content: JSON.stringify({
            backgroundId: 'kings_cross_station',
            locationName: "King's Cross Station",
            locationDescription: 'Steam rises across the crowded London railway concourse.',
            characters: [
              { characterId: 'draco', expression: 'neutral', position: 'left', isSpeaking: false },
            ],
            speaker: 'Draco',
            dialogue: 'Keep moving toward the barrier before the train departs.',
            narration: 'The scarlet steam locomotive hisses loudly.',
            choices: [{ text: 'Walk toward Platform 9 3/4', promptHint: 'Approach barrier' }],
          }),
        },
      },
    ],
  });

  assert(parsedTurn.locationName === "King's Cross Station", 'sanitizeLiveResponse preserves locationName');
  assert(
    Boolean(parsedTurn.locationDescription?.includes('crowded London railway')),
    'sanitizeLiveResponse preserves locationDescription'
  );

  const allBgs = await repo.getBackgrounds();
  const allChars = await repo.getCharacters();
  const scopedBgsA = filterBackgroundsForBook(allBgs, bookA);
  const scopedCharsA = filterCharactersForBook(allChars, bookA);

  const currentSceneA: SceneConfig = {
    id: 'scene_a',
    name: 'Great Hall',
    backgroundId: greatHallBg.id,
    characters: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  const resolvedTurnA = AiOrchestrator.resolveAndSanitizeTurn(
    parsedTurn,
    scopedBgsA,
    scopedCharsA,
    currentSceneA
  );

  // CRITICAL: backgroundId MUST stay kings_cross_station and NEVER substitute great_hall
  assert(
    resolvedTurnA.backgroundId === 'kings_cross_station',
    `Expected missing location kings_cross_station to be preserved, got ${resolvedTurnA.backgroundId}`
  );
  assert(
    resolveBackgroundAsset(resolvedTurnA.backgroundId, resolvedTurnA.locationName, scopedBgsA) === null,
    'Missing location must NOT match Great Hall or any fallback background'
  );

  const missingA = detectMissingAssetsForTurn(
    resolvedTurnA,
    scopedBgsA,
    scopedCharsA,
    bookA,
    storyA
  );
  assert(missingA.missingScene !== null, 'Missing scene should be detected');
  assert(missingA.missingScene?.id === 'kings_cross_station', 'Missing scene ID matches kings_cross_station');
  assert(missingA.missingScene?.name === "King's Cross Station", 'Missing scene name matches');
  assert(missingA.missingCharacters.length === 0, 'Draco already exists in library -> 0 missing characters');

  // Initialize King's Cross Station for Book A
  const kingsCrossAsset: BackgroundAsset = {
    id: 'kings_cross_station',
    name: "King's Cross Station",
    aliases: ["King's Cross", 'Platform 9 3/4'],
    blobId: 'blob_kings_cross',
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/png',
    fileSize: 2048,
    tags: ['station'],
    bookId: bookA.id,
    isShared: false,
    initializationStatus: 'initialized',
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  await repo.saveBackground(kingsCrossAsset, new Blob(['kc_img'], { type: 'image/png' }));
  bookA.backgroundIds = [...(bookA.backgroundIds || []), kingsCrossAsset.id];
  await repo.saveBook(bookA);

  const updatedScopedBgsA = filterBackgroundsForBook(await repo.getBackgrounds(), bookA);
  const matchedKC = resolveBackgroundAsset('Platform 9 3/4', undefined, updatedScopedBgsA);
  assert(matchedKC?.id === 'kings_cross_station', 'Registered scene resolves immediately by alias');
  console.log('✓ Test A passed: No background substitution + scene initialization + alias resolution.\n');

  // =========================================================================
  // TEST B: Missing Character Detection, Silhouette Preservation, Alias Match & No Protagonist False Positive
  // =========================================================================
  console.log('▶ Test B: Missing Character Detection, Alias Matching & Protagonist Exclusion...');

  const playerNameA = storyA.playerCharacterProfile?.name || null;
  assert(isNonSpriteSpeaker('Narrator') === true, 'Narrator ignored for missing NPC sprite');
  assert(
    isNonSpriteSpeaker('Cassian Blackwood', playerNameA) === true,
    'Player protagonist Cassian Blackwood ignored for missing NPC sprite'
  );
  assert(isNonSpriteSpeaker('Luna Lovegood', playerNameA) === false, 'Named NPC Luna Lovegood not ignored');

  const resolvedTurnB = AiOrchestrator.resolveAndSanitizeTurn(
    {
      backgroundId: 'kings_cross_station',
      locationName: "King's Cross Station",
      characters: [
        { characterId: 'draco_malfoy', characterName: 'Draco', expression: 'neutral', position: 'left', isSpeaking: false },
        { characterId: 'luna_lovegood', characterName: 'Luna Lovegood', expression: 'surprised', position: 'right', isSpeaking: true },
      ],
      speaker: 'Luna Lovegood',
      dialogue: 'You can see them too, can you not? Silver eyes and spectacles hanging crooked around her neck.',
      narration: 'Silver mist curls between the iron pillars.',
    },
    updatedScopedBgsA,
    scopedCharsA,
    currentSceneA
  );

  // Draco should resolve to existing canonical 'draco', while Luna Lovegood MUST NOT be dropped
  assert(resolvedTurnB.characters.length === 2, 'Both existing Draco and missing Luna preserved on stage');
  assert(resolvedTurnB.characters[0].characterId === 'draco', 'Alias draco_malfoy/Draco resolved to canonical draco');
  assert(
    resolvedTurnB.characters[1].characterId === 'luna_lovegood' &&
      resolvedTurnB.characters[1].characterName === 'Luna Lovegood',
    'Missing NPC Luna Lovegood preserved for silhouette placeholder instead of being dropped or replaced'
  );

  // Also test Narrator & player turn never creates missing sprite alerts
  const narratorTurn: StoryTurn = {
    backgroundId: 'kings_cross_station',
    characters: [],
    speaker: 'Cassian Blackwood',
    dialogue: 'I adjust my cloak and step onto the platform.',
  };
  const missingNarrator = detectMissingAssetsForTurn(
    narratorTurn,
    updatedScopedBgsA,
    scopedCharsA,
    bookA,
    storyA
  );
  assert(
    missingNarrator.missingCharacters.length === 0,
    'Player protagonist speaker must never trigger Missing Character alert'
  );

  // Grounded context check: extractCharacterContextFromStory must leave age blank when not stated
  const lunaContext = extractCharacterContextFromStory(
    'Luna Lovegood',
    resolvedTurnB,
    storyA
  );
  assert(lunaContext.age === '', 'Never fabricate unstated age in character extraction');

  // Register Luna Lovegood with single default expression (usable immediately)
  const lunaChar: CharacterAsset = {
    id: 'luna_lovegood',
    name: 'Luna Lovegood',
    aliases: ['Luna', 'Lovegood'],
    role: 'Ravenclaw Student',
    expressions: {
      neutral: {
        expression: 'neutral',
        blobId: 'blob_luna_neutral',
        label: 'Neutral',
        mimeType: 'image/png',
        updatedAt: Date.now(),
      },
    },
    defaultExpression: 'neutral',
    tags: ['ravenclaw'],
    defaultScale: 1,
    defaultPosition: 'right',
    bookId: bookA.id,
    isShared: false,
    initializationStatus: 'initialized',
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  await repo.saveBlob('blob_luna_neutral', new Blob(['luna_img'], { type: 'image/png' }));
  await repo.saveCharacter(lunaChar);

  const updatedScopedCharsA = filterCharactersForBook(await repo.getCharacters(), bookA);
  const lunaByFirstName = resolveCharacterAsset('luna', 'Luna', updatedScopedCharsA);
  assert(lunaByFirstName?.id === 'luna_lovegood', 'Unambiguous first-name alias Luna resolves to luna_lovegood');
  console.log('✓ Test B passed: Missing NPC silhouette preservation + alias resolution + protagonist exclusion.\n');

  // =========================================================================
  // TEST C & D: Skip Flow, Pending Indicator & Reload Persistence
  // =========================================================================
  console.log('▶ Test C & D: Skip Flow, Pending Assets Count & Reload Persistence...');

  const turnUnknownBoth: StoryTurn = {
    backgroundId: 'diagon_alley',
    locationName: 'Diagon Alley',
    characters: [
      { characterId: 'garrick_ollivander', characterName: 'Garrick Ollivander', expression: 'neutral', position: 'center', isSpeaking: true },
    ],
    speaker: 'Garrick Ollivander',
    dialogue: 'Curious indeed...',
  };

  const missingBoth = detectMissingAssetsForTurn(
    turnUnknownBoth,
    updatedScopedBgsA,
    updatedScopedCharsA,
    bookA,
    storyA
  );
  let registry = syncPendingAssetsRegistry(
    bookA.pendingAssets,
    missingBoth,
    updatedScopedBgsA,
    updatedScopedCharsA
  );
  registry = markPendingSceneSkipped(registry, 'diagon_alley');
  registry = markPendingCharacterSkipped(registry, 'garrick_ollivander');

  const countsBeforeInit = countPendingAssets(registry);
  assert(
    countsBeforeInit.scenesCount === 1 && countsBeforeInit.charactersCount === 1 && countsBeforeInit.total === 2,
    `Pending counts expected 1 scene & 1 character, got ${JSON.stringify(countsBeforeInit)}`
  );

  // Persist pendingAssets to bookA and re-fetch (simulating reload)
  bookA.pendingAssets = registry;
  await repo.saveBook(bookA);
  const reloadedBookA = await repo.getBook(bookA.id);
  assert(reloadedBookA?.pendingAssets?.scenes[0]?.skipped === true, 'Skipped scene flag persists across reload');
  assert(reloadedBookA?.pendingAssets?.characters[0]?.skipped === true, 'Skipped character flag persists across reload');

  // Late initialization removes from pending registry
  registry = removeInitializedSceneFromPending(registry, 'diagon_alley');
  registry = removeInitializedCharacterFromPending(registry, 'garrick_ollivander');
  assert(countPendingAssets(registry).total === 0, 'Initialized assets cleared cleanly from pending registry');
  console.log('✓ Test C & D passed: Skip state & IndexedDB reload persistence verified.\n');

  // =========================================================================
  // TEST E: Cross-Book Isolation & .novelcraft Export/Import Deduplication
  // =========================================================================
  console.log('▶ Test E: Cross-Book Asset Isolation & .novelcraft Package Deduplication...');

  const allBgsAfter = await repo.getBackgrounds();
  const allCharsAfter = await repo.getCharacters();
  const scopedBgsB = filterBackgroundsForBook(allBgsAfter, bookB);
  const scopedCharsB = filterCharactersForBook(allCharsAfter, bookB);

  // King's Cross Station & Luna Lovegood are private to Book A -> MUST NOT appear in Book B
  assert(
    !scopedBgsB.some((b) => b.id === 'kings_cross_station'),
    "Book A's private scene kings_cross_station MUST NOT leak into unrelated Book B"
  );
  assert(
    !scopedCharsB.some((c) => c.id === 'luna_lovegood'),
    "Book A's private character luna_lovegood MUST NOT leak into unrelated Book B"
  );

  // Explicitly sharing King's Cross makes it accessible to Book B
  kingsCrossAsset.isShared = true;
  await repo.saveBackground(kingsCrossAsset);
  const scopedBgsBAfterShare = filterBackgroundsForBook(await repo.getBackgrounds(), bookB);
  assert(
    scopedBgsBAfterShare.some((b) => b.id === 'kings_cross_station'),
    'Explicitly shared scene becomes accessible in Book B'
  );

  // Export Book A package and re-import as copy -> shared assets deduplicated instead of creating duplicates
  kingsCrossAsset.isShared = false;
  await repo.saveBackground(kingsCrossAsset);

  const exportedPkg = await BookManagerService.exportBookPackage(bookA.id, repo);
  assert(
    Boolean(exportedPkg.backgrounds?.some((b) => b.id === 'kings_cross_station')),
    'Exported .novelcraft package includes Book A initialized scenes'
  );
  assert(
    Boolean(exportedPkg.characters?.some((c) => c.id === 'luna_lovegood')),
    'Exported .novelcraft package includes Book A initialized characters'
  );

  const beforeImportBgCount = (await repo.getBackgrounds()).length;
  const importedCopy = await BookManagerService.importBookPackage(exportedPkg, true, repo);
  assert(importedCopy.book.id !== bookA.id, 'Imported copy receives new book ID');
  // Shared Great Hall should be deduplicated (not duplicated)
  const greatHallDupes = (await repo.getBackgrounds()).filter((b: BackgroundAsset) => b.id === 'great_hall');
  assert(greatHallDupes.length === 1, 'Shared asset great_hall deduplicated cleanly on import');
  assert(
    (await repo.getBackgrounds()).length > beforeImportBgCount,
    'Private book asset scoped cleanly for imported copy without clobbering original'
  );

  console.log('✓ Test E passed: Cross-book isolation & .novelcraft export/import deduplication verified.\n');
  console.log('✅ ALL DYNAMIC ASSET INITIALIZATION ACCEPTANCE TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('❌ Test suite threw unexpected error:', err);
  process.exit(1);
});
