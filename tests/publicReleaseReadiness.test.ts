import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  PUBLIC_TUTORIAL_STEPS,
  shouldShowPublicStartExperience,
  PUBLIC_TUTORIAL_DISMISSED_KEY,
} from '../src/components/Library/PublicStartExperience';
import { checkAndSeedStarterPack, forceSeedStarterPack } from '../src/services/seedData';
import {
  CANON_COLLECTIONS_SETTING_KEY,
  getDefaultCanonCollections,
  loadCanonCollections,
  resolveBookCanonConfig,
} from '../src/services/canonKnowledgeService';
import { IndexedDBAssetRepository } from '../src/services/storage/assetRepository';
import {
  CHARACTER_VOICES,
  loadFishAudioSettings,
  resolveCharacterVoiceId,
} from '../src/config/characterVoices';
import { SAMPLE_CHARACTER_TEMPLATE_TXT } from '../src/services/playerCharacterProfileService';
import { AiOrchestrator } from '../src/services/aiOrchestrator';
import { BookManagerService } from '../src/services/bookManager';
import type {
  BookRecord,
  CanonCollection,
  ImportedStoryRecord,
} from '../src/types/vn';

/**
 * In-memory subclass of IndexedDBAssetRepository that overrides only low-level
 * persistence methods so we test the REAL `migrateExistingStoryToBook1()` logic.
 */
class TestAssetRepository extends IndexedDBAssetRepository {
  public booksMap = new Map<string, BookRecord>();
  public storiesMap = new Map<string, ImportedStoryRecord>();
  public settingsMap = new Map<string, any>();
  public backups: any[] = [];

  override async getBooks(): Promise<BookRecord[]> {
    return Array.from(this.booksMap.values());
  }
  override async getBook(id: string): Promise<BookRecord | null> {
    return this.booksMap.get(id) || null;
  }
  override async saveBook(book: BookRecord): Promise<void> {
    this.booksMap.set(book.id, book);
  }
  override async deleteBook(id: string): Promise<void> {
    this.booksMap.delete(id);
  }
  override async getImportedStories(): Promise<ImportedStoryRecord[]> {
    return Array.from(this.storiesMap.values());
  }
  override async getImportedStory(id: string): Promise<ImportedStoryRecord | null> {
    return this.storiesMap.get(id) || null;
  }
  override async saveImportedStory(story: ImportedStoryRecord): Promise<void> {
    this.storiesMap.set(story.id, story);
  }
  override async deleteImportedStory(id: string): Promise<void> {
    this.storiesMap.delete(id);
  }
  override async getSetting<T>(key: string): Promise<T | null> {
    return this.settingsMap.has(key) ? (this.settingsMap.get(key) as T) : null;
  }
  override async saveSetting(key: string, value: any): Promise<void> {
    this.settingsMap.set(key, value);
  }
  override async getActiveBookId(): Promise<string | null> {
    return (await this.getSetting<string>('active_book_id')) || null;
  }
  override async setActiveBookId(id: string | null): Promise<void> {
    await this.saveSetting('active_book_id', id);
  }
  override async getActiveStoryId(): Promise<string | null> {
    return (await this.getSetting<string>('active_story_id')) || null;
  }
  override async setActiveStoryId(id: string | null): Promise<void> {
    await this.saveSetting('active_story_id', id);
  }
  override async backupPreMigration(): Promise<{
    timestamp: number;
    storyCount: number;
    backupKey: string;
  }> {
    const timestamp = Date.now();
    this.backups.push({ timestamp, books: Array.from(this.booksMap.keys()) });
    return {
      timestamp,
      storyCount: this.storiesMap.size,
      backupKey: `test_backup_${timestamp}`,
    };
  }
  override async getInteractions(): Promise<any[]> {
    return [];
  }
  override async getDiaryEntries(): Promise<any[]> {
    return [];
  }
}

function makeBook(overrides: Partial<BookRecord> & { id: string; title: string; activeStoryId: string }): BookRecord {
  const now = Date.now();
  return {
    description: 'Interactive book',
    universe: 'Original',
    genre: 'Fantasy',
    status: 'in_progress',
    coverGradient: 'from-slate-900 via-indigo-950 to-slate-900',
    createdAt: now,
    updatedAt: now,
    lastPlayedAt: now,
    currentChapter: 'Chapter 1',
    characterIds: [],
    backgroundIds: [],
    ...overrides,
  };
}

function makeStory(overrides: Partial<ImportedStoryRecord> & { id: string; title: string }): ImportedStoryRecord {
  const now = Date.now();
  return {
    createdAt: now,
    updatedAt: now,
    transcriptFileName: 'story.json',
    originalTranscriptJson: '{}',
    parsedMessages: [],
    hasStoryBible: false,
    originalStoryBibleText: '',
    editedStoryBibleText: '',
    editableSummary: 'Summary',
    extractedContinuityRules: [],
    extractedCharacterProfiles: [],
    detectedCharacters: [],
    potentialConflicts: [],
    continuationPoint: {
      lastSpeaker: 'Narrator',
      lastDialogue: 'Opening line',
      backgroundId: '',
      characters: [],
    },
    ...overrides,
  };
}

async function runTests() {
  console.log('Running Public Release Readiness, New-User & Existing-User Preservation Test Suite...');

  // ---------------------------------------------------------------------------
  // 1. NEW-USER FLOW: Empty Workspace, Zero "The Grey Line", Zero HP Seeding
  // ---------------------------------------------------------------------------
  const freshRepo = new TestAssetRepository();

  const seeded = await checkAndSeedStarterPack();
  assert.equal(seeded, false, 'checkAndSeedStarterPack must return false and seed nothing');
  await forceSeedStarterPack();

  const migratedForNewUser = await freshRepo.migrateExistingStoryToBook1();
  assert.equal(migratedForNewUser, null, 'New user startup must NOT auto-create The Grey Line or any demo book');
  assert.equal((await freshRepo.getBooks()).length, 0, 'New user must start with 0 books');
  assert.equal((await freshRepo.getImportedStories()).length, 0, 'New user must start with 0 stories');
  assert.equal(await freshRepo.getActiveBookId(), null, 'New user must have null activeBookId');

  // Canon collections for brand-new user must be empty (no bundled HP canon)
  assert.deepEqual(getDefaultCanonCollections(), [], 'Default canon collections must be empty for new users');
  const newUserCollections = await loadCanonCollections(freshRepo);
  assert.equal(newUserCollections.length, 0, 'Fresh workspace must load 0 canon collections');

  // Public start page trigger for new user
  assert.equal(shouldShowPublicStartExperience(0), true, 'New user with 0 books must see PublicStartExperience');

  // Tutorial content accuracy & format truthfulness
  assert.equal(PUBLIC_TUTORIAL_STEPS.length, 4, 'Interactive tutorial must have exactly 4 steps');
  assert.deepEqual(
    PUBLIC_TUTORIAL_STEPS.map((s) => s.id),
    ['bring_story', 'build_world', 'create_character', 'enter_story'],
    'Tutorial steps must follow Bring story -> Build world -> Create character -> Enter story'
  );
  const fullTutorialText = JSON.stringify(PUBLIC_TUTORIAL_STEPS);
  assert.ok(fullTutorialText.includes('.novelcraft'), 'Tutorial must mention .novelcraft format');
  assert.ok(fullTutorialText.includes('.json'), 'Tutorial must mention .json format');
  assert.ok(fullTutorialText.includes('.txt'), 'Tutorial must mention .txt format');
  assert.ok(fullTutorialText.includes('.md'), 'Tutorial must mention .md format');
  assert.ok(
    !/\b(epub|pdf|docx|kindle|mobi)\b/i.test(fullTutorialText),
    'Tutorial must NOT claim unsupported file formats like EPUB, PDF, or DOCX'
  );
  assert.ok(
    !/harry potter|hogwarts|draco|hermione|slytherin|gryffindor|grey line/i.test(fullTutorialText),
    'Tutorial must contain zero Harry Potter or The Grey Line references'
  );
  assert.ok(
    fullTutorialText.toLowerCase().includes('authorized'),
    'Tutorial Step 1 must include a clear rights/authorization reminder'
  );
  assert.ok(PUBLIC_TUTORIAL_DISMISSED_KEY.length > 0, 'Tutorial dismiss key must be defined');

  // ---------------------------------------------------------------------------
  // 2. EXISTING-USER FLOW: 100% Data Preservation & Bypass Onboarding
  // ---------------------------------------------------------------------------
  const existingRepo = new TestAssetRepository();
  const personalGreyLineStory = makeStory({
    id: 'story_personal_grey_line',
    title: 'The Grey Line: Personal Draft',
    editableSummary: 'Personal user story that MUST remain completely untouched.',
    parsedMessages: [
      { id: 'm1', role: 'user', speaker: 'Player', content: 'Keep this message safe.', timestamp: 1000 },
    ],
  });
  const personalBook1 = makeBook({
    id: 'book_the_grey_line',
    title: 'The Grey Line',
    universe: 'Personal Universe',
    activeStoryId: personalGreyLineStory.id,
    lastPlayedAt: 5000,
    aiDirection: {
      persistent: {
        enabled: true,
        selectedPresetIds: ['grounded_pacing'],
        customInstruction: 'Maintain slow-burn pacing.',
      },
      temporary: {
        selectedPresetIds: [],
        customInstruction: '',
      },
      updatedAt: 1000,
    },
  });
  const personalBook2 = makeBook({
    id: 'book_personal_2',
    title: 'Second Novel',
    activeStoryId: 'story_2',
    lastPlayedAt: 4000,
  });
  const personalBook3 = makeBook({
    id: 'book_personal_3',
    title: 'Third Novel',
    activeStoryId: 'story_3',
    lastPlayedAt: 3000,
  });
  const personalBook4 = makeBook({
    id: 'book_personal_4',
    title: 'Fourth Novel',
    activeStoryId: 'story_4',
    lastPlayedAt: 2000,
  });

  await existingRepo.saveImportedStory(personalGreyLineStory);
  await existingRepo.saveImportedStory(makeStory({ id: 'story_2', title: 'Story 2' }));
  await existingRepo.saveImportedStory(makeStory({ id: 'story_3', title: 'Story 3' }));
  await existingRepo.saveImportedStory(makeStory({ id: 'story_4', title: 'Story 4' }));
  await existingRepo.saveBook(personalBook1);
  await existingRepo.saveBook(personalBook2);
  await existingRepo.saveBook(personalBook3);
  await existingRepo.saveBook(personalBook4);
  await existingRepo.setActiveBookId('book_the_grey_line');
  await existingRepo.setActiveStoryId(personalGreyLineStory.id);

  // User-saved Canon Collection must survive intact!
  const userCanonCollection: CanonCollection = {
    id: 'user_saved_canon_1',
    name: 'Personal Universe',
    universeSlug: 'personal_universe',
    description: 'User saved canon facts',
    authoritativeSources: [],
    createdAt: 1000,
    updatedAt: 2000,
    entries: [
      {
        id: 'fact_1',
        universeId: 'user_saved_canon_1',
        canonicalName: 'Elena Vance',
        aliases: ['Elena'],
        category: 'character',
        attributes: { role: 'Archivist' },
        description: 'Elena Vance leads the coastal archive.',
        sourceReferences: [],
        verificationStatus: 'user_custom',
        isCustomOrEdited: true,
        createdAt: 1000,
        updatedAt: 2000,
      },
    ],
  };
  await existingRepo.saveSetting(CANON_COLLECTIONS_SETTING_KEY, [userCanonCollection]);

  // Run startup migration on existing user workspace (even WITHOUT book_migration_v1_complete set!)
  const resolvedExistingBook = await existingRepo.migrateExistingStoryToBook1();
  assert.equal(resolvedExistingBook?.id, 'book_the_grey_line', 'Existing active book must remain selected');
  assert.equal((await existingRepo.getBooks()).length, 4, 'All 4 existing books must be preserved');
  assert.equal((await existingRepo.getImportedStories()).length, 4, 'All 4 existing stories must be preserved');
  assert.equal(await existingRepo.getActiveBookId(), 'book_the_grey_line', 'Active book ID must not change');
  const reloadedGreyLine = await existingRepo.getBook('book_the_grey_line');
  assert.equal(reloadedGreyLine?.title, 'The Grey Line', 'Existing personal The Grey Line book must not be altered');
  assert.equal(
    reloadedGreyLine?.aiDirection?.persistent?.customInstruction,
    'Maintain slow-burn pacing.',
    'Existing AI Directions must be preserved'
  );

  // Existing user canon collections must be loaded completely intact
  const loadedExistingCollections = await loadCanonCollections(existingRepo);
  assert.equal(loadedExistingCollections.length, 1, 'Existing saved canon collection must be preserved');
  assert.equal(loadedExistingCollections[0].entries[0].canonicalName, 'Elena Vance');

  const resolvedCanon = resolveBookCanonConfig({
    book: personalBook1,
    story: personalGreyLineStory,
    collections: loadedExistingCollections,
  });
  assert.equal(resolvedCanon.collection?.id, 'user_saved_canon_1', 'Generic universe matching must resolve user canon');

  // Existing user must bypass PublicStartExperience
  assert.equal(shouldShowPublicStartExperience(4), false, 'Existing user with books must bypass onboarding');

  // Existing user voice overrides in localStorage must still resolve
  const fakeStorage = {
    data: new Map<string, string>(),
    getItem(k: string) {
      return this.data.get(k) ?? null;
    },
    setItem(k: string, v: string) {
      this.data.set(k, v);
    },
  };
  fakeStorage.setItem(
    'novelcraft_fish_audio_tts_settings_v1',
    JSON.stringify({
      model: 's2-pro',
      defaultVoiceId: 'voice_default',
      characterVoices: { 'Custom Hero': 'voice_custom_hero_123' },
    })
  );
  const loadedFishSettings = loadFishAudioSettings(fakeStorage);
  assert.equal(
    resolveCharacterVoiceId(
      'Custom Hero',
      loadedFishSettings.characterVoices,
      loadedFishSettings.defaultVoiceId
    ),
    'voice_custom_hero_123',
    'User localStorage voice overrides must continue resolving cleanly'
  );
  assert.deepEqual(
    Object.keys(CHARACTER_VOICES),
    ['Narrator'],
    'Static CHARACTER_VOICES must contain only Narrator and no copyrighted characters'
  );

  // Deleting a non-active book or active book must never hardcode "The Grey Line" priority
  const delRes = await BookManagerService.deleteBook('book_the_grey_line', existingRepo);
  assert.equal(delRes.success, true);
  assert.equal(
    delRes.fallbackBookId,
    'book_personal_2',
    'Deleting active book should fall back to most recently played remaining book'
  );

  // ---------------------------------------------------------------------------
  // 3. LEGACY PRE-LIBRARY STORY MIGRATION (No Hardcoded "The Grey Line")
  // ---------------------------------------------------------------------------
  const legacyRepo = new TestAssetRepository();
  await legacyRepo.saveImportedStory(
    makeStory({ id: 'legacy_story_1', title: 'My Original Manuscript' })
  );
  const wrappedLegacyBook = await legacyRepo.migrateExistingStoryToBook1();
  assert.ok(wrappedLegacyBook, 'Legacy pre-library story must still be safely wrapped in a book');
  assert.equal(wrappedLegacyBook.title, 'My Original Manuscript', 'Legacy wrap must use actual story title');
  assert.equal(wrappedLegacyBook.universe, 'Original', 'Legacy wrap must use neutral Original universe');

  // ---------------------------------------------------------------------------
  // 4. PUBLIC CONTENT, ASSETS & PRIVACY/RLS CHECKS
  // ---------------------------------------------------------------------------
  assert.equal(
    fs.existsSync(path.resolve(process.cwd(), 'public/assets/aistudio/______cfe53c69.jpg')),
    false,
    'Unused dev scratch image ______cfe53c69.jpg must be deleted'
  );

  assert.ok(
    !/hogwarts|slytherin|draco|hermione|patronus|wand:/i.test(SAMPLE_CHARACTER_TEMPLATE_TXT),
    'SAMPLE_CHARACTER_TEMPLATE_TXT must be original and free of third-party franchise terms'
  );

  const simTurn1 = AiOrchestrator.getPresetSimulationTurn('tense_exchange', [], []);
  const simTurn2 = AiOrchestrator.getPresetSimulationTurn('tavern_gathering', [], []);
  const simCombined = JSON.stringify([simTurn1, simTurn2]);
  assert.ok(
    !/draco|granger|hermione|ron|slytherin|pumpkin pasties|wand/i.test(simCombined),
    'Offline simulation presets must be free of Harry Potter content'
  );

  const canonServiceSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/services/canonKnowledgeService.ts'),
    'utf8'
  );
  assert.ok(
    !canonServiceSource.includes('harryPotterCanonSeed'),
    'canonKnowledgeService.ts must not import harryPotterCanonSeed'
  );

  const metadataJson = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'metadata.json'), 'utf8')
  );
  const indexHtml = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
  assert.equal(
    metadataJson.name,
    'NovelCraft - Visual Novel Studio & Engine',
    'metadata.json name must remain unchanged'
  );
  assert.ok(
    indexHtml.includes(metadataJson.description),
    'index.html meta description must stay synced with metadata.json'
  );

  const rlsSql = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase/migrations/001_novelcraft_cloud_sync.sql'),
    'utf8'
  );
  assert.ok(
    rlsSql.includes('FORCE ROW LEVEL SECURITY'),
    'Supabase migration must enforce FORCE ROW LEVEL SECURITY'
  );
  assert.ok(
    rlsSql.includes("public = FALSE") || rlsSql.includes("'novelcraft-assets', FALSE"),
    'Supabase asset bucket must remain private (public = FALSE)'
  );

  console.log('✅ All Public Release Readiness, New-User & Existing-User Preservation tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Public release readiness test failed:', err);
  process.exit(1);
});
