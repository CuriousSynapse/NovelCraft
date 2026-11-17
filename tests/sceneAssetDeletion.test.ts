import { deleteSceneBackgroundAsset } from '../src/services/sceneAssetService';
import { BookManagerService } from '../src/services/bookManager';
import { IAssetRepository } from '../src/services/storage/assetRepository';
import {
  resolveBackgroundAsset,
  detectMissingAssetsForTurn,
  filterBackgroundsForBook,
} from '../src/services/assetMatcher';
import {
  BackgroundAsset,
  CharacterAsset,
  BookRecord,
  ImportedStoryRecord,
  ImportedSourceRecord,
  SceneConfig,
  AiProviderConfig,
  ExportPackage,
  StoryTurn,
} from '../src/types/vn';

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`❌ Assertion Failed: ${message}`);
    process.exit(1);
  }
}

class InMemoryAssetRepository implements IAssetRepository {
  public backgrounds: Map<string, BackgroundAsset> = new Map();
  public characters: Map<string, CharacterAsset> = new Map();
  public scenes: Map<string, SceneConfig> = new Map();
  public blobs: Map<string, Blob> = new Map();
  public stories: Map<string, ImportedStoryRecord> = new Map();
  public books: Map<string, BookRecord> = new Map();
  public sources: Map<string, ImportedSourceRecord> = new Map();
  public settings: Map<string, any> = new Map();
  public failNextDeleteBackgroundError: string | null = null;

  async getBackgrounds() {
    return Array.from(this.backgrounds.values()).map((b) => ({ ...b }));
  }
  async getBackground(id: string) {
    const bg = this.backgrounds.get(id);
    return bg ? { ...bg } : null;
  }
  async saveBackground(bg: BackgroundAsset, blob?: Blob) {
    this.backgrounds.set(bg.id, { ...bg });
    if (blob) this.blobs.set(bg.blobId, blob);
  }
  async deleteBackground(id: string) {
    if (this.failNextDeleteBackgroundError) {
      const msg = this.failNextDeleteBackgroundError;
      this.failNextDeleteBackgroundError = null;
      throw new Error(msg);
    }
    const bg = this.backgrounds.get(id);
    if (!bg) {
      throw new Error(`Scene background "${id}" does not exist in IndexedDB.`);
    }
    const isBlobShared = Array.from(this.backgrounds.values()).some(
      (other) => other.id !== id && other.blobId === bg.blobId
    );
    this.backgrounds.delete(id);
    if (bg.blobId && !isBlobShared) {
      this.blobs.delete(bg.blobId);
    }
  }

  async getCharacters() {
    return Array.from(this.characters.values());
  }
  async getCharacter(id: string) {
    return this.characters.get(id) || null;
  }
  async saveCharacter(char: CharacterAsset) {
    this.characters.set(char.id, { ...char });
  }
  async saveCharacterExpression(charId: string, slug: string, label: string, blob: Blob) {
    const char = this.characters.get(charId);
    if (char) {
      const blobId = `blob_${charId}_${slug}`;
      this.blobs.set(blobId, blob);
      char.expressions[slug] = {
        expression: slug,
        label,
        blobId,
        mimeType: 'image/png',
        updatedAt: Date.now(),
      };
    }
  }
  async deleteCharacterExpression(charId: string, slug: string) {
    const char = this.characters.get(charId);
    if (char) delete char.expressions[slug];
  }
  async deleteCharacter(id: string) {
    this.characters.delete(id);
  }

  async getBlob(blobId: string) {
    return this.blobs.get(blobId) || null;
  }
  async getBlobUrl(blobId: string) {
    return this.blobs.has(blobId) ? `blob://${blobId}` : null;
  }
  async saveBlob(blobId: string, blob: Blob) {
    this.blobs.set(blobId, blob);
  }
  async deleteBlob(blobId: string) {
    this.blobs.delete(blobId);
  }

  async getScenes() {
    return Array.from(this.scenes.values()).map((s) => ({ ...s }));
  }
  async getScene(id: string) {
    const s = this.scenes.get(id);
    return s ? { ...s } : null;
  }
  async saveScene(scene: SceneConfig) {
    this.scenes.set(scene.id, JSON.parse(JSON.stringify(scene)));
  }
  async deleteScene(id: string) {
    this.scenes.delete(id);
  }

  async getImportedStories(): Promise<ImportedStoryRecord[]> {
    return Array.from(this.stories.values()).map((s) => JSON.parse(JSON.stringify(s)));
  }
  async getImportedStory(id: string): Promise<ImportedStoryRecord | null> {
    const s = this.stories.get(id);
    return s ? JSON.parse(JSON.stringify(s)) : null;
  }
  async saveImportedStory(story: ImportedStoryRecord) {
    this.stories.set(story.id, JSON.parse(JSON.stringify(story)));
  }
  async deleteImportedStory(id: string) {
    this.stories.delete(id);
  }
  async getActiveStoryId() {
    return this.settings.get('active_story_id') || null;
  }
  async setActiveStoryId(id: string | null) {
    if (id) this.settings.set('active_story_id', id);
    else this.settings.delete('active_story_id');
  }
  async repairPollutedStories() {
    return { repairedCount: 0 };
  }

  async getImportedSources(bookId?: string) {
    const list = Array.from(this.sources.values());
    return bookId ? list.filter((s) => s.bookId === bookId) : list;
  }
  async getImportedSource(id: string) {
    return this.sources.get(id) || null;
  }
  async saveImportedSource(source: ImportedSourceRecord) {
    this.sources.set(source.id, { ...source });
  }
  async deleteImportedSource(id: string) {
    this.sources.delete(id);
  }
  async migrateToUnifiedBookSources() {
    return { migratedCount: 0, backupKey: 'noop' };
  }

  async getBooks(): Promise<BookRecord[]> {
    return Array.from(this.books.values()).map((b) => JSON.parse(JSON.stringify(b)));
  }
  async getBook(id: string): Promise<BookRecord | null> {
    const b = this.books.get(id);
    return b ? JSON.parse(JSON.stringify(b)) : null;
  }
  async saveBook(book: BookRecord) {
    this.books.set(book.id, JSON.parse(JSON.stringify(book)));
  }
  async deleteBook(id: string) {
    this.books.delete(id);
  }
  async getActiveBookId() {
    return this.settings.get('active_book_id') || null;
  }
  async setActiveBookId(id: string | null) {
    if (id) this.settings.set('active_book_id', id);
    else this.settings.delete('active_book_id');
  }
  async backupPreMigration() {
    return { timestamp: Date.now(), storyCount: 0, backupKey: 'backup' };
  }
  async getPreMigrationBackup() {
    return null;
  }
  async migrateExistingStoryToBook1() {
    return null;
  }

  async getAiSettings() {
    return (this.settings.get('ai_config') as AiProviderConfig) || null;
  }
  async saveAiSettings(s: AiProviderConfig) {
    this.settings.set('ai_config', s);
  }
  async getSetting<T = any>(key: string): Promise<T | null> {
    return this.settings.has(key) ? (this.settings.get(key) as T) : null;
  }
  async saveSetting<T = any>(key: string, value: T) {
    this.settings.set(key, value);
  }

  async exportPackage(): Promise<ExportPackage> {
    return { version: 1, exportedAt: new Date().toISOString(), backgrounds: [], characters: [], scenes: [] };
  }
  async importPackage() {
    return { importedBgs: 0, importedChars: 0, importedScenes: 0 };
  }
  async getStorageEstimate() {
    return { usedBytes: 0, quotaBytes: 1000, percent: 0 };
  }
  async clearAll() {
    this.backgrounds.clear();
    this.characters.clear();
    this.scenes.clear();
    this.blobs.clear();
    this.stories.clear();
    this.books.clear();
    this.settings.clear();
  }
}

async function runTests() {
  console.log('--- Running Scene Asset Deletion Acceptance Tests ---\n');
  const repo = new InMemoryAssetRepository();
  const now = Date.now();

  const mkBlob = (label: string) => new Blob([`image:${label}`], { type: 'image/png' });

  // Seed 3 scene backgrounds: 1 unused, 1 assigned to Book 1, 1 shared across Book 1 & Book 2
  const unusedBg: BackgroundAsset = {
    id: 'unused_meadow',
    name: 'Sunlit Meadow (Unused)',
    blobId: 'bg_unused_meadow',
    tags: ['exterior'],
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/png',
    fileSize: 512,
    isShared: true,
    updatedAt: now,
  };
  const hospitalBg: BackgroundAsset = {
    id: 'hospital_wing',
    name: 'Hogwarts Hospital Wing (Night)',
    blobId: 'bg_hospital_wing',
    description: 'Moonlit infirmary ward',
    aliases: ['Infirmary'],
    tags: ['hospital', 'night'],
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/png',
    fileSize: 1024,
    isShared: true,
    updatedAt: now,
  };
  const greatHallBg: BackgroundAsset = {
    id: 'great_hall',
    name: 'The Great Hall (Enchanted Dusk)',
    blobId: 'bg_great_hall',
    description: 'Floating candles above stone tables',
    tags: ['hall'],
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/png',
    fileSize: 1024,
    isShared: true,
    updatedAt: now,
  };

  await repo.saveBackground(unusedBg, mkBlob('unused'));
  await repo.saveBackground(hospitalBg, mkBlob('hospital'));
  await repo.saveBackground(greatHallBg, mkBlob('great_hall'));

  // Seed Book 1 ("The Grey Line") assigned to hospital_wing, and Book 2 ("Starlight") assigned to great_hall
  const story1: ImportedStoryRecord = {
    id: 'story_1',
    title: 'The Grey Line',
    createdAt: now,
    updatedAt: now,
    transcriptFileName: 'grey_line.json',
    originalTranscriptJson: '{}',
    parsedMessages: [
      { id: 'm1', role: 'user', speaker: 'Player', content: 'I check the lantern.' },
      { id: 'm2', role: 'assistant', speaker: 'Narrator', content: 'Silver moonlight crosses the floor.' },
    ],
    hasStoryBible: true,
    originalStoryBibleText: 'Canon rules preserved.',
    editedStoryBibleText: 'Canon rules preserved.',
    editableSummary: 'Hospital vigil.',
    extractedContinuityRules: ['Madam Pomfrey patrols at midnight.'],
    extractedCharacterProfiles: [],
    detectedCharacters: ['Draco'],
    potentialConflicts: [],
    continuationPoint: {
      lastSpeaker: 'Narrator',
      lastDialogue: 'Silver moonlight crosses the floor.',
      backgroundId: 'hospital_wing',
      characters: [],
    },
  };

  const story2: ImportedStoryRecord = {
    id: 'story_2',
    title: 'Starlight',
    createdAt: now,
    updatedAt: now,
    transcriptFileName: 'starlight.json',
    originalTranscriptJson: '{}',
    parsedMessages: [
      { id: 'm3', role: 'assistant', speaker: 'Narrator', content: 'Candles hover overhead.' },
    ],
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
      lastDialogue: 'Candles hover overhead.',
      backgroundId: 'great_hall',
      characters: [],
    },
  };

  const book1: BookRecord = {
    id: 'book_1',
    title: 'The Grey Line',
    description: 'Harry Potter drama',
    universe: 'Harry Potter',
    genre: 'Dark Fantasy',
    status: 'in_progress',
    createdAt: now,
    updatedAt: now,
    lastPlayedAt: now,
    activeStoryId: 'story_1',
    characterIds: [],
    backgroundIds: ['hospital_wing', 'great_hall', 'unused_meadow'],
  };

  const book2: BookRecord = {
    id: 'book_2',
    title: 'Starlight',
    description: 'Second book',
    universe: 'Fantasy',
    genre: 'Adventure',
    status: 'in_progress',
    createdAt: now,
    updatedAt: now,
    lastPlayedAt: now,
    activeStoryId: 'story_2',
    characterIds: [],
    backgroundIds: ['great_hall'],
  };

  await repo.saveImportedStory(story1);
  await repo.saveImportedStory(story2);
  await repo.saveBook(book1);
  await repo.saveBook(book2);

  // Saved scene referencing hospital_wing
  const savedScene: SceneConfig = {
    id: 'scene_infirmary',
    name: 'Infirmary Check',
    backgroundId: 'hospital_wing',
    characters: [],
    createdAt: now,
    updatedAt: now,
  };
  await repo.saveScene(savedScene);

  // TEST 1 & 2: Delete an unused scene background and verify removal + blob cleanup
  console.log('Test 1 & 2: Deleting unused scene background...');
  const res1 = await deleteSceneBackgroundAsset('unused_meadow', repo);
  assert(res1.deletedId === 'unused_meadow', 'Expected deletedId to be unused_meadow');
  assert((await repo.getBackground('unused_meadow')) === null, 'unused_meadow should be gone from storage');
  assert((await repo.getBlob('bg_unused_meadow')) === null, 'unused_meadow blob should be deleted');
  assert((await repo.getBackgrounds()).length === 2, 'Remaining 2 scene backgrounds should stay intact');
  const book1After1 = await repo.getBook('book_1');
  assert(
    !book1After1?.backgroundIds?.includes('unused_meadow'),
    'unused_meadow ID should be pruned from book1.backgroundIds'
  );
  console.log('✓ Test 1 & 2 passed.\n');

  // TEST 3 & 4 & 5: Delete a background currently assigned to an active book story & saved scene
  console.log('Test 3, 4 & 5: Deleting background currently assigned to active story and saved scene...');
  const res2 = await deleteSceneBackgroundAsset('hospital_wing', repo);
  assert(res2.affectedStoriesCount === 1, `Expected 1 affected story, got ${res2.affectedStoriesCount}`);
  assert(res2.affectedScenesCount === 1, `Expected 1 affected saved scene, got ${res2.affectedScenesCount}`);
  assert((await repo.getBackground('hospital_wing')) === null, 'hospital_wing must be deleted');

  const reloadedStory1 = await repo.getImportedStory('story_1');
  assert(reloadedStory1 !== null, 'Story 1 must remain intact');
  assert(reloadedStory1!.parsedMessages.length === 2, 'Existing story history must NOT be modified');
  assert(
    reloadedStory1!.continuationPoint.backgroundId === '',
    'Deleted backgroundId must be cleared safely instead of leaving a broken ref'
  );
  assert(
    reloadedStory1!.continuationPoint.locationName === 'Hogwarts Hospital Wing (Night)',
    'Location name should be preserved for missing-background placeholder'
  );
  assert(
    (reloadedStory1!.pendingAssets?.scenes || []).some((s) => s.id === 'hospital_wing'),
    'Deleted scene should be queued in story pendingAssets for re-initialization'
  );

  const reloadedBook1 = await repo.getBook('book_1');
  assert(
    (reloadedBook1?.pendingAssets?.scenes || []).some((s) => s.id === 'hospital_wing'),
    'Deleted scene should be queued in book pendingAssets'
  );

  // Verify resolution in Story Play returns null (displays FallbackBackground placeholder, never substitutes great_hall)
  const allRemainingBgs = await repo.getBackgrounds();
  const book1Bgs = filterBackgroundsForBook(allRemainingBgs, reloadedBook1);
  const turn: StoryTurn = {
    backgroundId: reloadedStory1!.continuationPoint.backgroundId,
    locationName: reloadedStory1!.continuationPoint.locationName,
    locationDescription: reloadedStory1!.continuationPoint.locationDescription,
    characters: [],
    speaker: reloadedStory1!.continuationPoint.lastSpeaker,
    dialogue: reloadedStory1!.continuationPoint.lastDialogue,
  };
  const resolvedBg = resolveBackgroundAsset(turn.backgroundId, turn.locationName, book1Bgs);
  assert(resolvedBg === null, 'Deleted scene must NOT silently substitute an unrelated background');
  const detectedMissing = detectMissingAssetsForTurn(turn, book1Bgs, [], reloadedBook1, reloadedStory1);
  assert(
    detectedMissing.missingScene?.name === 'Hogwarts Hospital Wing (Night)',
    'detectMissingAssetsForTurn must recognize the missing scene for placeholder + init flow'
  );

  const reloadedSavedScene = await repo.getScene('scene_infirmary');
  assert(reloadedSavedScene?.backgroundId === '', 'Saved scene backgroundId should be cleared safely');
  console.log('✓ Test 3, 4 & 5 passed.\n');

  // TEST 6 & 7: Verify Book 2 and remaining assets are unaffected + deleted asset absent from .novelcraft export
  console.log('Test 6 & 7: Verifying isolation for other books and .novelcraft export exclusion...');
  const reloadedBook2 = await repo.getBook('book_2');
  const reloadedStory2 = await repo.getImportedStory('story_2');
  assert(reloadedBook2?.backgroundIds?.includes('great_hall') === true, 'Book 2 backgroundIds untouched');
  assert(
    reloadedStory2?.continuationPoint.backgroundId === 'great_hall',
    'Book 2 active scene background untouched'
  );
  assert((await repo.getBackground('great_hall')) !== null, 'great_hall must remain intact');

  const pkg1 = await BookManagerService.exportBookPackage('book_1', repo);
  assert(
    !(pkg1.backgrounds || []).some((b) => b.id === 'hospital_wing' || b.id === 'unused_meadow'),
    'Deleted backgrounds must NOT be included in newly exported .novelcraft packages'
  );
  assert(
    (pkg1.backgrounds || []).some((b) => b.id === 'great_hall'),
    'Remaining accessible background must still be included in .novelcraft export'
  );
  console.log('✓ Test 6 & 7 passed.\n');

  // TEST 8: Error handling — if storage deletion fails, asset stays visible and references stay intact
  console.log('Test 8: Verifying error handling leaves asset and books intact on failure...');
  repo.failNextDeleteBackgroundError = 'Simulated IndexedDB write failure';
  let caughtErr: Error | null = null;
  try {
    await deleteSceneBackgroundAsset('great_hall', repo);
  } catch (e: any) {
    caughtErr = e;
  }
  assert(caughtErr !== null && caughtErr.message.includes('Simulated IndexedDB write failure'), 'Error must propagate');
  assert((await repo.getBackground('great_hall')) !== null, 'Asset must remain visible when deletion fails');
  const book2AfterFail = await repo.getBook('book_2');
  const story2AfterFail = await repo.getImportedStory('story_2');
  assert(
    book2AfterFail?.backgroundIds?.includes('great_hall') === true &&
      story2AfterFail?.continuationPoint.backgroundId === 'great_hall',
    'Book and story references must remain intact when deletion fails'
  );
  console.log('✓ Test 8 passed.\n');

  console.log('🎉 ALL SCENE ASSET DELETION ACCEPTANCE TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('Test runner crashed:', err);
  process.exit(1);
});
