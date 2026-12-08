import {
  DEFAULT_OUTFIT_SENTINEL,
  deserializeCharacterFromImport,
  getBookCharacterAgeState,
  resolveCharacterSpriteForStage,
  saveCharacterAgeAppearance,
  selectBookCharacterAppearance,
  serializeCharacterForExport,
  setDefaultOutfitForCharacterAppearance,
} from '../src/services/characterAgeService';
import {
  buildUpdatedBookAgeStateFromOutfitDecision,
  detectSceneOutfitContext,
  evaluateCharacterOutfitForScene,
  formatCharacterOutfitsForPrompt,
  getCharacterOutfitCatalog,
  inferOutfitCategoryAndTags,
  shouldIgnoreLegacyStaleOutfit,
} from '../src/services/characterOutfitService';
import { AiOrchestrator } from '../src/services/aiOrchestrator';
import { DeepSeekParser } from '../src/services/deepseekParser';
import { directStoryPlayStage } from '../src/services/storyStageDirector';
import {
  commitPreparedStoryTurn,
  PreparedStoryCommitContext,
  restoreTurnStateFromStory,
} from '../src/services/storyProgressionController';
import { ensureStoryMemoryInitialized, retrieveRelevantMemoryForPrompt } from '../src/services/storyMemoryService';
import { BookManagerService } from '../src/services/bookManager';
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
    this.scenes.set(scene.id, { ...scene });
  }
  async deleteScene(id: string) {
    this.scenes.delete(id);
  }

  async getImportedStories() {
    return Array.from(this.stories.values());
  }
  async getImportedStory(id: string) {
    return this.stories.get(id) || null;
  }
  async repairPollutedStories() {
    return { repairedCount: 0 };
  }
  async saveImportedStory(story: ImportedStoryRecord) {
    this.stories.set(story.id, JSON.parse(JSON.stringify(story)));
  }
  async deleteImportedStory(id: string) {
    this.stories.delete(id);
  }

  async getImportedSources(bookId?: string) {
    const list = Array.from(this.sources.values());
    return bookId ? list.filter((s) => s.bookId === bookId) : list;
  }
  async getImportedSourcesForBook(bookId: string) {
    return Array.from(this.sources.values()).filter((s) => s.bookId === bookId);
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
    return (this.settings.get('active_book_id') as string) || null;
  }
  async setActiveBookId(id: string | null) {
    if (id) this.settings.set('active_book_id', id);
    else this.settings.delete('active_book_id');
  }
  async getActiveStoryId() {
    return (this.settings.get('active_story_id') as string) || null;
  }
  async setActiveStoryId(id: string | null) {
    if (id) this.settings.set('active_story_id', id);
    else this.settings.delete('active_story_id');
  }
  async saveAiSettings(config: AiProviderConfig) {
    this.settings.set('ai_settings', config);
  }
  async getAiSettings() {
    return this.settings.get('ai_settings') || null;
  }
  async getSetting<T = any>(key: string): Promise<T | null> {
    return this.settings.has(key) ? (this.settings.get(key) as T) : null;
  }
  async saveSetting<T = any>(key: string, value: T) {
    this.settings.set(key, value);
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
  async migrateToUnifiedBookSources() {
    return { migratedCount: 0, backupKey: 'noop' };
  }
  async exportPackage(): Promise<ExportPackage> {
    return { version: 1, exportedAt: new Date().toISOString(), backgrounds: [], characters: [], scenes: [] };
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

async function blobToBase64Mock(blob: Blob): Promise<string> {
  const buf = Buffer.from(await blob.arrayBuffer());
  return `data:${blob.type || 'image/png'};base64,${buf.toString('base64')}`;
}

function base64ToBlobMock(dataUrl: string): Blob {
  const b64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
  return new Blob([Buffer.from(b64, 'base64')], { type: 'image/png' });
}

async function buildCommitContext(params: {
  repo: InMemoryAssetRepository;
  book: BookRecord;
  story: ImportedStoryRecord;
  backgrounds: BackgroundAsset[];
  characters: CharacterAsset[];
  currentTurn: StoryTurn;
  pendingTurn: StoryTurn;
  actionText: string;
  turnId: string;
}): Promise<PreparedStoryCommitContext> {
  const { book, story, backgrounds, characters, currentTurn, pendingTurn, actionText, turnId } = params;
  const resolverCtx = {
    characters,
    detectedCharacters: characters.map((c) => c.name),
  };
  const ensuredMemoryResult = ensureStoryMemoryInitialized(story, resolverCtx, book);
  const memoryRetrieval = retrieveRelevantMemoryForPrompt({
    storyMemory: ensuredMemoryResult.memory,
    activeBook: book,
    story,
    playerAction: actionText,
    ctx: resolverCtx,
  });
  return {
    requestId: `req_${turnId}`,
    isRetry: false,
    startedAt: Date.now() - 100,
    turnTimestamp: Date.now(),
    turnId,
    actionText,
    currentTurn,
    synchronousHistory: [],
    backgrounds,
    characters,
    savedScenes: [],
    authoritativeScene: null,
    activeStory: story,
    activeBook: book,
    resolverCtx: {
      characters,
      detectedCharacters: characters.map((c) => c.name),
    },
    ensuredMemoryResult,
    memoryRetrieval,
    canonRetrieval: {
      enabled: false,
      promptSection: '',
      retrievedEntries: [],
      effectiveDeviations: [],
      diagnosticsSummary: '',
    } as any,
    resolvedCanonConfig: {
      enabled: false,
      autoCorrect: false,
      deviations: [],
    } as any,
    pendingTurn,
    resolvedProvider: 'deepseek',
    resolvedModel: 'deepseek-chat',
    timeouts: {
      totalTimeoutMs: 60000,
      inactivityTimeoutMs: 30000,
      thinkingMaxTokens: 4000,
    } as any,
  };
}

async function runTests() {
  console.log('🧪 Running Contextual Character Outfit Management Tests...');
  const repo = new InMemoryAssetRepository();

  const { book: bookA, story: storyA } = await BookManagerService.createOptionABook(
    {
      title: 'Hogwarts Year 1 - Book A',
      universe: 'Harry Potter',
      genre: 'Fantasy',
      description: 'Contextual outfit test book A.',
    },
    repo
  );
  const { book: bookB } = await BookManagerService.createOptionABook(
    {
      title: 'Secondary Chronicle Book B',
      universe: 'Harry Potter',
      genre: 'Fantasy',
      description: 'Isolated secondary book.',
    },
    repo
  );

  const backgrounds: BackgroundAsset[] = [
    {
      id: 'charms_classroom',
      name: 'Charms Classroom',
      blobId: 'bg_charms',
      tags: ['school', 'classroom'],
      scaleMode: 'cover',
      focalPoint: { x: 50, y: 50 },
      zoom: 1,
      mimeType: 'image/png',
      fileSize: 128,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    },
    {
      id: 'quidditch_pitch',
      name: 'Hogwarts Quidditch Pitch',
      blobId: 'bg_quidditch',
      tags: ['quidditch', 'outdoors'],
      scaleMode: 'cover',
      focalPoint: { x: 50, y: 50 },
      zoom: 1,
      mimeType: 'image/png',
      fileSize: 128,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    },
    {
      id: 'great_hall',
      name: 'Great Hall',
      blobId: 'bg_great_hall',
      tags: ['school', 'hall'],
      scaleMode: 'cover',
      focalPoint: { x: 50, y: 50 },
      zoom: 1,
      mimeType: 'image/png',
      fileSize: 128,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    },
  ];
  for (const bg of backgrounds) {
    await repo.saveBackground(bg, new Blob([bg.id], { type: 'image/png' }));
  }

  // Seed Draco with Age 11 base Hogwarts uniform expressions
  const dracoSeed: CharacterAsset = {
    id: 'draco_malfoy',
    name: 'Draco Malfoy',
    aliases: ['Draco', 'Malfoy'],
    expressions: {},
    defaultExpression: 'neutral',
    age: '11',
    currentAge: 11,
    defaultScale: 1,
    defaultPosition: 'right',
    isShared: true,
    updatedAt: Date.now(),
  };
  await repo.saveCharacter(dracoSeed);

  const baseBlob = new Blob(['draco-hogwarts-uniform'], { type: 'image/png' });
  const dracoWithBase = await saveCharacterAgeAppearance(
    'draco_malfoy',
    {
      age: 11,
      label: 'Age 11 (First Year)',
      appearanceDescription: 'Slytherin Hogwarts school uniform',
      newSpriteUploads: [
        { slug: 'neutral', label: 'Neutral', blob: baseBlob },
        { slug: 'smirk', label: 'Smirk', blob: baseBlob },
      ],
      bookId: bookA.id,
      makeActive: true,
    },
    repo
  );

  const baseNeutralBlobId = dracoWithBase.ageAppearances?.['11']?.expressions?.neutral?.blobId;
  assert(Boolean(baseNeutralBlobId), 'Base Hogwarts uniform neutral sprite should exist');

  // -------------------------------------------------------------------------
  // 1. Adding a Quidditch uniform does NOT replace default or make it active!
  // -------------------------------------------------------------------------
  const quidditchBlob = new Blob(['draco-quidditch-uniform'], { type: 'image/png' });
  const inferred = inferOutfitCategoryAndTags({ name: 'Slytherin Quidditch Uniform' });
  assert(inferred.category === 'quidditch_uniform', 'Should infer quidditch_uniform category');

  const dracoWithQuidditch = await saveCharacterAgeAppearance(
    'draco_malfoy',
    {
      age: 11,
      newOutfitUploads: [
        {
          outfitId: 'quidditch_uniform',
          outfitName: 'Slytherin Quidditch Uniform',
          outfitDescription: 'Green and silver seeker robes with arm guards',
          outfitCategory: 'quidditch_uniform',
          outfitContextTags: ['quidditch practice', 'quidditch match', 'quidditch pitch'],
          setAsDefault: false,
          expressionSlug: 'neutral',
          expressionLabel: 'Neutral',
          blob: quidditchBlob,
        },
        {
          outfitId: 'quidditch_uniform',
          outfitName: 'Slytherin Quidditch Uniform',
          outfitCategory: 'quidditch_uniform',
          outfitContextTags: ['quidditch practice', 'quidditch match', 'quidditch pitch'],
          setAsDefault: false,
          expressionSlug: 'confident',
          expressionLabel: 'Confident',
          blob: quidditchBlob,
        },
      ],
      bookId: bookA.id,
      makeOutfitActive: false,
    },
    repo
  );

  const reloadedBookA1 = (await repo.getBook(bookA.id))!;
  const ageStateAfterAdd = getBookCharacterAgeState(reloadedBookA1, dracoWithQuidditch);
  assert(
    !ageStateAfterAdd.activeOutfitId,
    `Adding Quidditch uniform must NOT activate it in Book A (got ${ageStateAfterAdd.activeOutfitId})`
  );
  assert(
    !dracoWithQuidditch.ageAppearances?.['11']?.activeOutfitId,
    'Adding Quidditch uniform must NOT set global entry.activeOutfitId'
  );
  assert(
    !dracoWithQuidditch.ageAppearances?.['11']?.defaultOutfitId,
    'Adding Quidditch uniform with setAsDefault=false must NOT overwrite defaultOutfitId'
  );

  const spriteBeforeMatch = resolveCharacterSpriteForStage(
    dracoWithQuidditch,
    'neutral',
    undefined,
    { book: reloadedBookA1 }
  );
  assert(
    spriteBeforeMatch.imageBlobId === baseNeutralBlobId && !spriteBeforeMatch.outfitUsed,
    'Draco should still render in his default Hogwarts uniform after adding Quidditch robes'
  );

  // Also test adding an explicit school_uniform outfit & marking it default vs reverting to base
  const formalSchoolBlob = new Blob(['draco-prefect-robes'], { type: 'image/png' });
  let dracoMultipleOutfits = await saveCharacterAgeAppearance(
    'draco_malfoy',
    {
      age: 11,
      newOutfitUploads: [
        {
          outfitId: 'slytherin_school_robes',
          outfitName: 'Slytherin School Robes',
          outfitCategory: 'school_uniform',
          outfitContextTags: ['classroom', 'great hall'],
          setAsDefault: true,
          expressionSlug: 'neutral',
          expressionLabel: 'Neutral',
          blob: formalSchoolBlob,
        },
      ],
      bookId: bookA.id,
    },
    repo
  );
  const catalogWithExplicitDefault = getCharacterOutfitCatalog(dracoMultipleOutfits, reloadedBookA1);
  assert(
    catalogWithExplicitDefault.explicitDefaultOutfitId === 'slytherin_school_robes',
    'Explicitly marking School Robes as default should set explicitDefaultOutfitId'
  );
  const spriteExplicitDefault = resolveCharacterSpriteForStage(
    dracoMultipleOutfits,
    'neutral',
    undefined,
    { book: reloadedBookA1 }
  );
  assert(
    spriteExplicitDefault.outfitUsed === 'slytherin_school_robes',
    'Default resolution should use explicit defaultOutfitId when designated'
  );

  // Revert default back to base Hogwarts appearance cleanly without deleting outfits
  dracoMultipleOutfits = await setDefaultOutfitForCharacterAppearance(
    'draco_malfoy',
    { age: 11, outfitId: null },
    repo
  );
  const catalogRevertedDefault = getCharacterOutfitCatalog(dracoMultipleOutfits, reloadedBookA1);
  assert(
    !catalogRevertedDefault.explicitDefaultOutfitId &&
      catalogRevertedDefault.outfits.length === 2,
    'Reverting to base default should clear explicitDefaultOutfitId while preserving both outfits'
  );

  // -------------------------------------------------------------------------
  // 2. Prompt Formatting includes outfit metadata for both DeepSeek & Gemini
  // -------------------------------------------------------------------------
  const promptOutfits = formatCharacterOutfitsForPrompt(dracoMultipleOutfits, reloadedBookA1);
  assert(
    promptOutfits.includes('quidditch_uniform') &&
      promptOutfits.includes('Quidditch Uniform') &&
      promptOutfits.includes('quidditch practice') &&
      promptOutfits.includes('DEFAULT'),
    `Prompt summary must list outfit IDs, categories, tags, and DEFAULT marker (got: ${promptOutfits})`
  );

  // -------------------------------------------------------------------------
  // 3. Contextual Selection + DeepSeek/Gemini Proposal Validation Across Turns
  // -------------------------------------------------------------------------
  let liveBookA = (await repo.getBook(bookA.id))!;
  let liveStoryA = (await repo.getImportedStory(storyA.id))!;
  let chars = [dracoMultipleOutfits];

  const initialTurn: StoryTurn = {
    backgroundId: 'charms_classroom',
    locationName: 'Charms Classroom',
    characters: [],
    speaker: '',
    dialogue: '',
    narration: 'Professor Flitwick steps onto his stack of books to begin Charms class.',
    choices: [],
  };

  // Turn 1: Unrelated Charms class + unmotivated AI proposal to put Draco in Quidditch gear -> REJECTED!
  const deepSeekCharmsRaw = DeepSeekParser.sanitizeLiveResponse(
    {
      backgroundId: 'charms_classroom',
      locationName: 'Charms Classroom',
      sceneUpdate: {
        transition: false,
        location: 'Charms Classroom',
        locationId: 'charms_classroom',
        reason: 'within_same_location',
      },
      characters: [
        {
          characterId: 'draco_malfoy',
          characterName: 'Draco Malfoy',
          expression: 'smirk',
          outfitId: 'quidditch_uniform',
          position: 'right',
          isSpeaking: true,
        },
      ],
      outfitUpdates: [
        {
          characterId: 'draco_malfoy',
          outfitId: 'quidditch_uniform',
          reason: 'Wearing Quidditch gear',
        },
      ],
      narrative: 'Draco leans back at his desk in Charms class, spinning his quill casually.',
      dialogue: [
        {
          speaker: 'Draco Malfoy',
          text: 'Did you see me on the Quidditch pitch yesterday? Unstoppable.',
          expression: 'smirk',
        },
      ],
      choices: [],
    },
    chars,
    null
  );
  assert(
    Array.isArray(deepSeekCharmsRaw.outfitUpdates) && deepSeekCharmsRaw.outfitUpdates.length === 1,
    'DeepSeekParser.sanitizeLiveResponse must preserve outfitUpdates'
  );

  const turn1Charms = AiOrchestrator.resolveAndSanitizeTurn(
    deepSeekCharmsRaw,
    backgrounds,
    chars,
    null,
    null,
    liveBookA,
    { playerAction: 'Sit down in Charms class and practice Wingardium Leviosa.' }
  );
  const turn1DracoDecision = turn1Charms.outfitDecisions?.find((d) => d.characterId === 'draco_malfoy');
  assert(Boolean(turn1DracoDecision), 'Turn 1 must record Draco outfit decision');
  assert(
    turn1DracoDecision!.aiProposalAccepted === false && !turn1DracoDecision!.resolvedOutfitId,
    `Quidditch uniform in Charms class (even with Quidditch mentioned in dialogue) must be rejected in favor of default uniform (got ${JSON.stringify(turn1DracoDecision)})`
  );
  assert(
    !turn1Charms.characters[0]?.outfitId,
    'Charms class Draco placement should stay on default Hogwarts uniform'
  );

  const commit1 = await commitPreparedStoryTurn(
    await buildCommitContext({
      repo,
      book: liveBookA,
      story: liveStoryA,
      backgrounds,
      characters: chars,
      currentTurn: initialTurn,
      pendingTurn: turn1Charms,
      actionText: 'Sit down in Charms class.',
      turnId: 'turn_1_charms',
    }),
    { repository: repo }
  );
  if (commit1.status !== 'committed') {
    throw new Error('Turn 1 should commit cleanly');
  }
  liveBookA = commit1.updatedBook!;
  liveStoryA = commit1.updatedStory!;

  // Turn 2: Quidditch practice begins at the Quidditch Pitch -> Switches to Quidditch uniform!
  const geminiQuidditchRaw = {
    backgroundId: 'quidditch_pitch',
    locationName: 'Hogwarts Quidditch Pitch',
    sceneUpdate: {
      transition: true,
      location: 'Hogwarts Quidditch Pitch',
      previousLocation: 'Charms Classroom',
      locationId: 'quidditch_pitch',
      reason: 'physical_arrival',
    },
    characters: [
      {
        characterId: 'draco_malfoy',
        characterName: 'Draco Malfoy',
        expression: 'confident',
        outfitId: 'quidditch_uniform',
        position: 'right',
        isSpeaking: true,
      },
    ],
    outfitUpdates: [
      {
        characterId: 'draco_malfoy',
        outfitId: 'quidditch_uniform',
        reason: 'Slytherin Quidditch practice has started on the pitch',
      },
    ],
    narrative:
      'Out on the windswept Quidditch Pitch, Draco mounts his Nimbus 2001 in full Slytherin Quidditch robes.',
    dialogue: [
      {
        speaker: 'Draco Malfoy',
        text: 'Try to keep up on your broom if you can.',
        expression: 'confident',
      },
    ],
    choices: [],
  };

  const turn2Quidditch = AiOrchestrator.resolveAndSanitizeTurn(
    geminiQuidditchRaw,
    backgrounds,
    chars,
    null,
    null,
    liveBookA,
    { playerAction: 'Head down to the Quidditch Pitch for Slytherin practice.' }
  );
  const turn2DracoDecision = turn2Quidditch.outfitDecisions?.find((d) => d.characterId === 'draco_malfoy');
  assert(
    turn2DracoDecision?.resolvedOutfitId === 'quidditch_uniform' &&
      turn2DracoDecision.aiProposalAccepted === true,
    `Turn 2 at Quidditch pitch should equip quidditch_uniform (got ${JSON.stringify(turn2DracoDecision)})`
  );
  assert(
    turn2Quidditch.characters[0]?.outfitId === 'quidditch_uniform',
    'Turn 2 Draco placement should carry quidditch_uniform'
  );
  assert(
    turn2Quidditch.characters[0]?.expression === 'confident',
    'Turn 2 should select confident expression from the Quidditch outfit set'
  );

  const commit2 = await commitPreparedStoryTurn(
    await buildCommitContext({
      repo,
      book: liveBookA,
      story: liveStoryA,
      backgrounds,
      characters: chars,
      currentTurn: turn1Charms,
      pendingTurn: turn2Quidditch,
      actionText: 'Head down to the Quidditch Pitch for practice.',
      turnId: 'turn_2_quidditch',
    }),
    { repository: repo }
  );
  if (commit2.status !== 'committed') {
    throw new Error('Turn 2 should commit cleanly');
  }
  liveBookA = commit2.updatedBook!;
  liveStoryA = commit2.updatedStory!;

  const bookAStateDuringQuidditch = getBookCharacterAgeState(liveBookA, dracoMultipleOutfits);
  assert(
    bookAStateDuringQuidditch.activeOutfitId === 'quidditch_uniform' &&
      bookAStateDuringQuidditch.outfitState?.source === 'ai_validated',
    'Book A should persist activeOutfitId=quidditch_uniform with contextual provenance'
  );

  // Multi-book isolation check: Book B must NOT wear Draco's Quidditch uniform!
  const freshBookB = (await repo.getBook(bookB.id))!;
  const bookBState = getBookCharacterAgeState(freshBookB, dracoMultipleOutfits);
  assert(
    !bookBState.activeOutfitId,
    `Book B must stay isolated on default uniform (got ${bookBState.activeOutfitId})`
  );
  const bookBSprite = resolveCharacterSpriteForStage(
    dracoMultipleOutfits,
    'neutral',
    undefined,
    { book: freshBookB }
  );
  assert(
    bookBSprite.imageBlobId === baseNeutralBlobId && !bookBSprite.outfitUsed,
    'Draco in Book B must still render base Hogwarts uniform'
  );

  // Turn 3: Quidditch practice continues on the pitch (without repeating outfitUpdates) -> Persists!
  const turn3QuidditchContinue = AiOrchestrator.resolveAndSanitizeTurn(
    {
      backgroundId: 'quidditch_pitch',
      locationName: 'Hogwarts Quidditch Pitch',
      sceneUpdate: {
        transition: false,
        location: 'Hogwarts Quidditch Pitch',
        locationId: 'quidditch_pitch',
        reason: 'within_same_location',
      },
      characters: [
        {
          characterId: 'draco_malfoy',
          characterName: 'Draco Malfoy',
          expression: 'neutral',
          position: 'right',
          isSpeaking: true,
        },
      ],
      narration: 'Draco dives past the goal hoops after the Golden Snitch.',
      dialogue: 'Right over here!',
      speaker: 'Draco Malfoy',
      choices: [],
    },
    backgrounds,
    chars,
    null,
    null,
    liveBookA,
    { playerAction: 'Chase the Snitch alongside Draco.' }
  );
  assert(
    turn3QuidditchContinue.characters[0]?.outfitId === 'quidditch_uniform',
    'Turn 3 continuing Quidditch practice should keep Draco in quidditch_uniform'
  );

  const commit3 = await commitPreparedStoryTurn(
    await buildCommitContext({
      repo,
      book: liveBookA,
      story: liveStoryA,
      backgrounds,
      characters: chars,
      currentTurn: turn2Quidditch,
      pendingTurn: turn3QuidditchContinue,
      actionText: 'Chase the Snitch alongside Draco.',
      turnId: 'turn_3_quidditch_continue',
    }),
    { repository: repo }
  );
  if (commit3.status !== 'committed') {
    throw new Error('Turn 3 should commit cleanly');
  }
  liveBookA = commit3.updatedBook!;
  liveStoryA = commit3.updatedStory!;

  // Simulate page reload during Quidditch -> restored turn still resolves Quidditch sprite
  const reloadedBookADuringQuidditch = (await repo.getBook(bookA.id))!;
  const reloadedStoryADuringQuidditch = (await repo.getImportedStory(storyA.id))!;
  const restoredDuringQuidditch = restoreTurnStateFromStory(
    reloadedStoryADuringQuidditch,
    backgrounds
  );
  assert(
    restoredDuringQuidditch?.turn.characters[0]?.outfitId === 'quidditch_uniform',
    'Reloading mid-Quidditch must preserve quidditch_uniform in restored checkpoint'
  );

  // Turn 4: Quidditch ends, characters return to Great Hall (AI omits outfitUpdates!) -> Automatic revert to default!
  const turn4GreatHall = AiOrchestrator.resolveAndSanitizeTurn(
    {
      backgroundId: 'great_hall',
      locationName: 'Great Hall',
      sceneUpdate: {
        transition: true,
        location: 'Great Hall',
        previousLocation: 'Hogwarts Quidditch Pitch',
        locationId: 'great_hall',
        reason: 'physical_arrival',
      },
      characters: [
        {
          characterId: 'draco_malfoy',
          characterName: 'Draco Malfoy',
          expression: 'neutral',
          position: 'right',
          isSpeaking: true,
        },
      ],
      narration:
        'After Quidditch practice ends, Draco walks back inside the castle and sits at the Slytherin table in the Great Hall.',
      dialogue: 'Pass the roast potatoes.',
      speaker: 'Draco Malfoy',
      choices: [],
    },
    backgrounds,
    chars,
    {
      id: 'scene_quidditch',
      name: 'Quidditch Pitch',
      backgroundId: 'quidditch_pitch',
      characters: [
        {
          characterId: 'draco_malfoy',
          characterName: 'Draco Malfoy',
          expression: 'confident',
          outfitId: 'quidditch_uniform',
          position: 'right',
          isSpeaking: true,
        },
      ],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    },
    null,
    reloadedBookADuringQuidditch,
    { playerAction: 'Walk back to the Great Hall for dinner after practice.' }
  );

  const turn4Decision = turn4GreatHall.outfitDecisions?.find((d) => d.characterId === 'draco_malfoy');
  assert(
    !turn4Decision?.resolvedOutfitId && !turn4GreatHall.characters[0]?.outfitId,
    `Returning to Great Hall after Quidditch must revert Draco to default uniform even if AI omits outfitUpdates and previous scene placement held quidditch_uniform (got ${JSON.stringify(turn4Decision)})`
  );

  const commit4 = await commitPreparedStoryTurn(
    await buildCommitContext({
      repo,
      book: reloadedBookADuringQuidditch,
      story: reloadedStoryADuringQuidditch,
      backgrounds,
      characters: chars,
      currentTurn: turn3QuidditchContinue,
      pendingTurn: turn4GreatHall,
      actionText: 'Walk back to the Great Hall for dinner after practice.',
      turnId: 'turn_4_great_hall',
    }),
    { repository: repo }
  );
  if (commit4.status !== 'committed') {
    throw new Error('Turn 4 should commit cleanly');
  }
  const bookAAfterRevert = (await repo.getBook(bookA.id))!;
  const bookAStateAfterRevert = getBookCharacterAgeState(bookAAfterRevert, dracoMultipleOutfits);
  assert(
    !bookAStateAfterRevert.activeOutfitId,
    `Book A state must persist revert to default uniform (got ${bookAStateAfterRevert.activeOutfitId})`
  );

  // Stage Director check after revert
  const stageResultAfterRevert = directStoryPlayStage({
    turn: turn4GreatHall,
    authoritativeScene: null,
    allCharacters: chars,
    activeBook: bookAAfterRevert,
    allBooks: [bookAAfterRevert, freshBookB],
    activeStory: commit4.updatedStory!,
    isConversationStage: true,
    hasSpokenDialogue: true,
    effectiveSpeaker: 'Draco Malfoy',
    effectiveDialogue: 'Pass the roast potatoes.',
    effectiveNarration: turn4GreatHall.narration || '',
  });
  const renderedDracoAfterRevert = stageResultAfterRevert.renderedCharacters.find(
    (c) => c.characterId === 'draco_malfoy'
  );
  assert(
    !renderedDracoAfterRevert?.outfitId,
    'Stage Director must render Draco in default uniform in the Great Hall'
  );

  // -------------------------------------------------------------------------
  // 4. Legacy Stuck Book Save Compatibility (Non-Destructive Auto-Recovery)
  // -------------------------------------------------------------------------
  const legacyStuckBook: BookRecord = {
    ...bookB,
    id: 'legacy_stuck_book',
    characterAgeStates: {
      draco_malfoy: {
        characterId: 'draco_malfoy',
        currentAge: 11,
        ageStatus: 'known',
        activeOutfitId: 'quidditch_uniform',
        // Note: NO outfitState (created before contextual outfit tracking!)
        updatedAt: Date.now() - 86400000,
      },
    },
  };
  const charmsSignals = detectSceneOutfitContext({
    backgroundId: 'charms_classroom',
    locationName: 'Charms Classroom',
    narration: 'Draco sits in Charms class taking notes.',
  });
  assert(
    shouldIgnoreLegacyStaleOutfit(dracoMultipleOutfits, legacyStuckBook, charmsSignals) === true,
    'Legacy book with stuck activeOutfitId=quidditch_uniform and no outfitState must ignore stale outfit in Charms class'
  );
  const legacyStageResult = directStoryPlayStage({
    turn: {
      backgroundId: 'charms_classroom',
      locationName: 'Charms Classroom',
      characters: [
        {
          characterId: 'draco_malfoy',
          characterName: 'Draco Malfoy',
          expression: 'neutral',
          position: 'right',
          isSpeaking: true,
        },
      ],
      speaker: 'Draco Malfoy',
      dialogue: 'Look at the feather.',
      narration: 'Draco sits in Charms class.',
      choices: [],
    },
    authoritativeScene: null,
    allCharacters: chars,
    activeBook: legacyStuckBook,
    allBooks: [legacyStuckBook],
    isConversationStage: true,
    hasSpokenDialogue: true,
    effectiveSpeaker: 'Draco Malfoy',
    effectiveDialogue: 'Look at the feather.',
    effectiveNarration: 'Draco sits in Charms class.',
  });
  assert(
    !legacyStageResult.renderedCharacters[0]?.outfitId,
    'Legacy stuck book should stage Draco in default uniform during Charms class'
  );
  const legacySpriteWithSentinel = resolveCharacterSpriteForStage(
    dracoMultipleOutfits,
    'neutral',
    DEFAULT_OUTFIT_SENTINEL,
    { book: legacyStuckBook }
  );
  assert(
    legacySpriteWithSentinel.imageBlobId === baseNeutralBlobId,
    'DEFAULT_OUTFIT_SENTINEL must bypass stale legacy activeOutfitId without deleting save data'
  );

  // Explicit manual override in Book A (e.g., player chooses School Robes via Character Library -> Wear in Book)
  await selectBookCharacterAppearance(
    bookAAfterRevert,
    dracoMultipleOutfits,
    {
      outfitId: 'slytherin_school_robes',
    },
    repo
  );
  const bookAfterManual = (await repo.getBook(bookA.id))!;
  const evalManualDecision = evaluateCharacterOutfitForScene({
    character: dracoMultipleOutfits,
    activeBook: bookAfterManual,
    sceneSignals: charmsSignals,
    fullTurnNarrative: 'Draco studies Charms quietly.',
  });
  assert(
    evalManualDecision.resolvedOutfitId === 'slytherin_school_robes' &&
      evalManualDecision.source === 'manual_override',
    'Manual non-activity outfit selection should be preserved until context overrides it'
  );

  // -------------------------------------------------------------------------
  // 5. .novelcraft Export / Import Preservation
  // -------------------------------------------------------------------------
  const exported = await serializeCharacterForExport(dracoMultipleOutfits, repo, blobToBase64Mock);
  const importRepo = new InMemoryAssetRepository();
  const reimported = await deserializeCharacterFromImport(
    exported,
    'draco_imported',
    Date.now(),
    importRepo,
    base64ToBlobMock
  );
  const reimportedQuidditch = reimported.ageAppearances?.['11']?.outfits?.quidditch_uniform;
  assert(
    Boolean(
      reimportedQuidditch &&
        reimportedQuidditch.category === 'quidditch_uniform' &&
        reimportedQuidditch.contextTags?.includes('quidditch pitch') &&
        reimportedQuidditch.isDefault === false
    ),
    `Export/import must preserve outfit category, contextTags, and default flags (got ${JSON.stringify(reimportedQuidditch)})`
  );

  console.log('✅ All Contextual Character Outfit Management tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Test run failed with error:', err);
  process.exit(1);
});
