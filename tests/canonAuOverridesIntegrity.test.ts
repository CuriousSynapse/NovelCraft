import { HARRY_POTTER_DEFAULT_COLLECTION } from '../src/data/harryPotterCanonSeed';
import {
  analyzeBookAuDeviations,
  collectEffectiveBookDeviations,
  confirmAuSuggestionOnConfig,
  getDefaultCanonCollections,
  rejectAuSuggestionOnConfig,
  resolveBookCanonConfig,
  retrieveRelevantCanonForPrompt,
} from '../src/services/canonKnowledgeService';
import { validateTurnAgainstCanon } from '../src/services/canonValidationService';
import { BookManagerService } from '../src/services/bookManager';
import { AiOrchestrator } from '../src/services/aiOrchestrator';
import {
  AiProviderConfig,
  BackgroundAsset,
  BookCanonConfig,
  BookRecord,
  CharacterAsset,
  ExportPackage,
  ImportedSourceRecord,
  ImportedStoryRecord,
  SceneConfig,
  StoryMemoryState,
  StoryTurn,
} from '../src/types/vn';
import { IAssetRepository } from '../src/services/storage/assetRepository';

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`❌ Assertion Failed: ${message}`);
    process.exit(1);
  }
}

class InMemoryAssetRepo implements IAssetRepository {
  public books = new Map<string, BookRecord>();
  public stories = new Map<string, ImportedStoryRecord>();
  public backgrounds = new Map<string, BackgroundAsset>();
  public characters = new Map<string, CharacterAsset>();
  public scenes = new Map<string, SceneConfig>();
  public blobs = new Map<string, Blob>();
  public settings = new Map<string, unknown>();
  public activeBookId: string | null = null;
  public activeStoryId: string | null = null;

  public sources = new Map<string, ImportedSourceRecord>();

  async getBackgrounds() {
    return Array.from(this.backgrounds.values()).map((x) => JSON.parse(JSON.stringify(x)));
  }
  async getBackground(id: string) {
    const b = this.backgrounds.get(id);
    return b ? JSON.parse(JSON.stringify(b)) : null;
  }
  async saveBackground(asset: BackgroundAsset, imageBlob?: Blob) {
    this.backgrounds.set(asset.id, JSON.parse(JSON.stringify(asset)));
    if (imageBlob) this.blobs.set(asset.blobId, imageBlob);
  }
  async deleteBackground(id: string) {
    this.backgrounds.delete(id);
  }
  async getCharacters() {
    return Array.from(this.characters.values()).map((x) => JSON.parse(JSON.stringify(x)));
  }
  async getCharacter(id: string) {
    const c = this.characters.get(id);
    return c ? JSON.parse(JSON.stringify(c)) : null;
  }
  async saveCharacter(asset: CharacterAsset) {
    this.characters.set(asset.id, JSON.parse(JSON.stringify(asset)));
  }
  async saveCharacterExpression(_characterId: string, _slug: string, _label: string, _blob: Blob) {}
  async deleteCharacterExpression(_characterId: string, _slug: string) {}
  async deleteCharacter(id: string) {
    this.characters.delete(id);
  }
  async getScenes() {
    return Array.from(this.scenes.values()).map((x) => JSON.parse(JSON.stringify(x)));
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
  async getBlob(id: string) {
    return this.blobs.get(id) || null;
  }
  async getBlobUrl(id: string) {
    return id ? `blob:test/${id}` : null;
  }
  async saveBlob(id: string, blob: Blob) {
    this.blobs.set(id, blob);
  }
  async deleteBlob(id: string) {
    this.blobs.delete(id);
  }
  async getImportedStories() {
    return Array.from(this.stories.values()).map((x) => JSON.parse(JSON.stringify(x)));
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
    return this.activeStoryId;
  }
  async setActiveStoryId(id: string | null) {
    this.activeStoryId = id;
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
    this.sources.set(source.id, JSON.parse(JSON.stringify(source)));
  }
  async deleteImportedSource(id: string) {
    this.sources.delete(id);
  }
  async migrateToUnifiedBookSources() {
    return { migratedCount: 0, backupKey: 'backup_test' };
  }
  async getBooks() {
    return Array.from(this.books.values()).map((x) => JSON.parse(JSON.stringify(x)));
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
    return this.activeBookId;
  }
  async setActiveBookId(id: string | null) {
    this.activeBookId = id;
  }
  async backupPreMigration() {
    return { timestamp: Date.now(), storyCount: this.stories.size, backupKey: 'backup_test' };
  }
  async getPreMigrationBackup() {
    return null;
  }
  async migrateExistingStoryToBook1() {
    return null;
  }
  async getAiSettings() {
    return this.getSetting<AiProviderConfig>('ai_config');
  }
  async saveAiSettings(settings: AiProviderConfig) {
    await this.saveSetting('ai_config', settings);
  }
  async getSetting<T = unknown>(key: string) {
    return this.settings.has(key) ? (JSON.parse(JSON.stringify(this.settings.get(key))) as T) : null;
  }
  async saveSetting(key: string, value: unknown) {
    this.settings.set(key, JSON.parse(JSON.stringify(value)));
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
  async importPackage(_data: ExportPackage) {
    return { importedBgs: 0, importedChars: 0, importedScenes: 0 };
  }
  async getStorageEstimate() {
    return { usedBytes: 0, quotaBytes: 1000000, percent: 0 };
  }
  async clearAll() {
    this.books.clear();
    this.stories.clear();
    this.backgrounds.clear();
    this.characters.clear();
    this.scenes.clear();
    this.blobs.clear();
    this.settings.clear();
  }
}

const HP_COL = HARRY_POTTER_DEFAULT_COLLECTION;

const EMPTY_BOOK_CONFIG: BookCanonConfig = {
  enabled: true,
  collectionId: HP_COL.id,
  adherenceMode: 'strict_canon',
  enableExternalSearch: false,
  deviations: [],
};

const sampleBackgrounds: BackgroundAsset[] = [
  {
    id: 'great_hall',
    name: 'Great Hall',
    blobId: 'bg_gh',
    tags: [],
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/png',
    fileSize: 100,
    updatedAt: 1,
  },
];

const sampleCharacters: CharacterAsset[] = [
  {
    id: 'harry_potter',
    name: 'Harry Potter',
    expressions: {},
    defaultExpression: 'neutral',
    defaultScale: 1,
    defaultPosition: 'left',
    tags: [],
    updatedAt: 1,
  },
  {
    id: 'hermione_granger',
    name: 'Hermione Granger',
    expressions: {},
    defaultExpression: 'neutral',
    defaultScale: 1,
    defaultPosition: 'center',
    tags: [],
    updatedAt: 1,
  },
  {
    id: 'blaise_zabini',
    name: 'Blaise Zabini',
    expressions: {},
    defaultExpression: 'neutral',
    defaultScale: 1,
    defaultPosition: 'right',
    tags: [],
    updatedAt: 1,
  },
];

async function runTests() {
  console.log('Running Canon AU Override Data-Integrity Tests (8 Required Scenarios + Provider Parity)...');

  // 1. No AU instruction exists + Character Initialization (Slytherin OC interacting with Harry, Hermione, Blaise)
  {
    const repo = new InMemoryAssetRepo();
    const { book, story } = await BookManagerService.createOptionABook(
      {
        title: 'The Grey Line',
        universe: 'Harry Potter',
        genre: 'Fantasy',
        description: 'A Slytherin fifth-year navigating alliances across Hogwarts.',
        gameBibleText: [
          'Character Creation:',
          '- Protagonist House: Slytherin',
          '- Starting Scene: Great Hall',
          'Note: The protagonist is in Slytherin and crosses paths with Harry Potter, Hermione Granger, and Blaise Zabini.',
        ].join('\n'),
        storyBibleText: [
          'Protagonist: Elena Vance (Slytherin fifth-year).',
          'Harry Potter and Hermione Granger are studying near the library while Elena returns from Slytherin dungeons.',
          'Blaise Zabini shares Potions with students from Hufflepuff and Gryffindor.',
        ].join('\n'),
      },
      repo
    );

    const { config, collection } = resolveBookCanonConfig({
      book,
      story,
      collections: [HP_COL],
    });
    const analysis = analyzeBookAuDeviations({
      collection,
      bookConfig: config,
      storyBibleText: story.editedStoryBibleText,
      gameBibleText: story.gameBibleText,
      storyMemory: story.storyMemory,
    });

    assert(
      analysis.effectiveDeviations.length === 0,
      `Test 1 failed: expected 0 active AU overrides, got ${analysis.effectiveDeviations.length}: ${JSON.stringify(
        analysis.effectiveDeviations
      )}`
    );
    assert(
      analysis.pendingSuggestions.length === 0,
      `Test 1 failed: expected 0 pending suggestions, got ${analysis.pendingSuggestions.length}`
    );

    const retrieval = retrieveRelevantCanonForPrompt({
      collection,
      bookConfig: config,
      storyBibleText: story.editedStoryBibleText,
      gameBibleText: story.gameBibleText,
      playerAction: 'Speak with Harry Potter, Hermione Granger, and Blaise Zabini',
      maxEntries: 10,
    });
    assert(
      !retrieval.promptSection.includes('BOOK AU OVERRIDE'),
      'Test 1 failed: prompt must NOT contain any BOOK AU OVERRIDE when no explicit AU instruction exists'
    );
    assert(
      retrieval.promptSection.includes('Harry Potter') &&
        retrieval.promptSection.includes('house: Gryffindor') &&
        retrieval.promptSection.includes('Hermione Granger') &&
        retrieval.promptSection.includes('Blaise Zabini') &&
        retrieval.promptSection.includes('house: Slytherin'),
      'Test 1 failed: default canon houses must remain intact for Harry, Hermione, and Blaise'
    );
  }

  // 2. Character merely mentioned in another house's common room / location
  {
    const storyBibleText = [
      'Harry Potter sneaked into the Slytherin common room under Polyjuice Potion.',
      'Hermione Granger waited outside the Slytherin common room corridor.',
    ].join('\n');
    const storyMemory: StoryMemoryState = {
      version: 1,
      updatedAt: 1,
      facts: [
        {
          id: 'mem_fact_loc_1',
          summary: 'Blaise Zabini met his classmate near the Hufflepuff common room.',
          category: 'settled_fact',
          subjects: ['Blaise Zabini'],
          knownBy: ['Player'],
          sourceTurnIds: ['t1'],
          sourceMessageIds: ['m1'],
          confidence: 'confirmed',
          createdAt: 1,
          updatedAt: 1,
        },
        {
          id: 'mem_fact_loc_2',
          summary: 'Harry spoke with Draco in Slytherin common room.',
          category: 'settled_fact',
          subjects: ['Harry Potter', 'Draco Malfoy'],
          knownBy: ['Player'],
          sourceTurnIds: ['t2'],
          sourceMessageIds: ['m2'],
          confidence: 'confirmed',
          createdAt: 2,
          updatedAt: 2,
        },
      ],
      events: [],
      agreements: [],
      characterKnowledge: {},
      relationships: [],
    };

    const analysis = analyzeBookAuDeviations({
      collection: HP_COL,
      bookConfig: EMPTY_BOOK_CONFIG,
      storyBibleText,
      storyMemory,
    });

    assert(
      analysis.effectiveDeviations.length === 0,
      `Test 2 failed: common room mentions must produce 0 active overrides, got ${analysis.effectiveDeviations.length}`
    );
    assert(
      analysis.pendingSuggestions.length === 0,
      `Test 2 failed: common room mentions must produce 0 pending suggestions, got ${analysis.pendingSuggestions.length}`
    );
    // Forensic trace should show that the old legacy regex would have falsely matched Harry in Slytherin!
    const harryLegacyTrace = analysis.legacyFalsePositives.find(
      (fp) => fp.entityId === 'hp_char_harry_potter' && fp.suggestedValue === 'Slytherin'
    );
    assert(
      Boolean(harryLegacyTrace) &&
        harryLegacyTrace!.sourceRecordId === 'mem_fact_loc_2' &&
        harryLegacyTrace!.sourceExcerpt.includes('Slytherin common room'),
      'Test 2 failed: forensic trace should identify exact legacy false-positive excerpt and memory record ID'
    );
  }

  // 3. Character interacts with another house / resembles another house / hypothetical / dialogue
  {
    const storyBibleText = [
      'Blaise Zabini sat with a friend in Hufflepuff during lunch.',
      'Hermione Granger argued with students of Slytherin outside the library.',
      'Harry Potter has a cunning streak that resembles a Slytherin, and the Sorting Hat almost sorted Harry into Slytherin.',
      '"What if Hermione were in Slytherin?" Draco teased across the corridor.',
      'Harry is friends with a student in Slytherin who sits at the Slytherin table.',
    ].join('\n');

    const analysis = analyzeBookAuDeviations({
      collection: HP_COL,
      bookConfig: EMPTY_BOOK_CONFIG,
      storyBibleText,
    });

    assert(
      analysis.effectiveDeviations.length === 0,
      `Test 3 failed: interactions/hypotheticals/dialogue must produce 0 active overrides, got ${JSON.stringify(
        analysis.effectiveDeviations
      )}`
    );
    assert(
      analysis.pendingSuggestions.length === 0,
      `Test 3 failed: interactions/hypotheticals/dialogue must produce 0 pending suggestions, got ${JSON.stringify(
        analysis.pendingSuggestions
      )}`
    );
    // Confirm the legacy regex WOULD have falsely triggered on Blaise/Hermione/Harry, proving our fix stops the exact bug
    assert(
      analysis.legacyFalsePositives.some(
        (fp) => fp.entityId === 'hp_char_blaise_zabini' && fp.suggestedValue === 'Hufflepuff'
      ) &&
        analysis.legacyFalsePositives.some(
          (fp) => fp.entityId === 'hp_char_hermione_granger' && fp.suggestedValue === 'Slytherin'
        ) &&
        analysis.legacyFalsePositives.some(
          (fp) => fp.entityId === 'hp_char_harry_potter' && fp.suggestedValue === 'Slytherin'
        ),
      'Test 3 failed: forensic audit should confirm the legacy regex would have falsely matched Harry, Hermione, and Blaise'
    );
  }

  // 4. Explicit AU instruction exists in Story Bible + Gemini & DeepSeek Provider Parity
  {
    const explicitStoryBible = [
      'In this alternate universe, Harry belongs to Slytherin.',
      'Hermione is a Slytherin in this version of the story.',
      "Change Blaise Zabini's house to Hufflepuff.",
    ].join('\n');

    const analysis = analyzeBookAuDeviations({
      collection: HP_COL,
      bookConfig: EMPTY_BOOK_CONFIG,
      storyBibleText: explicitStoryBible,
    });

    assert(
      analysis.effectiveDeviations.length === 3,
      `Test 4 failed: expected 3 explicit AU overrides, got ${analysis.effectiveDeviations.length}`
    );

    const harryDev = analysis.effectiveDeviations.find((d) => d.entityId === 'hp_char_harry_potter');
    const hermioneDev = analysis.effectiveDeviations.find(
      (d) => d.entityId === 'hp_char_hermione_granger'
    );
    const blaiseDev = analysis.effectiveDeviations.find(
      (d) => d.entityId === 'hp_char_blaise_zabini'
    );

    assert(
      harryDev?.bookOverrideValue === 'Slytherin' &&
        harryDev.provenance === 'explicit_source_doc' &&
        harryDev.sourceType === 'story_bible' &&
        harryDev.sourceLabel === 'Story Bible' &&
        harryDev.sourceClassification === 'explicit_instruction' &&
        harryDev.sourceExcerpt === 'In this alternate universe, Harry belongs to Slytherin.',
      'Test 4 failed: Harry explicit AU override missing expected value or exact provenance/excerpt'
    );
    assert(
      hermioneDev?.bookOverrideValue === 'Slytherin' &&
        hermioneDev.provenance === 'explicit_source_doc' &&
        hermioneDev.sourceExcerpt === 'Hermione is a Slytherin in this version of the story.',
      'Test 4 failed: Hermione explicit AU override missing expected value or exact excerpt'
    );
    assert(
      blaiseDev?.bookOverrideValue === 'Hufflepuff' &&
        blaiseDev.provenance === 'explicit_source_doc' &&
        blaiseDev.sourceExcerpt === "Change Blaise Zabini's house to Hufflepuff.",
      'Test 4 failed: Blaise explicit AU override missing expected value or exact excerpt'
    );

    // Verify Gemini AND DeepSeek both receive identical authorized canon/AU prompt instructions
    const canonRetrievalExplicit = retrieveRelevantCanonForPrompt({
      collection: HP_COL,
      bookConfig: EMPTY_BOOK_CONFIG,
      storyBibleText: explicitStoryBible,
      playerAction: 'Meet Harry Potter, Hermione Granger, and Blaise Zabini in the Great Hall',
      maxEntries: 10,
    });
    const canonPromptExplicit = canonRetrievalExplicit.promptSection;

    let capturedDeepSeekPrompt = '';
    const deepSeekFetch: typeof fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body || '{}'));
      capturedDeepSeekPrompt = (body.messages || []).map((m: any) => m.content).join('\n');
      return new Response(
        JSON.stringify({
          id: 'ds_au',
          choices: [
            {
              message: {
                content: JSON.stringify({
                  backgroundId: 'great_hall',
                  lighting: 'day',
                  speaker: 'Harry Potter',
                  dialogue: 'We should head down to the Slytherin table.',
                  narration: 'Harry glanced across the hall.',
                  characters: [{ characterId: 'harry_potter', expression: 'neutral', position: 'left' }],
                  choices: [{ id: 'c1', text: 'Follow Harry' }],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    let capturedGeminiCanonPrompt = '';
    const geminiFetch: typeof fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body || '{}'));
      capturedGeminiCanonPrompt = String(body.canonKnowledgePrompt || '');
      return new Response(
        JSON.stringify({
          backgroundId: 'great_hall',
          lighting: 'day',
          speaker: 'Harry Potter',
          dialogue: 'We should head down to the Slytherin table.',
          narration: 'Harry glanced across the hall.',
          characters: [{ characterId: 'harry_potter', expression: 'neutral', position: 'left' }],
          choices: [{ id: 'c1', text: 'Follow Harry' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const dsCfg: AiProviderConfig = {
      provider: 'deepseek',
      model: 'deepseek-chat',
      deepseekModel: 'deepseek-chat',
      deepseekApiKey: 'test-key',
    };
    const gmCfg: AiProviderConfig = {
      provider: 'gemini',
      model: 'gemini-2.5-flash',
    };

    await AiOrchestrator.advanceStory({
      aiConfig: dsCfg,
      playerAction: 'Meet Harry Potter, Hermione Granger, and Blaise Zabini',
      history: [],
      backgrounds: sampleBackgrounds,
      characters: sampleCharacters,
      canonRetrieval: canonRetrievalExplicit,
      fetchImpl: deepSeekFetch,
      streamOverride: false,
    });

    await AiOrchestrator.advanceStory({
      aiConfig: gmCfg,
      playerAction: 'Meet Harry Potter, Hermione Granger, and Blaise Zabini',
      history: [],
      backgrounds: sampleBackgrounds,
      characters: sampleCharacters,
      canonRetrieval: canonRetrievalExplicit,
      fetchImpl: geminiFetch,
      streamOverride: false,
    });

    assert(
      capturedDeepSeekPrompt.includes('BOOK AU OVERRIDE') &&
        capturedDeepSeekPrompt.includes('Harry Potter') &&
        capturedDeepSeekPrompt.includes('Blaise Zabini') &&
        capturedDeepSeekPrompt.includes('Hufflepuff'),
      'Test 4 failed: DeepSeek prompt must receive authorized explicit AU overrides'
    );
    assert(
      capturedGeminiCanonPrompt === canonPromptExplicit &&
        capturedGeminiCanonPrompt.includes('BOOK AU OVERRIDE') &&
        capturedGeminiCanonPrompt.includes('Blaise Zabini'),
      'Test 4 failed: Gemini prompt must receive identical authorized explicit AU overrides'
    );
  }

  // 5. Ambiguous statement in Story Memory (must NEVER auto-apply; only unconfirmed suggestion until confirmed)
  {
    const storyMemory: StoryMemoryState = {
      version: 1,
      updatedAt: 100,
      facts: [
        {
          id: 'fact_mem_hermione_1',
          summary: 'Hermione Granger is in Slytherin.',
          category: 'settled_fact',
          subjects: ['Hermione Granger'],
          knownBy: ['Player'],
          sourceTurnIds: ['turn_1'],
          sourceMessageIds: ['msg_1'],
          confidence: 'confirmed',
          createdAt: 100,
          updatedAt: 100,
        },
      ],
      events: [
        {
          id: 'ev_mem_blaise_2',
          category: 'event',
          summary: 'Blaise Zabini was sorted into Hufflepuff.',
          participants: ['Blaise Zabini'],
          witnessedBy: ['Player'],
          resolved: true,
          sourceTurnIds: ['turn_2'],
          sourceMessageIds: ['msg_2'],
          createdAt: 101,
          updatedAt: 101,
        },
      ],
      agreements: [],
      characterKnowledge: {},
      relationships: [],
    };

    const analysis = analyzeBookAuDeviations({
      collection: HP_COL,
      bookConfig: EMPTY_BOOK_CONFIG,
      storyMemory,
    });

    assert(
      analysis.effectiveDeviations.length === 0,
      `Test 5 failed: Story Memory statements must NEVER auto-apply as active overrides (got ${analysis.effectiveDeviations.length})`
    );
    assert(
      analysis.pendingSuggestions.length === 2,
      `Test 5 failed: expected 2 pending unconfirmed suggestions from Story Memory, got ${analysis.pendingSuggestions.length}`
    );

    const hermioneSug = analysis.pendingSuggestions.find(
      (s) => s.entityId === 'hp_char_hermione_granger'
    );
    const blaiseSug = analysis.pendingSuggestions.find(
      (s) => s.entityId === 'hp_char_blaise_zabini'
    );
    assert(
      hermioneSug?.suggestedValue === 'Slytherin' &&
        hermioneSug.sourceType === 'story_memory_fact' &&
        hermioneSug.sourceRecordId === 'fact_mem_hermione_1' &&
        hermioneSug.sourceClassification === 'auto_generated_memory' &&
        hermioneSug.sourceExcerpt === 'Hermione Granger is in Slytherin.',
      'Test 5 failed: Hermione Story Memory suggestion missing exact provenance/excerpt'
    );
    assert(
      blaiseSug?.suggestedValue === 'Hufflepuff' &&
        blaiseSug.sourceType === 'story_memory_event' &&
        blaiseSug.sourceRecordId === 'ev_mem_blaise_2',
      'Test 5 failed: Blaise Story Memory suggestion missing exact provenance'
    );

    // Ensure unconfirmed suggestions do NOT leak into prompt or canon validation
    const promptBeforeConfirm = retrieveRelevantCanonForPrompt({
      collection: HP_COL,
      bookConfig: EMPTY_BOOK_CONFIG,
      storyMemory,
      playerAction: 'Talk to Hermione Granger and Blaise Zabini',
    }).promptSection;
    assert(
      !promptBeforeConfirm.includes('BOOK AU OVERRIDE'),
      'Test 5 failed: unconfirmed Story Memory suggestions must NOT leak into AI prompts'
    );

    const turnCheckBeforeConfirm = validateTurnAgainstCanon({
      turn: {
        backgroundId: 'great_hall',
        lighting: 'day',
        speaker: 'Hermione Granger',
        dialogue: 'Let us review.',
        narration: 'Hermione Granger, a Slytherin prefect, opened her notebook.',
        characters: [],
        choices: [],
      } as StoryTurn,
      collection: HP_COL,
      bookConfig: EMPTY_BOOK_CONFIG,
      storyMemory,
    });
    assert(
      turnCheckBeforeConfirm.report.contradictions.length === 1 &&
        turnCheckBeforeConfirm.report.autoCorrectedCount === 1,
      'Test 5 failed: unconfirmed Story Memory statement must NOT suppress strict canon validation'
    );

    // Confirm Hermione -> becomes active player_manual override; Reject Blaise -> suppressed permanently
    const afterConfirm = confirmAuSuggestionOnConfig(EMPTY_BOOK_CONFIG, hermioneSug!, 5000);
    const afterReject = rejectAuSuggestionOnConfig(afterConfirm, {
      entityName: blaiseSug!.entityName,
      attributeKey: blaiseSug!.attributeKey,
      suggestedValue: blaiseSug!.suggestedValue,
    }, 5001);

    const postAnalysis = analyzeBookAuDeviations({
      collection: HP_COL,
      bookConfig: afterReject,
      storyMemory,
    });
    assert(
      postAnalysis.effectiveDeviations.length === 1 &&
        postAnalysis.effectiveDeviations[0].entityName === 'Hermione Granger' &&
        postAnalysis.effectiveDeviations[0].bookOverrideValue === 'Slytherin' &&
        postAnalysis.effectiveDeviations[0].provenance === 'player_manual',
      'Test 5 failed: confirmed suggestion should become active player_manual override'
    );
    assert(
      postAnalysis.pendingSuggestions.length === 0,
      'Test 5 failed: rejected Blaise suggestion must not reappear in pendingSuggestions'
    );
  }

  // 6. Manually configured override preserved + Legacy unverified persisted entry audited without silent deletion
  {
    const mixedConfig: BookCanonConfig = {
      enabled: true,
      collectionId: HP_COL.id,
      adherenceMode: 'strict_canon',
      deviations: [
        {
          id: 'dev_manual_ron',
          entityId: 'hp_char_ron_weasley',
          entityName: 'Ron Weasley',
          attributeKey: 'house',
          canonicalValue: 'Gryffindor',
          bookOverrideValue: 'Hufflepuff',
          reason: 'Manual AU premise',
          provenance: 'player_manual',
          sourceType: 'manual_ui',
          sourceLabel: 'Explicitly configured by player',
          sourceClassification: 'manual_override',
          storageKind: 'explicitly_stored',
          createdAt: 1000,
        },
        {
          id: 'implicit_au_hp_char_harry_potter_house',
          entityId: 'hp_char_harry_potter',
          entityName: 'Harry Potter',
          attributeKey: 'house',
          canonicalValue: 'Gryffindor',
          bookOverrideValue: 'Slytherin',
          reason: 'Detected explicit AU override in Story/Game Bible or Story Memory',
          createdAt: 0,
        },
      ],
    };

    const analysis = analyzeBookAuDeviations({
      collection: HP_COL,
      bookConfig: mixedConfig,
    });

    assert(
      analysis.effectiveDeviations.length === 2,
      'Test 6 failed: existing persisted overrides must never be silently deleted without user review'
    );
    const ronAudit = analysis.persistedAudit.find((a) => a.deviation.id === 'dev_manual_ron');
    const harryAudit = analysis.persistedAudit.find(
      (a) => a.deviation.id === 'implicit_au_hp_char_harry_potter_house'
    );
    assert(
      ronAudit?.auditStatus === 'verified_player',
      'Test 6 failed: manual override should audit as verified_player'
    );
    assert(
      harryAudit?.auditStatus === 'suspicious_unsupported' &&
        harryAudit.deviation.provenance === 'legacy_unverified',
      'Test 6 failed: legacy unverified persisted entry must be flagged as suspicious_unsupported / legacy_unverified'
    );
  }

  // 7. Switching books does NOT leak overrides across books
  {
    const collections = [HP_COL];
    const bookA: BookRecord = {
      id: 'book_au_a',
      title: 'Slytherin Harry AU',
      universe: 'Harry Potter',
      genre: 'Fantasy',
      status: 'in_progress',
      lastPlayedAt: 1,
      activeStoryId: 'story_a',
      description: 'AU story',
      characterIds: [],
      createdAt: 1,
      updatedAt: 1,
      canonSettings: {
        enabled: true,
        collectionId: HP_COL.id,
        adherenceMode: 'strict_canon',
        deviations: [
          {
            id: 'dev_harry_slyth',
            entityId: 'hp_char_harry_potter',
            entityName: 'Harry Potter',
            attributeKey: 'house',
            canonicalValue: 'Gryffindor',
            bookOverrideValue: 'Slytherin',
            provenance: 'player_manual',
            sourceType: 'manual_ui',
            sourceLabel: 'Explicitly configured by player',
            sourceClassification: 'manual_override',
            storageKind: 'explicitly_stored',
            createdAt: 1,
          },
        ],
      },
    };
    const bookB: BookRecord = {
      id: 'book_canon_b',
      title: 'Standard Canon Hogwarts',
      universe: 'Harry Potter',
      genre: 'Fantasy',
      status: 'in_progress',
      lastPlayedAt: 2,
      activeStoryId: 'story_b',
      description: 'Standard canon story',
      characterIds: [],
      createdAt: 2,
      updatedAt: 2,
    };

    const resolvedA = resolveBookCanonConfig({ book: bookA, collections });
    const resolvedB = resolveBookCanonConfig({ book: bookB, collections });

    const devsA = collectEffectiveBookDeviations({
      collection: resolvedA.collection,
      bookConfig: resolvedA.config,
    });
    const devsB = collectEffectiveBookDeviations({
      collection: resolvedB.collection,
      bookConfig: resolvedB.config,
    });
    const promptB = retrieveRelevantCanonForPrompt({
      collection: resolvedB.collection,
      bookConfig: resolvedB.config,
      playerAction: 'Talk to Harry Potter',
    }).promptSection;

    assert(devsA.length === 1 && devsA[0].bookOverrideValue === 'Slytherin', 'Test 7 failed: Book A should keep its override');
    assert(devsB.length === 0, 'Test 7 failed: Book B must have 0 leaked overrides from Book A');
    assert(
      !promptB.includes('BOOK AU OVERRIDE') && promptB.includes('house: Gryffindor'),
      'Test 7 failed: Book B prompt must use canonical Gryffindor for Harry Potter'
    );
  }

  // 8. Reloading a book + Export/Import Book Package (no inferred override reappearance, honest imported provenance)
  {
    const repo = new InMemoryAssetRepo();
    const { book, story } = await BookManagerService.createOptionABook(
      {
        title: 'Reload & Import Integrity Test',
        universe: 'Harry Potter',
        genre: 'Fantasy',
        description: 'Testing reload persistence and export/import provenance.',
        storyBibleText: [
          'Harry saw Draco inside the Slytherin common room.',
          'Hermione Granger walked past the Slytherin students.',
          'Blaise Zabini spoke with a friend in Hufflepuff.',
        ].join('\n'),
      },
      repo
    );

    // Attach Story Memory containing an ambiguous mention, reject it, and add 1 manual override for Luna
    story.storyMemory = {
      version: 1,
      updatedAt: 200,
      facts: [
        {
          id: 'fact_reload_1',
          summary: 'Hermione Granger is in Slytherin.',
          category: 'settled_fact',
          subjects: ['Hermione Granger'],
          knownBy: ['Player'],
          sourceTurnIds: ['t1'],
          sourceMessageIds: ['m1'],
          confidence: 'confirmed',
          createdAt: 200,
          updatedAt: 200,
        },
      ],
      events: [],
      agreements: [],
      characterKnowledge: {},
      relationships: [],
    };
    const rejectedConfig = rejectAuSuggestionOnConfig(
      {
        enabled: true,
        collectionId: HP_COL.id,
        adherenceMode: 'strict_canon',
        deviations: [
          {
            id: 'dev_luna_gryff',
            entityId: 'hp_char_luna_lovegood',
            entityName: 'Luna Lovegood',
            attributeKey: 'house',
            canonicalValue: 'Ravenclaw',
            bookOverrideValue: 'Gryffindor',
            provenance: 'player_manual',
            sourceType: 'manual_ui',
            sourceLabel: 'Explicitly configured by player',
            sourceClassification: 'manual_override',
            storageKind: 'explicitly_stored',
            createdAt: 200,
          },
        ],
      },
      {
        entityName: 'Hermione Granger',
        attributeKey: 'house',
        suggestedValue: 'Slytherin',
      },
      201
    );
    book.canonSettings = rejectedConfig;
    await repo.saveImportedStory(story);
    await repo.saveBook(book);

    // Simulate reload from persistence
    const reloadedBook = await repo.getBook(book.id);
    const reloadedStory = await repo.getImportedStory(book.activeStoryId);
    assert(Boolean(reloadedBook) && Boolean(reloadedStory), 'Test 8 failed: book/story must reload');

    const reloadedResolved = resolveBookCanonConfig({
      book: reloadedBook,
      story: reloadedStory,
      collections: [HP_COL],
    });
    const reloadedAnalysis = analyzeBookAuDeviations({
      collection: reloadedResolved.collection,
      bookConfig: reloadedResolved.config,
      storyBibleText: reloadedStory!.editedStoryBibleText,
      storyMemory: reloadedStory!.storyMemory,
    });

    assert(
      reloadedAnalysis.effectiveDeviations.length === 1 &&
        reloadedAnalysis.effectiveDeviations[0].entityName === 'Luna Lovegood',
      'Test 8 failed: after reload ONLY the intentional manual override (Luna) may be active; Harry/Hermione/Blaise must NOT reappear'
    );
    assert(
      reloadedAnalysis.pendingSuggestions.length === 0,
      'Test 8 failed: rejected Hermione suggestion must stay suppressed after reload'
    );

    // Export and import as a copy -> imported overrides carry `imported_book` provenance
    const pkg = await BookManagerService.exportBookPackage(book.id, repo);
    const imported = await BookManagerService.importBookPackage(pkg, true, repo);
    const importedDevs = imported.book.canonSettings?.deviations || [];
    assert(
      importedDevs.length === 1 &&
        importedDevs[0].entityName === 'Luna Lovegood' &&
        importedDevs[0].provenance === 'imported_book' &&
        importedDevs[0].sourceType === 'imported_book_package' &&
        String(importedDevs[0].sourceLabel).includes('Reload & Import Integrity Test'),
      `Test 8 failed: imported book override must carry honest imported_book provenance, got ${JSON.stringify(
        importedDevs[0]
      )}`
    );
    assert(
      (imported.book.canonSettings?.rejectedAuSuggestions?.length || 0) === 1,
      'Test 8 failed: rejectedAuSuggestions must survive book export/import'
    );
  }

  console.log('✅ All 8 Canon AU Override Data-Integrity Tests + Gemini/DeepSeek Parity Passed!');
}

runTests().catch((err) => {
  console.error('❌ Canon AU Override Integrity test runner crashed:', err);
  process.exit(1);
});
