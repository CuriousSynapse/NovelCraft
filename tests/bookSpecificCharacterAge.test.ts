import {
  advanceTimelineForBook,
  applyBookCharacterAgePolicyDecision,
  createAgeAppearanceVariant,
  detectPotentialAgeSuggestionForBook,
  formatAgeAppearanceNotification,
  getBookCharacterAgeState,
  hasPendingAgeAppearanceNotification,
  resolveCharacterSpriteForStage,
  saveCharacterAgeAppearance,
  selectBookCharacterAppearance,
  setBookCharacterAge,
  setDefaultAppearanceForAge,
} from '../src/services/characterAgeService';
import { BookManagerService } from '../src/services/bookManager';
import {
  directStoryPlayStage,
  getAvailableCharacterExpressions,
} from '../src/services/storyStageDirector';
import {
  exportFullWorkspaceBackup,
  restoreFullWorkspaceBackup,
  LocalStorageLike,
} from '../src/services/workspaceBackupService';
import { IAssetRepository } from '../src/services/storage/assetRepository';
import {
  AiProviderConfig,
  BackgroundAsset,
  BookExportPackage,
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

class InMemoryLocalStorage implements LocalStorageLike {
  private map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  clear(): void {
    this.map.clear();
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
    if (char) {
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

  async getImportedSources(bookId?: string) {
    const all = Array.from(this.sources.values());
    return bookId ? all.filter((s) => s.bookId === bookId) : all;
  }
  async getImportedSource(id: string) {
    return this.sources.get(id) || null;
  }
  async saveImportedSource(source: ImportedSourceRecord) {
    this.sources.set(source.id, JSON.parse(JSON.stringify(source)));
  }
  async deleteImportedSource(id: string) {
    this.sources.delete(id);
  }
  async repairPollutedStories() {
    return { repairedCount: 0 };
  }
  async migrateToUnifiedBookSources() {
    return { migratedCount: 0, backupKey: '' };
  }
  async backupPreMigration() {
    return { timestamp: Date.now(), storyCount: this.stories.size, backupKey: '' };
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
  async saveAiSettings(config: AiProviderConfig) {
    this.settings.set('ai_config', config);
  }
  async getSetting<T = any>(key: string): Promise<T | null> {
    return this.settings.has(key) ? (this.settings.get(key) as T) : null;
  }
  async saveSetting<T = any>(key: string, value: T) {
    this.settings.set(key, value);
  }
  async getAllSettings() {
    return Array.from(this.settings.entries()).map(([key, value]) => ({ key, value }));
  }
  async deleteSetting(key: string) {
    this.settings.delete(key);
  }
  async getAllBlobIds() {
    return Array.from(this.blobs.keys());
  }
  async replaceWorkspaceStores(data: {
    backgrounds: BackgroundAsset[];
    characters: CharacterAsset[];
    scenes: SceneConfig[];
    imported_stories: ImportedStoryRecord[];
    imported_sources: ImportedSourceRecord[];
    books: BookRecord[];
    settings: Array<{ key: string; value: any }>;
    blobs?: Array<{ id: string; blob: Blob }>;
  }) {
    await this.clearAll();
    data.backgrounds.forEach((b) => this.backgrounds.set(b.id, JSON.parse(JSON.stringify(b))));
    data.characters.forEach((c) => this.characters.set(c.id, JSON.parse(JSON.stringify(c))));
    data.scenes.forEach((s) => this.scenes.set(s.id, JSON.parse(JSON.stringify(s))));
    data.imported_stories.forEach((st) => this.stories.set(st.id, JSON.parse(JSON.stringify(st))));
    data.imported_sources.forEach((so) => this.sources.set(so.id, JSON.parse(JSON.stringify(so))));
    data.books.forEach((bk) => this.books.set(bk.id, JSON.parse(JSON.stringify(bk))));
    data.settings.forEach((st) => this.settings.set(st.key, st.value));
    (data.blobs || []).forEach((bl) => this.blobs.set(bl.id, bl.blob));
  }
  async getActiveStoryId() {
    return this.settings.get('active_story_id') || null;
  }
  async setActiveStoryId(id: string | null) {
    this.settings.set('active_story_id', id);
  }
  async getActiveBookId() {
    return this.settings.get('active_book_id') || null;
  }
  async setActiveBookId(id: string | null) {
    this.settings.set('active_book_id', id);
  }

  async exportPackage(): Promise<ExportPackage> {
    throw new Error('Not needed in test');
  }
  async importPackage() {
    return { importedBgs: 0, importedChars: 0, importedScenes: 0 };
  }
  async getStorageEstimate() {
    return { usedBytes: 0, quotaBytes: 1000000, percent: 0 };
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

function makeFakeImageBlob(tag: string): Blob {
  return new Blob([`PNG_TAG:${tag}`], { type: 'image/png' });
}

async function runTests() {
  console.log('Running Book-Specific Character Ages & Deterministic Sprite Selection tests...');

  const repo = new InMemoryAssetRepository();
  const now = Date.now();

  await repo.saveBackground(
    {
      id: 'courtyard',
      name: 'Courtyard',
      blobId: 'bg_courtyard_blob',
      mimeType: 'image/png',
      scaleMode: 'cover',
      focalPoint: { x: 50, y: 50 },
      zoom: 1,
      fileSize: 64,
      tags: ['school'],
      isShared: true,
      createdAt: now,
      updatedAt: now,
    },
    makeFakeImageBlob('bg_courtyard')
  );

  // Create Book A ("Year One") and Book B ("Adult Years")
  const bookA: BookRecord = {
    id: 'book_a',
    title: 'Book A - Childhood',
    universe: 'Original',
    genre: 'Fantasy',
    description: 'Fiona at age 12',
    status: 'in_progress',
    activeStoryId: 'story_a',
    backgroundIds: ['courtyard'],
    characterIds: ['fiona'],
    sceneIds: ['scene_a'],
    createdAt: now,
    updatedAt: now,
    lastPlayedAt: now,
  };
  const bookB: BookRecord = {
    id: 'book_b',
    title: 'Book B - Return',
    universe: 'Original',
    genre: 'Fantasy',
    description: 'Fiona at age 20',
    status: 'in_progress',
    activeStoryId: 'story_b',
    backgroundIds: ['courtyard'],
    characterIds: ['fiona'],
    sceneIds: ['scene_b'],
    createdAt: now,
    updatedAt: now,
    lastPlayedAt: now,
  };
  await repo.saveBook(bookA);
  await repo.saveBook(bookB);

  const makeStory = (id: string, title: string): ImportedStoryRecord => ({
    id,
    title,
    createdAt: now,
    updatedAt: now,
    transcriptFileName: `${id}.json`,
    originalTranscriptJson: '[]',
    parsedMessages: [],
    editableSummary: '',
    hasStoryBible: false,
    originalStoryBibleText: '',
    editedStoryBibleText: '',
    detectedCharacters: [],
    extractedCharacterProfiles: [],
    extractedContinuityRules: [],
    potentialConflicts: [],
    continuationPoint: {
      lastSpeaker: '',
      lastDialogue: '',
      backgroundId: 'courtyard',
      characters: [{ characterId: 'fiona', characterName: 'Fiona', expression: 'neutral', position: 'right' }],
    },
  });
  await repo.saveImportedStory(makeStory('story_a', 'Story A'));
  await repo.saveImportedStory(makeStory('story_b', 'Story B'));

  const makeScene = (id: string, bookId: string): SceneConfig => ({
    id,
    name: `Scene ${bookId}`,
    bookId,
    backgroundId: 'courtyard',
    characters: [{ characterId: 'fiona', characterName: 'Fiona', expression: 'neutral', position: 'right', isSpeaking: true }],
    lighting: 'day',
    dialogue: { speaker: 'Fiona', text: 'Hello!' },
    createdAt: now,
    updatedAt: now,
  });
  await repo.saveScene(makeScene('scene_a', 'book_a'));
  await repo.saveScene(makeScene('scene_b', 'book_b'));

  // Shared Fiona character identity + Age 12 & Age 20 appearances
  const fionaBase: CharacterAsset = {
    id: 'fiona',
    name: 'Fiona',
    expressions: {},
    defaultExpression: 'neutral',
    aliases: ['Fiona'],
    description: 'Shared character across multiple books',
    tags: ['shared'],
    defaultScale: 1,
    defaultPosition: 'right',
    isShared: true,
    createdAt: now,
    updatedAt: now,
  };
  await repo.saveCharacter(fionaBase);

  // Save Age 12 sprites (neutral + happy_12) & assign to Book A
  await saveCharacterAgeAppearance('fiona', {
    age: 12,
    label: 'Age 12',
    bookId: 'book_a',
    makeActive: true,
    defaultExpression: 'neutral',
    newSpriteUploads: [
      { slug: 'neutral', label: 'Neutral 12', blob: makeFakeImageBlob('fiona_12_neutral') },
      { slug: 'happy_12', label: 'Happy 12', blob: makeFakeImageBlob('fiona_12_happy') },
    ],
  }, repo);

  // Save Age 20 sprites (neutral + confident_20) & assign to Book B
  await saveCharacterAgeAppearance('fiona', {
    age: 20,
    label: 'Age 20',
    bookId: 'book_b',
    makeActive: true,
    defaultExpression: 'neutral',
    newSpriteUploads: [
      { slug: 'neutral', label: 'Neutral 20', blob: makeFakeImageBlob('fiona_20_neutral') },
      { slug: 'confident_20', label: 'Confident 20', blob: makeFakeImageBlob('fiona_20_confident') },
    ],
  }, repo);

  let latestFiona = (await repo.getCharacter('fiona'))!;
  let latestBookA = (await repo.getBook('book_a'))!;
  let latestBookB = (await repo.getBook('book_b'))!;
  let allBooks = await repo.getBooks();

  // TEST 1: Fiona Age 12 in Book A -> Age 12 sprite & Age 12 expressions render
  const spriteBookA = resolveCharacterSpriteForStage(latestFiona, 'happy_12', undefined, {
    book: latestBookA,
    allBooks,
  });
  assert(spriteBookA.status === 'resolved', 'Book A Fiona should resolve Age 12 sprite');
  assert(spriteBookA.displayAppearanceAge === 12, 'Book A Fiona displayAppearanceAge must be 12');
  assert(spriteBookA.imageBlobId?.includes('age12') === true, 'Book A must select Age 12 blob');
  const exprsA = getAvailableCharacterExpressions(latestFiona, undefined, latestBookA, allBooks);
  assert(exprsA.includes('happy_12') && !exprsA.includes('confident_20'), 'Book A expressions must come strictly from Age 12');

  // TEST 2: Same Fiona Age 20 in Book B -> Age 20 sprite & Age 20 expressions render (Age 12 untouched)
  const spriteBookB = resolveCharacterSpriteForStage(latestFiona, 'confident_20', undefined, {
    book: latestBookB,
    allBooks,
  });
  assert(spriteBookB.status === 'resolved', 'Book B Fiona should resolve Age 20 sprite');
  assert(spriteBookB.displayAppearanceAge === 20, 'Book B Fiona displayAppearanceAge must be 20');
  assert(spriteBookB.imageBlobId?.includes('age20') === true, 'Book B must select Age 20 blob');
  const exprsB = getAvailableCharacterExpressions(latestFiona, undefined, latestBookB, allBooks);
  assert(exprsB.includes('confident_20') && !exprsB.includes('happy_12'), 'Book B expressions must come strictly from Age 20');

  // TEST 3: Switching active book dynamically updates stage sprite & expressions in Stage Director
  const stageA = directStoryPlayStage({
    turn: {
      backgroundId: 'courtyard',
      characters: [{ characterId: 'fiona', expression: 'happy_12', position: 'right', isSpeaking: true }],
      speaker: 'Fiona',
      dialogue: 'Hi!',
      choices: [],
    },
    authoritativeScene: await repo.getScene('scene_a'),
    allCharacters: [latestFiona],
    activeBook: latestBookA,
    storyUpdatedAt: now + 1000,
    isConversationStage: true,
    hasSpokenDialogue: true,
    effectiveSpeaker: 'Fiona',
    effectiveDialogue: 'Hi!',
    effectiveNarration: '',
  });
  assert(stageA.renderedCharacters[0]?.expression === 'happy_12', 'Book A stage uses Age 12 expression');

  const stageB = directStoryPlayStage({
    turn: {
      backgroundId: 'courtyard',
      characters: [{ characterId: 'fiona', expression: 'happy_12', position: 'right', isSpeaking: true }],
      speaker: 'Fiona',
      dialogue: 'Hello!',
      choices: [],
    },
    authoritativeScene: await repo.getScene('scene_b'),
    allCharacters: [latestFiona],
    activeBook: latestBookB,
    storyUpdatedAt: now + 1000,
    isConversationStage: true,
    hasSpokenDialogue: true,
    effectiveSpeaker: 'Fiona',
    effectiveDialogue: 'Hello!',
    effectiveNarration: '',
  });
  assert(
    stageB.renderedCharacters[0]?.expression !== 'happy_12',
    'Book B stage must NOT resolve Age 12-only expression when Fiona is 20 in Book B'
  );

  // TEST 4: Editing/aging Fiona in Book A never affects Book B
  const ageResA = await setBookCharacterAge(latestBookA, latestFiona, 13, repo);
  latestBookA = ageResA.book;
  latestBookB = (await repo.getBook('book_b'))!;
  allBooks = await repo.getBooks();
  assert(getBookCharacterAgeState(latestBookA, latestFiona, allBooks).currentAge === 13, 'Book A Fiona aged to 13');
  assert(getBookCharacterAgeState(latestBookB, latestFiona, allBooks).currentAge === 20, 'Book B Fiona remains Age 20');

  // Revert Book A back to 12 for multi-variant tests
  latestBookA = (await setBookCharacterAge(latestBookA, latestFiona, 12, repo)).book;
  allBooks = await repo.getBooks();

  // TEST 5: Missing age appearance (Fiona Age 25 with no Age 25 sprite) renders silhouette + notification, NEVER falls back to 12/20
  const bookC: BookRecord = {
    id: 'book_c',
    title: 'Book C - Future',
    universe: 'Original',
    genre: 'Fantasy',
    description: 'Fiona at 25',
    status: 'in_progress',
    activeStoryId: 'story_a',
    backgroundIds: ['courtyard'],
    characterIds: ['fiona'],
    sceneIds: [],
    createdAt: now,
    updatedAt: now,
    lastPlayedAt: now,
  };
  await repo.saveBook(bookC);
  const resC25 = await setBookCharacterAge(bookC, latestFiona, 25, repo);
  let latestBookC = resC25.book;
  allBooks = await repo.getBooks();

  const spriteBookC = resolveCharacterSpriteForStage(latestFiona, 'neutral', undefined, {
    book: latestBookC,
    allBooks,
  });
  assert(spriteBookC.status === 'silhouette', 'Age 25 without sprite must render neutral silhouette');
  assert(spriteBookC.imageBlobId === null, 'Age 25 without sprite must NEVER fall back to Age 12 or 20 imageBlobId');
  assert(
    hasPendingAgeAppearanceNotification(latestFiona, latestBookC, allBooks) === true,
    'Book C Age 25 must trigger pending age appearance notification'
  );
  assert(
    formatAgeAppearanceNotification(latestFiona, latestBookC, allBooks).includes('25'),
    'Notification text must mention Age 25'
  );

  // Explicit user confirmation of keep_previous allows showing previous sprite ONLY in Book C
  latestBookC = (await applyBookCharacterAgePolicyDecision(latestBookC, latestFiona, 'keep_previous', repo)).book;
  const spriteBookCKeepPrev = resolveCharacterSpriteForStage(latestFiona, 'neutral', undefined, {
    book: latestBookC,
    allBooks: await repo.getBooks(),
  });
  assert(spriteBookCKeepPrev.status === 'resolved', 'Explicit keep_previous shows prior sprite when confirmed');

  // TEST 6: Multiple appearances per age (variants + default marking + active selection in current book)
  const varCreated = await createAgeAppearanceVariant('fiona', 12, 'Winter Uniform', { bookId: 'book_a' }, repo);
  await saveCharacterAgeAppearance('fiona', {
    age: 12,
    variantId: varCreated.variantId,
    variantName: 'Winter Uniform',
    bookId: 'book_a',
    makeActive: true,
    newSpriteUploads: [
      { slug: 'neutral', label: 'Winter Neutral', blob: makeFakeImageBlob('fiona_12_winter_neutral') },
      { slug: 'shivering', label: 'Winter Shivering', blob: makeFakeImageBlob('fiona_12_winter_shiver') },
    ],
  }, repo);
  latestFiona = (await repo.getCharacter('fiona'))!;
  latestBookA = (await repo.getBook('book_a'))!;
  allBooks = await repo.getBooks();

  const spriteWinter = resolveCharacterSpriteForStage(latestFiona, 'shivering', undefined, {
    book: latestBookA,
    allBooks,
  });
  assert(spriteWinter.status === 'resolved', 'Winter Uniform variant expression must resolve');
  assert(spriteWinter.displayAppearanceVariantId === varCreated.variantId, 'Must report Winter Uniform variantId');
  assert(spriteWinter.imageBlobId?.includes(varCreated.variantId) === true, 'Must load Winter Uniform blob');

  // Switch back to default variant in Book A and test setDefaultAppearanceForAge
  latestFiona = await setDefaultAppearanceForAge('fiona', 12, varCreated.variantId, repo);
  assert(
    latestFiona.ageAppearances?.['12']?.defaultVariantId === varCreated.variantId,
    'Default variant for Age 12 must update cleanly'
  );
  latestBookA = (await selectBookCharacterAppearance(latestBookA, latestFiona, { appearanceId: 'default' }, repo)).book;
  const spriteDefaultBack = resolveCharacterSpriteForStage(latestFiona, 'happy_12', undefined, {
    book: latestBookA,
    allBooks: await repo.getBooks(),
  });
  assert(
    spriteDefaultBack.displayAppearanceVariantId === 'default' && spriteDefaultBack.status === 'resolved',
    'Book A explicit appearance selection must override age default cleanly'
  );

  // TEST 7: Reload & Timeline idempotency (zero double-aging, zero cross-book pollution)
  const tl1 = await advanceTimelineForBook('book_a', {
    eventId: 'ev_y2',
    label: 'Year 2',
    yearsDelta: 1,
    characterIds: ['fiona'],
  }, repo);
  assert(tl1.skippedDuplicateEvent === false, 'First timeline event must apply');
  assert(tl1.book.characterAgeStates?.['fiona']?.currentAge === 13, 'Book A Fiona aged 12 -> 13');
  assert((await repo.getBook('book_b'))?.characterAgeStates?.['fiona']?.currentAge === 20, 'Book B Fiona STILL 20 after Book A timeline event');

  const tl2 = await advanceTimelineForBook('book_a', {
    eventId: 'ev_y2',
    label: 'Year 2',
    yearsDelta: 1,
    characterIds: ['fiona'],
  }, repo);
  assert(tl2.skippedDuplicateEvent === true, 'Repeating same eventId after reload must be idempotent (no double-aging)');
  assert(tl2.book.characterAgeStates?.['fiona']?.currentAge === 13, 'Age stays 13 on replay');

  // TEST 8: Ambiguous legacy shared character safety (never guesses)
  const legacyBookX: BookRecord = {
    id: 'book_x_legacy',
    title: 'Legacy Book X',
    universe: 'Original',
    genre: 'Fantasy',
    description: 'Unmigrated book referencing shared Fiona',
    status: 'in_progress',
    activeStoryId: 'story_a',
    backgroundIds: ['courtyard'],
    characterIds: ['fiona'],
    sceneIds: [],
    createdAt: now,
    updatedAt: now,
    lastPlayedAt: now,
  };
  await repo.saveBook(legacyBookX);
  const allWithLegacy = await repo.getBooks();
  const ambiguousState = getBookCharacterAgeState(legacyBookX, latestFiona, allWithLegacy);
  assert(
    ambiguousState.ageStatus === 'ambiguous_review',
    'Legacy unmigrated multi-book shared character with distinct ageAppearances MUST trigger ambiguous_review instead of guessing'
  );
  const ambiguousSprite = resolveCharacterSpriteForStage(latestFiona, 'neutral', undefined, {
    book: legacyBookX,
    allBooks: allWithLegacy,
  });
  assert(
    ambiguousSprite.status === 'silhouette' && ambiguousSprite.reason === 'ambiguous_review',
    'Ambiguous shared character must render silhouette until user confirms age'
  );

  // Confirming legacyBookX resolves it without touching Book A or Book B
  const confirmedLegacy = await setBookCharacterAge(legacyBookX, latestFiona, 20, repo);
  assert(
    getBookCharacterAgeState(confirmedLegacy.book, latestFiona, await repo.getBooks()).ageStatus === 'known' &&
      getBookCharacterAgeState(confirmedLegacy.book, latestFiona, await repo.getBooks()).currentAge === 20,
    'Confirming age resolves ambiguous_review for that book only'
  );

  // Optional non-destructive AI/local detection heuristic check
  const ageSuggestion = detectPotentialAgeSuggestionForBook(
    latestFiona,
    getBookCharacterAgeState(confirmedLegacy.book, latestFiona),
    { recentStoryText: 'Fiona is now 22 and stands by the courtyard gate.' }
  );
  assert(ageSuggestion?.suggestedAge === 22, 'Optional detector spots explicit age mention without auto-mutating');
  assert(
    (await repo.getBook('book_x_legacy'))?.characterAgeStates?.['fiona']?.currentAge === 20,
    'Detection must NEVER mutate stored age automatically'
  );

  // TEST 9: Duplication, .novelcraft export/import, and Workspace Backup preserve per-book ages & variants
  const dupRes = await BookManagerService.duplicateBook('book_b', repo);
  assert(
    dupRes.book.characterAgeStates?.['fiona']?.currentAge === 20,
    'Duplicated Book B must preserve Fiona Age 20'
  );
  const pkg: BookExportPackage = await BookManagerService.exportBookPackage('book_a', repo);
  assert(
    pkg.book.characterAgeStates?.['fiona']?.currentAge === 13,
    'Exported .novelcraft package must preserve Book A characterAgeStates'
  );

  const importRepo = new InMemoryAssetRepository();
  const imported = await BookManagerService.importBookPackage(pkg, true, importRepo);
  assert(
    imported.book.characterAgeStates?.['fiona']?.currentAge === 13,
    'Imported .novelcraft package must preserve per-book age state'
  );
  const importedFiona = (await importRepo.getCharacter('fiona'))!;
  assert(
    Object.keys(importedFiona.ageAppearances?.['12']?.variants || {}).length >= 2,
    'Imported character must retain multiple appearance variants per age'
  );

  // Full workspace backup/restore
  const ls = new InMemoryLocalStorage();
  const backupExport = await exportFullWorkspaceBackup({ repo, storage: ls });
  const restoreRepo = new InMemoryAssetRepository();
  await restoreFullWorkspaceBackup(backupExport.blob, {
    mode: 'replace',
    repo: restoreRepo,
    storage: ls,
  });
  const restoredBookA = (await restoreRepo.getBook('book_a'))!;
  const restoredBookB = (await restoreRepo.getBook('book_b'))!;
  assert(restoredBookA.characterAgeStates?.['fiona']?.currentAge === 13, 'Backup restore preserves Book A Age 13');
  assert(restoredBookB.characterAgeStates?.['fiona']?.currentAge === 20, 'Backup restore preserves Book B Age 20');

  console.log('✅ All Book-Specific Character Ages & Deterministic Sprite Selection tests PASSED!');
}

runTests().catch((err) => {
  console.error('❌ Test run failed:', err);
  process.exit(1);
});
