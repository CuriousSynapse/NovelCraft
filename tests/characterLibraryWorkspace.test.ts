import {
  getBookCharacterAgeState,
  renameCharacterExpressionLabel,
  resolveCharacterSpriteForStage,
  saveCharacterAgeAppearance,
  setBookCharacterAge,
  setCharacterDefaultExpression,
  deleteCharacterAgeExpression,
} from '../src/services/characterAgeService';
import {
  auditCharacterAssetReferences,
  getCharacterDisambiguationInfo,
  getCharacterRosterSummary,
  getScopedExpressionsForSelection,
  inferCharacterCategory,
  matchesCharacterSearch,
  sortCharacters,
} from '../src/services/characterLibraryUtils';
import { IAssetRepository } from '../src/services/storage/assetRepository';
import {
  AiProviderConfig,
  BackgroundAsset,
  BookRecord,
  CharacterAsset,
  ExportPackage,
  ImportedSourceRecord,
  ImportedStoryRecord,
  SceneConfig,
} from '../src/types/vn';

function assert(condition: boolean, message: string): void {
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

  async getBackgrounds() {
    return Array.from(this.backgrounds.values()).map((b) => JSON.parse(JSON.stringify(b)));
  }
  async getBackground(id: string) {
    const bg = this.backgrounds.get(id);
    return bg ? JSON.parse(JSON.stringify(bg)) : null;
  }
  async saveBackground(bg: BackgroundAsset, blob?: Blob) {
    this.backgrounds.set(bg.id, JSON.parse(JSON.stringify(bg)));
    if (blob) this.blobs.set(bg.blobId, blob);
  }
  async deleteBackground(id: string) {
    this.backgrounds.delete(id);
  }

  async getCharacters() {
    return Array.from(this.characters.values()).map((c) => JSON.parse(JSON.stringify(c)));
  }
  async getCharacter(id: string) {
    const c = this.characters.get(id);
    return c ? JSON.parse(JSON.stringify(c)) : null;
  }
  async saveCharacter(char: CharacterAsset) {
    this.characters.set(char.id, JSON.parse(JSON.stringify(char)));
  }
  async saveCharacterExpression(charId: string, slug: string, label: string, blob: Blob) {
    const char = this.characters.get(charId);
    if (!char) throw new Error(`Missing character ${charId}`);
    const blobId = `blob_${charId}_${slug}_${Date.now()}`;
    this.blobs.set(blobId, blob);
    char.expressions[slug] = {
      expression: slug,
      label,
      blobId,
      mimeType: blob.type || 'image/png',
      updatedAt: Date.now(),
    };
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
    return this.blobs.has(blobId) ? `blob://memory/${blobId}` : null;
  }
  async saveBlob(blobId: string, blob: Blob) {
    this.blobs.set(blobId, blob);
  }
  async deleteBlob(blobId: string) {
    this.blobs.delete(blobId);
  }

  async getScenes() {
    return Array.from(this.scenes.values()).map((s) => JSON.parse(JSON.stringify(s)));
  }
  async getScene(id: string) {
    const s = this.scenes.get(id);
    return s ? JSON.parse(JSON.stringify(s)) : null;
  }
  async saveScene(scene: SceneConfig) {
    this.scenes.set(scene.id, JSON.parse(JSON.stringify(scene)));
  }
  async deleteScene(id: string) {
    this.scenes.delete(id);
  }

  async getImportedStories() {
    return Array.from(this.stories.values()).map((s) => JSON.parse(JSON.stringify(s)));
  }
  async getImportedStory(id: string) {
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
    const all = Array.from(this.sources.values());
    return bookId ? all.filter((s) => s.bookId === bookId) : all;
  }
  async getImportedSource(id: string) {
    return this.sources.get(id) || null;
  }
  async saveImportedSource(source: ImportedSourceRecord) {
    this.sources.set(source.id, source);
  }
  async deleteImportedSource(id: string) {
    this.sources.delete(id);
  }
  async migrateToUnifiedBookSources() {
    return { migratedCount: 0, backupKey: 'mem' };
  }

  async getBooks() {
    return Array.from(this.books.values()).map((b) => JSON.parse(JSON.stringify(b)));
  }
  async getBook(id: string) {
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
    return { timestamp: Date.now(), storyCount: this.stories.size, backupKey: 'mem' };
  }
  async getPreMigrationBackup() {
    return null;
  }
  async migrateExistingStoryToBook1() {
    return null;
  }

  async getAiSettings(): Promise<AiProviderConfig | null> {
    return this.settings.get('ai_config') || null;
  }
  async saveAiSettings(settings: AiProviderConfig) {
    this.settings.set('ai_config', settings);
  }
  async getSetting<T = any>(key: string) {
    return (this.settings.has(key) ? this.settings.get(key) : null) as T | null;
  }
  async saveSetting<T = any>(key: string, value: T) {
    this.settings.set(key, value);
  }

  async exportPackage(): Promise<ExportPackage> {
    return {
      version: 1,
      exportedAt: new Date().toISOString(),
      backgrounds: [],
      characters: [],
      scenes: [],
    };
  }
  async importPackage() {
    return { importedBgs: 0, importedChars: 0, importedScenes: 0 };
  }
  async getStorageEstimate() {
    return { usedBytes: 0, quotaBytes: 1024 * 1024, percent: 0 };
  }
  async clearAll() {
    this.backgrounds.clear();
    this.characters.clear();
    this.scenes.clear();
    this.blobs.clear();
    this.stories.clear();
    this.books.clear();
    this.sources.clear();
    this.settings.clear();
  }
}

function makeChar(
  id: string,
  name: string,
  opts: Partial<CharacterAsset> = {}
): CharacterAsset {
  const now = 1_700_000_000_000;
  return {
    id,
    name,
    expressions: {},
    defaultExpression: 'neutral',
    defaultScale: 1.0,
    defaultPosition: 'right',
    createdAt: now,
    updatedAt: now,
    ...opts,
  };
}

async function runTests() {
  const repo = new InMemoryAssetRepository();
  const baseTs = 1_700_000_000_000;

  // Create 18 characters matching realistic Hogwarts workspace including duplicate "Fiona's Mother"
  const fiona = makeChar('fiona_lorenz', 'Fiona Lorenz', {
    role: 'Protagonist',
    aliases: ['Fiona'],
    description: 'Fifth-year student navigating Hogwarts secrets.',
    tags: ['player', 'student'],
    createdAt: baseTs + 100,
    updatedAt: baseTs + 5000,
  });

  // Two distinct "Fiona's Mother" records that MUST stay separate
  const fionasMotherYear1 = makeChar('fionas_mother_book1', "Fiona's Mother", {
    role: 'Mother (Book 1 Archive)',
    description: 'Warm portrait from early Hogwarts correspondence.',
    bookId: 'book_year_1',
    isShared: false,
    expressions: {
      neutral: {
        expression: 'neutral',
        label: 'Neutral',
        blobId: 'blob_fm1_neutral',
        mimeType: 'image/png',
        updatedAt: baseTs,
      },
    },
    createdAt: baseTs + 200,
    updatedAt: baseTs + 200,
  });

  const fionasMotherLegacy = makeChar('fionas_mother', "Fiona's Mother", {
    role: 'Mother (Shared)',
    description: 'Updated family appearance from Year 5.',
    isShared: true,
    expressions: {
      neutral: {
        expression: 'neutral',
        label: 'Warm Smile',
        blobId: 'blob_fm2_neutral',
        mimeType: 'image/png',
        updatedAt: baseTs,
      },
    },
    createdAt: baseTs + 300,
    updatedAt: baseTs + 4000,
  });

  const rosterSeed: CharacterAsset[] = [
    fiona,
    fionasMotherYear1,
    fionasMotherLegacy,
    makeChar('hermione', 'Hermione Granger', {
      role: 'Gryffindor Prefect',
      tags: ['student', 'gryffindor'],
      createdAt: baseTs + 400,
      updatedAt: baseTs + 3000,
    }),
    makeChar('draco', 'Draco Malfoy', {
      role: 'Slytherin Student',
      tags: ['student', 'slytherin'],
      createdAt: baseTs + 500,
      updatedAt: baseTs + 8000,
    }),
    makeChar('ron', 'Ron Weasley', {
      role: 'Gryffindor Student',
      tags: ['student', 'gryffindor'],
      createdAt: baseTs + 600,
    }),
    makeChar('harry', 'Harry Potter', {
      role: '5th Year Student',
      tags: ['student', 'gryffindor'],
      createdAt: baseTs + 700,
    }),
    makeChar('luna', 'Luna Lovegood', {
      role: 'Ravenclaw Student',
      tags: ['student', 'ravenclaw'],
      createdAt: baseTs + 800,
    }),
    makeChar('snape', 'Severus Snape', {
      role: 'Potions Master',
      tags: ['professor', 'staff'],
      createdAt: baseTs + 900,
    }),
    makeChar('mcgonagall', 'Minerva McGonagall', {
      role: 'Head of Gryffindor & Transfiguration Professor',
      tags: ['teacher', 'staff'],
      createdAt: baseTs + 1000,
    }),
    makeChar('dumbledore', 'Albus Dumbledore', {
      role: 'Headmaster',
      tags: ['staff', 'headmaster'],
      createdAt: baseTs + 1100,
    }),
    makeChar('pomfrey', 'Poppy Pomfrey', {
      role: 'Hospital Wing Matron',
      tags: ['staff'],
      createdAt: baseTs + 1200,
    }),
    makeChar('hagrid', 'Rubeus Hagrid', {
      role: 'Keeper of Keys and Grounds',
      tags: ['staff'],
      createdAt: baseTs + 1300,
    }),
    makeChar('narcissa', 'Narcissa Malfoy', {
      role: "Draco's Mother",
      tags: ['family'],
      createdAt: baseTs + 1400,
    }),
    makeChar('ginny', 'Ginny Weasley', {
      role: '4th Year Student',
      tags: ['student'],
      createdAt: baseTs + 1500,
    }),
    makeChar('neville', 'Neville Longbottom', {
      role: '5th Year Student',
      tags: ['student'],
      createdAt: baseTs + 1600,
    }),
    makeChar('dobby', 'Dobby', {
      role: 'Free House-Elf',
      description: 'Loyal magical creature aiding Hogwarts students.',
      createdAt: baseTs + 1700,
    }),
    makeChar('sirius', 'Sirius Black', {
      role: 'Godfather',
      tags: ['other'],
      createdAt: baseTs + 1800,
    }),
  ];

  await repo.saveBlob('blob_fm1_neutral', new Blob(['fm1'], { type: 'image/png' }));
  await repo.saveBlob('blob_fm2_neutral', new Blob(['fm2'], { type: 'image/png' }));

  for (const c of rosterSeed) {
    await repo.saveCharacter(c);
  }

  // Upload Age 12 & Age 20 appearances for Fiona Lorenz (strictly isolated sprites)
  await saveCharacterAgeAppearance(
    fiona.id,
    {
      age: 12,
      label: 'Age 12 (2nd Year)',
      appearanceDescription: 'Younger robes and satchel',
      newSpriteUploads: [
        {
          slug: 'neutral',
          label: 'Neutral (Age 12)',
          blob: new Blob(['fiona12-neutral'], { type: 'image/png' }),
        },
        {
          slug: 'happy',
          label: 'Happy (Age 12)',
          blob: new Blob(['fiona12-happy'], { type: 'image/png' }),
        },
      ],
      makeActive: true,
    },
    repo
  );

  await saveCharacterAgeAppearance(
    fiona.id,
    {
      age: 20,
      label: 'Age 20 (Adult)',
      appearanceDescription: 'Ministry cloak and formal hair',
      newSpriteUploads: [
        {
          slug: 'neutral',
          label: 'Composed Adult',
          blob: new Blob(['fiona20-neutral'], { type: 'image/png' }),
        },
      ],
      makeActive: false,
    },
    repo
  );

  // Create two books with independent age states for Fiona
  const bookYear1: BookRecord = {
    id: 'book_year_1',
    title: 'Book 1: 2nd Year',
    description: 'Younger Fiona',
    genre: 'Fantasy',
    universe: 'Harry Potter',
    status: 'in_progress',
    createdAt: baseTs,
    updatedAt: baseTs + 1000,
    lastPlayedAt: baseTs + 1000,
    activeStoryId: 'story_1',
    characterIds: ['fiona_lorenz', 'hermione', 'fionas_mother_book1'],
    playerCharacterProfile: {
      name: 'Fiona Lorenz',
      attributes: { House: 'Ravenclaw' },
      confirmedAt: baseTs,
    },
    characterAgeStates: {
      fiona_lorenz: {
        characterId: 'fiona_lorenz',
        currentAge: 12,
        ageStatus: 'known',
        currentAppearanceAge: 12,
        updatedAt: baseTs + 2000,
      },
    },
  };

  const bookAdult: BookRecord = {
    id: 'book_adult',
    title: 'Epilogue: Age 20',
    description: 'Adult Fiona',
    genre: 'Fantasy',
    universe: 'Harry Potter',
    status: 'in_progress',
    createdAt: baseTs,
    updatedAt: baseTs + 9000,
    lastPlayedAt: baseTs + 9000,
    activeStoryId: 'story_2',
    characterIds: ['fiona_lorenz', 'draco'],
    playerCharacterProfile: {
      name: 'Fiona Lorenz',
      attributes: { House: 'Ravenclaw' },
      confirmedAt: baseTs,
    },
    characterAgeStates: {
      fiona_lorenz: {
        characterId: 'fiona_lorenz',
        currentAge: 20,
        ageStatus: 'known',
        currentAppearanceAge: 20,
        updatedAt: baseTs + 9500,
      },
    },
  };

  await repo.saveBook(bookYear1);
  await repo.saveBook(bookAdult);

  // Save a scene referencing Draco Malfoy and a story continuation point (must never be altered by library UI operations)
  const scene1: SceneConfig = {
    id: 'scene_corridor',
    name: 'Corridor Confrontation',
    bookId: 'book_adult',
    backgroundId: 'great_hall',
    characters: [
      {
        characterId: 'draco',
        expression: 'neutral',
        position: 'right',
        scale: 1.0,
      },
      {
        characterId: 'fiona_lorenz',
        expression: 'happy',
        position: 'left',
        scale: 1.0,
      },
    ],
    createdAt: baseTs,
    updatedAt: baseTs + 12000,
  };
  await repo.saveScene(scene1);

  const story1: ImportedStoryRecord = {
    id: 'story_1',
    title: '2nd Year Chronicle',
    createdAt: baseTs,
    updatedAt: baseTs + 2000,
    transcriptFileName: 't1.json',
    originalTranscriptJson: '[]',
    parsedMessages: [
      {
        id: 'm1',
        role: 'assistant',
        speaker: 'Hermione Granger',
        content: 'We should head to the library before curfew.',
        timestamp: baseTs + 2000,
      },
    ],
    hasStoryBible: true,
    originalStoryBibleText: 'Canon rules preserved.',
    editedStoryBibleText: 'Canon rules preserved.',
    editableSummary: 'Summary preserved.',
    extractedContinuityRules: ['Rule 1'],
    extractedCharacterProfiles: [],
    detectedCharacters: ['Hermione Granger'],
    potentialConflicts: [],
    continuationPoint: {
      lastSpeaker: 'Hermione Granger',
      lastDialogue: 'Ready?',
      backgroundId: 'great_hall',
      characters: [{ characterId: 'fiona_lorenz', expression: 'neutral', position: 'left' }],
    },
  };
  await repo.saveImportedStory(story1);

  const loadedChars = await repo.getCharacters();
  const loadedBooks = await repo.getBooks();
  const loadedScenes = await repo.getScenes();
  const loadedStories = await repo.getImportedStories();

  // 1. All 18 characters preserved, including duplicate "Fiona's Mother"
  assert(loadedChars.length === 18, `Expected 18 characters preserved, got ${loadedChars.length}`);
  const duplicateMothers = loadedChars.filter((c) => c.name === "Fiona's Mother");
  assert(
    duplicateMothers.length === 2 &&
      duplicateMothers[0].id !== duplicateMothers[1].id,
    'Duplicate "Fiona\'s Mother" entries must never be auto-merged or deleted'
  );

  // 2. Disambiguation labels differentiate duplicate names cleanly
  const disamb1 = getCharacterDisambiguationInfo(duplicateMothers[0], loadedChars, loadedBooks);
  const disamb2 = getCharacterDisambiguationInfo(duplicateMothers[1], loadedChars, loadedBooks);
  assert(disamb1.isDuplicateName && disamb2.isDuplicateName, 'Duplicate flag must be set on colliding names');
  assert(
    disamb1.disambiguator !== disamb2.disambiguator &&
      disamb1.disambiguator.includes(duplicateMothers[0].id),
    'Disambiguator must distinguish identical names using stable ID & metadata'
  );

  // 3. Search filters accurately without mutating records
  const motherMatches = loadedChars.filter((c) => matchesCharacterSearch(c, "Fiona's Mother"));
  assert(motherMatches.length === 2, 'Search for "Fiona\'s Mother" must match both distinct records');
  const idMatch = loadedChars.filter((c) => matchesCharacterSearch(c, 'fionas_mother_book1'));
  assert(idMatch.length === 1 && idMatch[0].id === 'fionas_mother_book1', 'Search by ID must isolate exact duplicate');

  // 4. Category inference from stored metadata
  const ctx = { activeBook: bookYear1, books: loadedBooks, scenes: loadedScenes, stories: loadedStories };
  assert(inferCharacterCategory(fiona, ctx) === 'player', 'Fiona inferred as Player Character');
  assert(
    inferCharacterCategory(loadedChars.find((c) => c.id === 'hermione')!, ctx) === 'student',
    'Hermione inferred as Student'
  );
  assert(
    inferCharacterCategory(loadedChars.find((c) => c.id === 'snape')!, ctx) === 'teacher_staff',
    'Snape inferred as Teachers and Staff'
  );
  assert(
    inferCharacterCategory(fionasMotherLegacy, ctx) === 'family',
    "Fiona's Mother inferred as Family"
  );
  assert(
    inferCharacterCategory(loadedChars.find((c) => c.id === 'dobby')!, ctx) === 'other',
    'Dobby inferred as Other Characters'
  );

  // 5. Sorting works deterministically
  const alpha = sortCharacters(loadedChars, 'alphabetical', ctx);
  assert(alpha[0].name === 'Albus Dumbledore', `Expected Albus Dumbledore first alphabetically, got ${alpha[0].name}`);
  const recentUsed = sortCharacters(loadedChars, 'recently_used', ctx);
  assert(
    recentUsed[0].id === 'draco' || recentUsed[0].id === 'fiona_lorenz',
    `Expected recently used character from scene_corridor first, got ${recentUsed[0].id}`
  );
  const recentAdded = sortCharacters(loadedChars, 'recently_added', ctx);
  assert(recentAdded[0].id === 'sirius', `Expected sirius (highest createdAt) first, got ${recentAdded[0].id}`);

  // 6. Book-scoped age separation & roster summary accuracy
  const updatedFiona = (await repo.getCharacter('fiona_lorenz'))!;
  const summaryBook1 = getCharacterRosterSummary(updatedFiona, loadedChars, {
    ...ctx,
    activeBook: bookYear1,
  });
  const summaryBookAdult = getCharacterRosterSummary(updatedFiona, loadedChars, {
    ...ctx,
    activeBook: bookAdult,
  });
  assert(summaryBook1.ageCount === 2 && summaryBook1.hasMultipleAppearances, 'Fiona must report 2 age appearances');
  assert(summaryBook1.activeAgeLabel === 'Age 12', `Expected Book 1 Age 12, got ${summaryBook1.activeAgeLabel}`);
  assert(summaryBookAdult.activeAgeLabel === 'Age 20', `Expected Epilogue Age 20, got ${summaryBookAdult.activeAgeLabel}`);
  assert(summaryBook1.previewBlobId !== summaryBookAdult.previewBlobId, 'Active book age thumbnails must remain isolated');

  // 7. Scoped facial expression grids keep Age 12 & Age 20 strictly separate
  const age12Scope = getScopedExpressionsForSelection(updatedFiona, 12);
  const age20Scope = getScopedExpressionsForSelection(updatedFiona, 20);
  assert(
    Object.keys(age12Scope.expressions).length === 2 &&
      Boolean(age12Scope.expressions.happy) &&
      !age20Scope.expressions.happy,
    'Age 12 happy expression must not leak into Age 20 expression grid'
  );

  // 8. Setting default expression & renaming label strictly target the selected scope without touching blobs/slugs
  const prevNeutralBlob20 = age20Scope.expressions.neutral.blobId;
  await setCharacterDefaultExpression('fiona_lorenz', 'happy', { age: 12 }, repo);
  await renameCharacterExpressionLabel('fiona_lorenz', 'happy', 'Bright Grin (Y2)', { age: 12 }, repo);
  const fionaAfterEdit = (await repo.getCharacter('fiona_lorenz'))!;
  assert(
    fionaAfterEdit.ageAppearances?.['12']?.defaultExpression === 'happy',
    'Age 12 default expression updated to happy'
  );
  assert(
    fionaAfterEdit.ageAppearances?.['12']?.expressions.happy.label === 'Bright Grin (Y2)',
    'Age 12 happy label updated cleanly'
  );
  assert(
    fionaAfterEdit.ageAppearances?.['20']?.defaultExpression === 'neutral' &&
      fionaAfterEdit.ageAppearances?.['20']?.expressions.neutral.blobId === prevNeutralBlob20,
    'Age 20 default expression & blob untouched after editing Age 12'
  );

  // 9. Reference audit detects scene/book/continuation references before destructive edit
  const fionaAudit = auditCharacterAssetReferences(
    fionaAfterEdit,
    {
      scope: 'age_expression',
      slug: 'happy',
      blobId: fionaAfterEdit.ageAppearances!['12'].expressions.happy.blobId,
      age: 12,
    },
    ctx
  );
  assert(
    fionaAudit.hasReferences &&
      fionaAudit.referencingScenes.includes('Corridor Confrontation') &&
      fionaAudit.referencingStories.length === 1,
    'Reference audit must warn about scene and story continuation references'
  );

  // Deleting an expression in Age 12 keeps Age 20 sprites completely intact
  await deleteCharacterAgeExpression('fiona_lorenz', 12, 'happy', repo);
  const fionaAfterDelete = (await repo.getCharacter('fiona_lorenz'))!;
  assert(
    !fionaAfterDelete.ageAppearances?.['12']?.expressions.happy &&
      Boolean(fionaAfterDelete.ageAppearances?.['20']?.expressions.neutral),
    'Deleting Age 12 expression must leave Age 20 expressions intact'
  );

  // Changing Fiona's age in Book 1 must not mutate Book Epilogue
  const book1AgedRes = await setBookCharacterAge(bookYear1, fionaAfterDelete, 13, repo);
  const bookAdultAfter = (await repo.getBook('book_adult'))!;
  assert(
    getBookCharacterAgeState(book1AgedRes.book, fionaAfterDelete, [book1AgedRes.book, bookAdultAfter]).currentAge === 13 &&
      getBookCharacterAgeState(bookAdultAfter, fionaAfterDelete, [book1AgedRes.book, bookAdultAfter]).currentAge === 20,
    'Book age changes must remain isolated per book'
  );

  // Stage resolution in Book Adult still resolves Age 20 sprite cleanly
  const adultStageSprite = resolveCharacterSpriteForStage(fionaAfterDelete, 'neutral', undefined, {
    book: bookAdultAfter,
    allBooks: [book1AgedRes.book, bookAdultAfter],
  });
  assert(
    adultStageSprite.status === 'resolved' &&
      adultStageSprite.displayAppearanceAge === 20 &&
      adultStageSprite.imageBlobId === prevNeutralBlob20,
    'Stage resolution for Book Epilogue must still resolve Age 20 sprite'
  );

  // 10. Existing story messages, Story Bible, and duplicate character count remain untouched
  const storyAfter = (await repo.getImportedStory('story_1'))!;
  assert(
    storyAfter.parsedMessages.length === 1 &&
      storyAfter.editedStoryBibleText === 'Canon rules preserved.' &&
      (await repo.getCharacters()).length === 18,
    'Existing story progress, Story Bible, and all 18 characters remain intact'
  );

  console.log('✅ All Character Library & Appearance Workspace tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Test suite threw an error:', err);
  process.exit(1);
});
