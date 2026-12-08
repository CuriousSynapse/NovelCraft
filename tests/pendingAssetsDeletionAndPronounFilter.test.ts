import {
  dismissPendingSceneAndPersist,
  dismissPendingCharacterAndPersist,
  persistPendingAssetsRegistryUpdate,
} from '../src/services/pendingAssetsService';
import {
  detectMissingAssetsForTurn,
  syncPendingAssetsRegistry,
  isNonSpriteSpeaker,
  isPronounOrNarrativeFragment,
  isSceneDismissedInPending,
  isCharacterDismissedInPending,
  removeInitializedCharacterFromPending,
  removeInitializedSceneFromPending,
} from '../src/services/assetMatcher';
import { DeepSeekParser } from '../src/services/deepseekParser';
import { AiOrchestrator } from '../src/services/aiOrchestrator';
import { StoryImporterService } from '../src/services/storyImporter';
import { directStoryPlayStage } from '../src/services/storyStageDirector';
import { IAssetRepository } from '../src/services/storage/assetRepository';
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
  PendingAssetsRegistry,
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

  public failNextSaveBookError: string | null = null;
  public failNextSaveStoryError: string | null = null;
  public deleteCharacterCalls = 0;
  public deleteBackgroundCalls = 0;
  public deleteSceneCalls = 0;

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
    this.deleteBackgroundCalls++;
    this.backgrounds.delete(id);
  }

  async getCharacters() {
    return Array.from(this.characters.values()).map((c) => ({ ...c }));
  }
  async getCharacter(id: string) {
    const c = this.characters.get(id);
    return c ? { ...c } : null;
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
    this.deleteCharacterCalls++;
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
    this.scenes.set(scene.id, { ...scene });
  }
  async deleteScene(id: string) {
    this.deleteSceneCalls++;
    this.scenes.delete(id);
  }

  async getImportedStories() {
    return Array.from(this.stories.values()).map((s) => ({ ...s }));
  }
  async getImportedStory(id: string) {
    const s = this.stories.get(id);
    return s ? { ...s } : null;
  }
  async saveImportedStory(story: ImportedStoryRecord) {
    if (this.failNextSaveStoryError) {
      const msg = this.failNextSaveStoryError;
      this.failNextSaveStoryError = null;
      throw new Error(msg);
    }
    this.stories.set(story.id, structuredClone(story));
  }
  async deleteImportedStory(id: string) {
    this.stories.delete(id);
  }
  async getActiveStoryId() {
    return this.settings.get('activeStoryId') || null;
  }
  async setActiveStoryId(id: string | null) {
    this.settings.set('activeStoryId', id);
  }
  async repairPollutedStories() {
    return { repairedCount: 0 };
  }

  async getImportedSources(bookId?: string) {
    const all = Array.from(this.sources.values());
    return bookId ? all.filter((s) => s.bookId === bookId) : all;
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
    return { migratedCount: 0, backupKey: '' };
  }

  async getBooks() {
    return Array.from(this.books.values()).map((b) => ({ ...b }));
  }
  async getBook(id: string) {
    const b = this.books.get(id);
    return b ? structuredClone(b) : null;
  }
  async saveBook(book: BookRecord) {
    if (this.failNextSaveBookError) {
      const msg = this.failNextSaveBookError;
      this.failNextSaveBookError = null;
      throw new Error(msg);
    }
    this.books.set(book.id, structuredClone(book));
  }
  async deleteBook(id: string) {
    this.books.delete(id);
  }
  async getActiveBookId() {
    return this.settings.get('activeBookId') || null;
  }
  async setActiveBookId(id: string | null) {
    this.settings.set('activeBookId', id);
  }
  async backupPreMigration() {
    return { timestamp: Date.now(), storyCount: 0, backupKey: '' };
  }
  async getPreMigrationBackup() {
    return null;
  }
  async migrateExistingStoryToBook1() {
    return null;
  }

  async getAiSettings() {
    return this.settings.get('aiSettings') || null;
  }
  async saveAiSettings(cfg: AiProviderConfig) {
    this.settings.set('aiSettings', cfg);
  }
  async getSetting<T = any>(key: string): Promise<T | null> {
    return (this.settings.get(key) as T) || null;
  }
  async saveSetting<T = any>(key: string, value: T) {
    this.settings.set(key, value);
  }
  async exportPackage(): Promise<ExportPackage> {
    return { version: 1, exportedAt: '', backgrounds: [], characters: [], scenes: [] };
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
    this.stories.clear();
    this.books.clear();
  }
}

console.log('--- Running Pending Missing Assets Deletion & Pronoun Filtering Tests ---\n');

async function runTests() {
  const repo = new InMemoryAssetRepository();
  const now = Date.now();

  // Seed initialized assets + book + story (including legitimate & malformed pending entries)
  const initializedBg: BackgroundAsset = {
    id: 'great_hall',
    name: 'Hogwarts Great Hall',
    blobId: 'blob_gh',
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    tags: [],
    mimeType: 'image/png',
    fileSize: 1024,
    bookId: 'book_1',
    createdAt: now,
    updatedAt: now,
  };
  const initializedChar: CharacterAsset = {
    id: 'draco_malfoy',
    name: 'Draco Malfoy',
    aliases: ['Draco'],
    expressions: {
      neutral: { expression: 'neutral', label: 'Neutral', blobId: 'blob_draco', mimeType: 'image/png', updatedAt: now },
    },
    defaultExpression: 'neutral',
    defaultPosition: 'center',
    defaultScale: 1,
    bookId: 'book_1',
    createdAt: now,
    updatedAt: now,
  };
  const initializedScene: SceneConfig = {
    id: 'scene_gh',
    name: 'Great Hall Scene',
    backgroundId: 'great_hall',
    characters: [{ characterId: 'draco_malfoy', expression: 'neutral', position: 'center' }],
    lighting: 'day',
    bookId: 'book_1',
    createdAt: now,
    updatedAt: now,
  };

  await repo.saveBackground(initializedBg);
  await repo.saveCharacter(initializedChar);
  await repo.saveScene(initializedScene);

  const initialPending: PendingAssetsRegistry = {
    scenes: [
      {
        id: 'astronomy_tower',
        name: 'Astronomy Tower',
        aliases: ['Astronomy Tower'],
        description: 'Windy stone parapet under the stars',
        detectedAt: now,
      },
      {
        id: '',
        name: 'Unnamed Corridor',
        aliases: [],
        description: 'Malformed empty-id scene',
        detectedAt: now,
      },
      {
        id: '???',
        name: 'Mystery Alcove',
        aliases: [],
        description: 'Malformed punctuation-id scene',
        detectedAt: now,
      },
    ],
    characters: [
      {
        id: 'she',
        name: 'She',
        aliases: ['She', 'she'],
        description: 'Pronoun artifact from older turn',
        detectedAt: now,
      },
      {
        id: 'blaise_zabini',
        name: 'Blaise Zabini',
        aliases: ['Blaise'],
        description: 'Legitimate uninitialized character',
        detectedAt: now,
      },
      {
        id: '',
        name: 'Ghost Whisper',
        aliases: [],
        description: 'Malformed empty-id char 1',
        detectedAt: now,
      },
      {
        id: '',
        name: 'Another Stranger',
        aliases: [],
        description: 'Malformed empty-id char 2',
        detectedAt: now,
      },
      {
        // Pending entry that happens to share name with an initialized character
        id: 'draco_alt_pending',
        name: 'Draco Malfoy',
        aliases: ['Draco Malfoy'],
        description: 'Duplicate pending entry sharing initialized character name',
        detectedAt: now,
      },
    ],
  };

  const book: BookRecord = {
    id: 'book_1',
    title: 'Test Book',
    description: 'Test book description',
    genre: 'Fantasy',
    universe: 'Original',
    status: 'in_progress',
    activeStoryId: 'story_1',
    characterIds: ['draco_malfoy'],
    backgroundIds: ['great_hall'],
    pendingAssets: structuredClone(initialPending),
    lastPlayedAt: now,
    createdAt: now,
    updatedAt: now,
  };

  const story: ImportedStoryRecord = {
    id: 'story_1',
    title: 'Test Story',
    transcriptFileName: 'test.json',
    originalTranscriptJson: '[]',
    originalStoryBibleText: '',
    editedStoryBibleText: '',
    editableSummary: '',
    hasStoryBible: false,
    extractedContinuityRules: [],
    extractedCharacterProfiles: [],
    potentialConflicts: [],
    parsedMessages: [
      {
        id: 'msg_1',
        role: 'assistant',
        speaker: 'Draco Malfoy',
        content: 'Do not keep me waiting.',
        timestamp: now,
        classification: 'dialogue',
      },
    ],
    detectedCharacters: ['Draco Malfoy'],
    pendingAssets: structuredClone(initialPending),
    continuationPoint: {
      locationName: 'Astronomy Tower',
      backgroundId: 'astronomy_tower',
      lastDialogue: 'Meet me at the parapet.',
      lastSpeaker: 'Blaise Zabini',
      characters: [{ characterId: 'blaise_zabini', characterName: 'Blaise Zabini', expression: 'neutral', position: 'right' }],
    },
    createdAt: now,
    updatedAt: now,
  };

  await repo.saveBook(book);
  await repo.saveImportedStory(story);

  // =========================================================================
  // 1. Delete legacy malformed pronoun entry "She" (id: "she") & verify persistence
  // =========================================================================
  const res1 = await dismissPendingCharacterAndPersist({
    characterId: 'she',
    characterName: 'She',
    currentRegistry: initialPending,
    activeBook: book,
    activeStory: story,
    repo,
  });

  assert(
    !res1.nextRegistry.characters.some((c) => c.id === 'she' || c.name === 'She'),
    'Pending character "She" should be removed from returned registry immediately'
  );
  assert(
    isCharacterDismissedInPending(res1.nextRegistry, 'she', 'She'),
    'Dismissed registry must record "she" / "She"'
  );

  const savedBookAfter1 = await repo.getBook('book_1');
  const savedStoryAfter1 = await repo.getImportedStory('story_1');
  assert(
    Boolean(savedBookAfter1 && !savedBookAfter1.pendingAssets?.characters.some((c) => c.id === 'she')),
    'BookRecord in repository should have "She" removed'
  );
  assert(
    Boolean(savedStoryAfter1 && !savedStoryAfter1.pendingAssets?.characters.some((c) => c.id === 'she')),
    'ImportedStoryRecord in repository should have "She" removed'
  );

  // =========================================================================
  // 2. Delete legitimate uninitialized character ("Blaise Zabini") while STILL on currentTurn
  // =========================================================================
  const currentTurnWithDeletedAssets: StoryTurn = {
    backgroundId: 'astronomy_tower',
    locationName: 'Astronomy Tower',
    characters: [
      { characterId: 'draco_malfoy', characterName: 'Draco Malfoy', expression: 'neutral', position: 'left' },
      { characterId: 'blaise_zabini', characterName: 'Blaise Zabini', expression: 'neutral', position: 'right' },
      { characterId: 'she', characterName: 'She', expression: 'neutral', position: 'right' },
    ],
    narration: 'Draco glanced across the Astronomy Tower.',
    dialogue: 'You came after all.',
    speaker: 'Blaise Zabini',
    choices: [],
  };

  const res2 = await dismissPendingCharacterAndPersist({
    characterId: 'blaise_zabini',
    characterName: 'Blaise Zabini',
    currentRegistry: res1.nextRegistry,
    activeBook: res1.updatedBook,
    activeStory: res1.updatedStory,
    repo,
  });

  const res3 = await dismissPendingSceneAndPersist({
    sceneId: 'astronomy_tower',
    sceneName: 'Astronomy Tower',
    currentRegistry: res2.nextRegistry,
    activeBook: res2.updatedBook,
    activeStory: res2.updatedStory,
    repo,
  });

  // Simulate StoryEngine re-detecting missing assets on render for the exact same active turn
  const missingOnTurn = detectMissingAssetsForTurn(
    currentTurnWithDeletedAssets,
    [initializedBg],
    [initializedChar],
    res3.updatedBook,
    res3.updatedStory
  );
  assert(
    !missingOnTurn.missingCharacters.some((c) => c.id === 'she' || c.name.toLowerCase() === 'she'),
    'detectMissingAssetsForTurn must never re-register pronoun "She" even when present in turn.characters'
  );

  const syncedAfterDelete = syncPendingAssetsRegistry(
    res3.nextRegistry,
    missingOnTurn,
    [initializedBg],
    [initializedChar]
  );

  assert(
    !syncedAfterDelete.characters.some((c) => c.id === 'blaise_zabini'),
    'Dismissed character "Blaise Zabini" must NOT be re-added on subsequent syncPendingAssetsRegistry even if still on currentTurn'
  );
  assert(
    !syncedAfterDelete.scenes.some((s) => s.id === 'astronomy_tower'),
    'Dismissed scene "Astronomy Tower" must NOT be re-added on subsequent syncPendingAssetsRegistry even if still on currentTurn'
  );
  assert(
    isSceneDismissedInPending(syncedAfterDelete, 'astronomy_tower', 'Astronomy Tower'),
    'Dismissed scene ID remains recorded across sync'
  );

  // Re-initializing a previously dismissed character clears it cleanly from dismissedCharacterIds
  const clearedAfterInit = removeInitializedCharacterFromPending(
    syncedAfterDelete,
    'blaise_zabini',
    'Blaise Zabini'
  );
  assert(
    !isCharacterDismissedInPending(clearedAfterInit, 'blaise_zabini', 'Blaise Zabini'),
    'Initializing a character clears its dismissed flag'
  );
  const clearedSceneAfterInit = removeInitializedSceneFromPending(
    clearedAfterInit,
    'astronomy_tower',
    'Astronomy Tower'
  );
  assert(
    !isSceneDismissedInPending(clearedSceneAfterInit, 'astronomy_tower', 'Astronomy Tower'),
    'Initializing a scene clears its dismissed flag'
  );

  // =========================================================================
  // 3. Delete malformed entries (empty ID, punctuation-only ID) selectively
  // =========================================================================
  const resMalformedChar = await dismissPendingCharacterAndPersist({
    characterId: '',
    characterName: 'Ghost Whisper',
    currentRegistry: res3.nextRegistry,
    activeBook: res3.updatedBook,
    activeStory: res3.updatedStory,
    repo,
  });
  assert(
    !resMalformedChar.nextRegistry.characters.some((c) => c.name === 'Ghost Whisper'),
    'Malformed empty-ID character "Ghost Whisper" should be deleted'
  );
  assert(
    resMalformedChar.nextRegistry.characters.some((c) => c.name === 'Another Stranger'),
    'Deleting one malformed empty-ID character must NOT delete other unrelated empty-ID characters'
  );

  const resMalformedScene = await dismissPendingSceneAndPersist({
    sceneId: '???',
    sceneName: 'Mystery Alcove',
    currentRegistry: resMalformedChar.nextRegistry,
    activeBook: resMalformedChar.updatedBook,
    activeStory: resMalformedChar.updatedStory,
    repo,
  });
  assert(
    !resMalformedScene.nextRegistry.scenes.some((s) => s.name === 'Mystery Alcove'),
    'Malformed punctuation-ID scene "Mystery Alcove" ("???") should be deleted'
  );
  assert(
    resMalformedScene.nextRegistry.scenes.some((s) => s.name === 'Unnamed Corridor'),
    'Other malformed scene "Unnamed Corridor" must stay intact'
  );

  // =========================================================================
  // 4. Reference safety: deleting pending entries never deletes initialized assets or history
  // =========================================================================
  const resDracoPending = await dismissPendingCharacterAndPersist({
    characterId: 'draco_alt_pending',
    characterName: 'Draco Malfoy',
    currentRegistry: resMalformedScene.nextRegistry,
    activeBook: resMalformedScene.updatedBook,
    activeStory: resMalformedScene.updatedStory,
    repo,
  });

  assert(
    repo.deleteCharacterCalls === 0 &&
      repo.deleteBackgroundCalls === 0 &&
      repo.deleteSceneCalls === 0,
    'Dismissing pending entries must NEVER call deleteCharacter, deleteBackground, or deleteScene'
  );
  assert(
    (await repo.getCharacter('draco_malfoy'))?.name === 'Draco Malfoy',
    'Initialized CharacterAsset "draco_malfoy" remains intact in IndexedDB'
  );
  assert(
    (await repo.getBackground('great_hall'))?.name === 'Hogwarts Great Hall',
    'Initialized BackgroundAsset "great_hall" remains intact in IndexedDB'
  );
  assert(
    (await repo.getScene('scene_gh'))?.id === 'scene_gh',
    'Initialized SceneConfig "scene_gh" remains intact in IndexedDB'
  );
  assert(
    (await repo.getBook('book_1'))?.characterIds?.includes('draco_malfoy') === true,
    'BookRecord.characterIds must remain intact'
  );
  assert(
    (await repo.getImportedStory('story_1'))?.parsedMessages.length === 1,
    'Story conversation history must remain intact'
  );

  // =========================================================================
  // 5. Error visibility: failure in persistence throws loudly and preserves state
  // =========================================================================
  repo.failNextSaveBookError = 'Simulated IndexedDB write quota failure';
  let errorCaught = false;
  try {
    await persistPendingAssetsRegistryUpdate({
      nextRegistry: { scenes: [], characters: [] },
      activeBook: resDracoPending.updatedBook,
      activeStory: resDracoPending.updatedStory,
      repo,
    });
  } catch (err: any) {
    errorCaught = Boolean(err && String(err.message).includes('Simulated IndexedDB write quota failure'));
  }
  assert(errorCaught, 'Persistence failure must propagate to UI error handler instead of failing silently');
  const bookAfterFailedSave = await repo.getBook('book_1');
  assert(
    Boolean(bookAfterFailedSave?.pendingAssets?.scenes.some((s) => s.name === 'Unnamed Corridor')),
    'BookRecord pendingAssets must not be wiped when saveBook fails'
  );

  // =========================================================================
  // 6. Pronoun & narrative fragment registration prevention across parsers & AI pipeline
  // =========================================================================
  const rejectedLabels = [
    'She',
    'she',
    'He',
    'he',
    'They',
    'Her',
    'Him',
    'Herself',
    'Himself',
    'Themselves',
    'Someone',
    'Everybody',
    'Nobody',
    'Meanwhile',
    'Suddenly',
    'However',
    'She whispered',
    'Narration',
    'Crowd',
    'Unknown',
  ];
  for (const label of rejectedLabels) {
    assert(
      isPronounOrNarrativeFragment(label) && isNonSpriteSpeaker(label),
      `"${label}" must be rejected as pronoun/narrative fragment by isPronounOrNarrativeFragment & isNonSpriteSpeaker`
    );
  }

  for (const validName of ['Draco Malfoy', 'Luna Lovegood', 'Madam Pomfrey', 'Blaise Zabini']) {
    assert(
      !isPronounOrNarrativeFragment(validName) && !isNonSpriteSpeaker(validName),
      `Valid character name "${validName}" must NOT be rejected`
    );
  }

  // DeepSeekParser.determineSpeaker rejects "She: ..." and returns Narrator/dialogue cleanly without "She" speaker
  const detShe = DeepSeekParser.determineSpeaker('She', 'assistant', 'She: "I thought you left."', [
    'Draco Malfoy',
  ]);
  assert(detShe.speaker !== 'She' && detShe.speaker !== 'she', 'DeepSeekParser.determineSpeaker must never return "She"');

  const detMeanwhile = DeepSeekParser.determineSpeaker(
    undefined,
    'assistant',
    'Meanwhile: The wind howled across the courtyard.',
    ['Draco Malfoy']
  );
  assert(detMeanwhile.speaker === 'Narrator', 'DeepSeekParser.determineSpeaker must treat "Meanwhile:" as Narrator');

  // DeepSeekParser.sanitizeLiveResponse rejects pronoun speakers and characters
  const liveSanitized = DeepSeekParser.sanitizeLiveResponse(
    {
      speaker: 'She',
      dialogue: '"Stay back."',
      narration: 'She stepped out from behind the pillar.',
      characters: [
        { characterId: 'she', characterName: 'She', expression: 'angry', position: 'right' },
        { characterId: 'luna_lovegood', characterName: 'Luna Lovegood', expression: 'calm', position: 'left' },
      ],
      segments: [
        { speaker: 'She', characterId: 'she', text: 'Stay back.', narration: 'She raised her wand.' },
      ],
    },
    ['Luna Lovegood'],
    'Harry Potter'
  );
  assert(liveSanitized !== null, 'sanitizeLiveResponse should return normalized turn');
  assert(
    liveSanitized!.speaker !== 'She' &&
      !(liveSanitized!.segments || []).some((s) => s.speaker === 'She' || s.characterId === 'she'),
    'DeepSeekParser.sanitizeLiveResponse must strip "She" speaker and "she" characterId'
  );

  // AiOrchestrator.resolveAndSanitizeTurn strips pronoun speaker, pronoun characters, and pronoun segment fields
  const sanitizedTurn = AiOrchestrator.resolveAndSanitizeTurn(
    {
      backgroundId: 'great_hall',
      locationName: 'Hogwarts Great Hall',
      speaker: 'She',
      dialogue: '"Where did everyone go?"',
      narration: 'Torchlight flickered along the stone walls.',
      characters: [
        { characterId: 'she', characterName: 'She', expression: 'neutral', position: 'right' },
        { characterId: 'he', characterName: 'He', expression: 'neutral', position: 'left' },
        { characterId: 'draco_malfoy', characterName: 'Draco Malfoy', expression: 'neutral', position: 'left' },
      ],
      segments: [
        {
          id: 'seg_0',
          speaker: 'She',
          characterId: 'she',
          text: 'Where did everyone go?',
          narration: 'She looked around the empty tables.',
        },
      ],
    },
    [initializedBg],
    [initializedChar],
    initializedScene,
    { name: 'Harry Potter' },
    book
  );

  assert(
    sanitizedTurn.speaker !== 'She' &&
      sanitizedTurn.speaker !== 'she' &&
      sanitizedTurn.speaker === 'Draco Malfoy',
    'AiOrchestrator.resolveAndSanitizeTurn must clear pronoun primary speaker "She" and resolve to valid speaker'
  );
  assert(
    !sanitizedTurn.characters.some((c) => c.characterId === 'she' || c.characterId === 'he'),
    'AiOrchestrator.resolveAndSanitizeTurn must filter out "she" and "he" from turn.characters'
  );
  assert(
    sanitizedTurn.characters.some((c) => c.characterId === 'draco_malfoy'),
    'AiOrchestrator.resolveAndSanitizeTurn must retain real character Draco Malfoy'
  );
  assert(
    !(sanitizedTurn.segments || []).some((s) => s.speaker === 'She' || s.characterId === 'she'),
    'AiOrchestrator.resolveAndSanitizeTurn must clear pronoun speaker/characterId on segments'
  );

  // Stage director never puts pronoun ghost placements on stage even from legacy turns
  const stageDir = directStoryPlayStage({
    turn: {
      backgroundId: 'great_hall',
      locationName: 'Hogwarts Great Hall',
      characters: [
        { characterId: 'she', characterName: 'She', expression: 'neutral', position: 'right' },
        { characterId: 'draco_malfoy', characterName: 'Draco Malfoy', expression: 'neutral', position: 'left' },
      ],
      narration: 'She waited quietly.',
      dialogue: '',
      speaker: 'Narrator',
      choices: [],
    },
    authoritativeScene: initializedScene,
    allCharacters: [initializedChar],
    activeBook: book,
    isConversationStage: false,
    hasSpokenDialogue: false,
    effectiveSpeaker: 'Narrator',
    effectiveDialogue: '',
    effectiveNarration: 'She waited quietly.',
  });
  assert(
    !stageDir.renderedCharacters.some((c) => c.characterId === 'she' || c.characterName === 'She'),
    'directStoryPlayStage must never render pronoun entry "She" on stage'
  );

  // StoryImporterService transcript parsing never adds pronouns to detectedCharacters
  const transcriptResult = StoryImporterService.parseConversationTranscript(
    JSON.stringify([
      { role: 'assistant', speaker: 'She', content: 'She: "Look over there!"' },
      { role: 'assistant', speaker: 'Draco', content: 'Draco: "Stay sharp."' },
    ]),
    'pronoun_test.json'
  );
  assert(
    !transcriptResult.detectedCharacters.includes('She') &&
      !transcriptResult.detectedCharacters.includes('she'),
    'StoryImporterService must never include pronoun "She" in detectedCharacters'
  );
  assert(
    transcriptResult.detectedCharacters.includes('Draco'),
    'StoryImporterService should still detect real character "Draco"'
  );

  console.log('✅ All pending assets deletion & pronoun filtering tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Test suite crashed:', err);
  process.exit(1);
});
