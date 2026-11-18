import { AiOrchestrator } from '../src/services/aiOrchestrator';
import { DeepSeekParser } from '../src/services/deepseekParser';
import { SourceManagerService } from '../src/services/sourceManager';
import {
  StoryGenerationPhase,
  executeStoryProgression,
  restoreTurnStateFromStory,
} from '../src/services/storyProgressionController';
import {
  AiProviderConfig,
  BackgroundAsset,
  BookRecord,
  CharacterAsset,
  ImportedSourceRecord,
  ImportedStoryRecord,
  StoryTurn,
} from '../src/types/vn';

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`❌ Assertion Failed: ${message}`);
    process.exit(1);
  }
}

class InMemoryLifecycleRepository {
  public stories: Map<string, ImportedStoryRecord> = new Map();
  public books: Map<string, BookRecord> = new Map();
  public sources: Map<string, ImportedSourceRecord> = new Map();
  public storySaveCalls = 0;
  public bookSaveCalls = 0;
  public failNextStorySave = false;
  public failNextBookSave = false;

  async getBackgrounds() { return []; }
  async getBackground() { return null; }
  async saveBackground() {}
  async deleteBackground() {}
  async getCharacters() { return []; }
  async getCharacter() { return null; }
  async saveCharacter() {}
  async saveCharacterExpression() {}
  async deleteCharacterExpression() {}
  async deleteCharacter() {}
  async getBlob() { return null; }
  async getBlobUrl() { return null; }
  async saveBlob() {}
  async deleteBlob() {}
  async getScenes() { return []; }
  async getScene() { return null; }
  async saveScene() {}
  async deleteScene() {}
  async getImportedStories() { return Array.from(this.stories.values()); }
  async getImportedStory(id: string) { return this.stories.get(id) || null; }
  async deleteImportedStory(id: string) { this.stories.delete(id); }
  async getActiveStoryId() { return null; }
  async setActiveStoryId() {}
  async repairPollutedStories() { return { repairedCount: 0 }; }
  async getImportedSources(bookId?: string) {
    const all = Array.from(this.sources.values());
    return bookId ? all.filter((s) => s.bookId === bookId) : all;
  }
  async getImportedSource(id: string) { return this.sources.get(id) || null; }
  async saveImportedSource(source: ImportedSourceRecord) { this.sources.set(source.id, source); }
  async deleteImportedSource(id: string) { this.sources.delete(id); }
  async migrateToUnifiedBookSources() { return { migratedCount: 0, backupKey: '' }; }
  async getBooks() { return Array.from(this.books.values()); }
  async getBook(id: string) { return this.books.get(id) || null; }
  async deleteBook(id: string) { this.books.delete(id); }
  async getActiveBookId() { return null; }
  async setActiveBookId() {}
  async backupPreMigration() { return { timestamp: 0, storyCount: 0, backupKey: '' }; }
  async getPreMigrationBackup() { return null; }
  async migrateExistingStoryToBook1() { return null; }
  async getAiSettings() { return null; }
  async saveAiSettings() {}
  async getSetting() { return null; }
  async saveSetting() {}
  async exportPackage() { return { version: 1, exportedAt: '', backgrounds: [], characters: [], scenes: [] }; }
  async importPackage() { return { importedBgs: 0, importedChars: 0, importedScenes: 0 }; }
  async getStorageEstimate() { return { usedBytes: 0, quotaBytes: 100, percent: 0 }; }
  async clearAll() {}

  async saveImportedStory(story: ImportedStoryRecord): Promise<void> {
    this.storySaveCalls++;
    if (this.failNextStorySave) {
      this.failNextStorySave = false;
      throw new Error('Simulated IndexedDB transaction abort during story save.');
    }
    this.stories.set(story.id, JSON.parse(JSON.stringify(story)));
  }

  async saveBook(book: BookRecord): Promise<void> {
    this.bookSaveCalls++;
    if (this.failNextBookSave) {
      this.failNextBookSave = false;
      throw new Error('Simulated IndexedDB transaction abort during book save.');
    }
    this.books.set(book.id, JSON.parse(JSON.stringify(book)));
  }
}

const testBackgrounds: BackgroundAsset[] = [
  {
    id: 'hospital_wing',
    name: 'Hospital Wing',
    blobId: 'blob_hw',
    tags: ['hogwarts'],
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/png',
    fileSize: 100,
    updatedAt: 1,
  },
];

const testCharacters: CharacterAsset[] = [
  {
    id: 'draco',
    name: 'Draco Malfoy',
    aliases: ['Draco', 'Malfoy'],
    expressions: {
      neutral: { expression: 'neutral', blobId: 'b1', label: 'Neutral', mimeType: 'image/png', updatedAt: 1 },
      uncertain: { expression: 'uncertain', blobId: 'b2', label: 'Uncertain', mimeType: 'image/png', updatedAt: 1 },
    },
    defaultExpression: 'neutral',
    defaultScale: 1,
    defaultPosition: 'right',
    updatedAt: 1,
  },
];

const aiConfig: AiProviderConfig = {
  provider: 'deepseek',
  deepseekModel: 'deepseek-chat',
  narrativeMode: 'novel_roleplay',
};

function createBaseFixtures(): {
  story: ImportedStoryRecord;
  book: BookRecord;
  initialTurn: StoryTurn;
} {
  const story: ImportedStoryRecord = {
    id: 'story_test_1',
    title: 'Hospital Wing Vigil',
    createdAt: 1000,
    updatedAt: 1000,
    transcriptFileName: 'transcript.json',
    originalTranscriptJson: '[]',
    parsedMessages: [
      {
        id: 'msg_init_1',
        role: 'assistant',
        speaker: 'Draco Malfoy',
        content: 'You actually stayed past curfew.',
        narrative: 'Pale moonlight filters through the gothic infirmary windows.',
        classification: 'dialogue',
        timestamp: 1000,
      },
    ],
    hasStoryBible: true,
    originalStoryBibleText: 'Draco is hiding an injury in the Hospital Wing.',
    editedStoryBibleText: 'Draco is hiding an injury in the Hospital Wing.',
    editableSummary: 'A quiet vigil in the Hospital Wing.',
    extractedContinuityRules: ['Madam Pomfrey patrols until midnight.'],
    extractedCharacterProfiles: [],
    detectedCharacters: ['Draco Malfoy'],
    potentialConflicts: [],
    continuationPoint: {
      lastSpeaker: 'Draco Malfoy',
      lastDialogue: 'You actually stayed past curfew.',
      narration: 'Pale moonlight filters through the gothic infirmary windows.',
      backgroundId: 'hospital_wing',
      characters: [{ characterId: 'draco', expression: 'uncertain', position: 'right', isSpeaking: true }],
      choices: [],
    },
  };

  const book: BookRecord = {
    id: 'book_test_1',
    title: 'The Grey Line',
    description: 'Test book',
    genre: 'Drama',
    universe: 'Harry Potter',
    status: 'in_progress',
    createdAt: 1000,
    updatedAt: 1000,
    lastPlayedAt: 1000,
    activeStoryId: story.id,
    characterIds: ['draco'],
    backgroundIds: ['hospital_wing'],
  };

  const restored = restoreTurnStateFromStory(story, testBackgrounds);
  return { story, book, initialTurn: restored.turn };
}

async function runTests() {
  console.log('--- Running StoryPlay Progression Lifecycle Acceptance Tests (TEST 1 - TEST 8) ---\n');

  // TEST 1: Narrative-only AI response
  {
    console.log('TEST 1: Narrative-only AI response...');
    const repo = new InMemoryLifecycleRepository();
    const { story, book, initialTurn } = createBaseFixtures();
    await repo.saveImportedStory(story);
    await repo.saveBook(book);
    repo.storySaveCalls = 0;
    repo.bookSaveCalls = 0;

    const phases: StoryGenerationPhase[] = [];
    const reqId = 'req_test_1';

    const result = await executeStoryProgression({
      requestId: reqId,
      isRequestActive: () => true,
      actionText: 'I pull up a wooden chair beside the bed in silence.',
      currentTurn: initialTurn,
      history: restoreTurnStateFromStory(story, testBackgrounds).history,
      backgrounds: testBackgrounds,
      characters: testCharacters,
      activeStory: story,
      activeBook: book,
      stagedCharacters: initialTurn.characters,
      effectiveBackgroundId: 'hospital_wing',
      aiConfig,
      repository: repo,
      onPhaseChange: (p) => phases.push(p),
      generateTurn: async () =>
        AiOrchestrator.resolveAndSanitizeTurn(
          {
            backgroundId: 'hospital_wing',
            characters: [{ characterId: 'draco', expression: 'uncertain', position: 'right', isSpeaking: false }],
            narrative: 'Draco turns his face toward the frosted window. Neither of you breaks the fragile silence as snow begins to fall.',
            dialogue: [],
            choices: [],
          },
          testBackgrounds,
          testCharacters
        ),
    });

    assert(result.status === 'committed', 'TEST 1 must commit');
    if (result.status !== 'committed') return;
    assert(
      result.nextTurn.narration === 'Draco turns his face toward the frosted window. Neither of you breaks the fragile silence as snow begins to fall.',
      'Top narrative displays clean narrative-only prose'
    );
    assert(result.nextTurn.dialogue === '', 'Bottom spoken dialogue stays empty for narrative-only response');
    assert(result.nextTurn.speaker === '', 'Speaker stays empty for narrative-only response');
    assert(Array.isArray(result.nextTurn.choices) && result.nextTurn.choices.length === 0, 'No choices invented');
    assert(repo.storySaveCalls === 1 && repo.bookSaveCalls === 1, 'Exactly one story write and one book write');
    assert(phases.join(',') === 'generating,parsing,saving,ready', `Expected generating,parsing,saving,ready; got ${phases.join(',')}`);
    assert(
      result.updatedStory?.parsedMessages.at(-1)?.classification === 'narration',
      'Saved assistant message marked as narration'
    );
    console.log('✅ TEST 1 PASSED\n');
  }

  // TEST 2: Dialogue-only AI response
  {
    console.log('TEST 2: Dialogue-only AI response...');
    const repo = new InMemoryLifecycleRepository();
    const { story, book, initialTurn } = createBaseFixtures();
    const phases: StoryGenerationPhase[] = [];

    const result = await executeStoryProgression({
      requestId: 'req_test_2',
      isRequestActive: () => true,
      actionText: 'Are you in pain?',
      currentTurn: initialTurn,
      history: restoreTurnStateFromStory(story, testBackgrounds).history,
      backgrounds: testBackgrounds,
      characters: testCharacters,
      activeStory: story,
      activeBook: book,
      stagedCharacters: initialTurn.characters,
      effectiveBackgroundId: 'hospital_wing',
      aiConfig,
      repository: repo,
      onPhaseChange: (p) => phases.push(p),
      generateTurn: async () =>
        AiOrchestrator.resolveAndSanitizeTurn(
          {
            backgroundId: 'hospital_wing',
            characters: [{ characterId: 'draco', expression: 'angry', position: 'right', isSpeaking: true }],
            narrative: '',
            dialogue: [{ speaker: 'Draco Malfoy', text: "Don't ask stupid questions." }],
            choices: [],
          },
          testBackgrounds,
          testCharacters
        ),
    });

    assert(result.status === 'committed', 'TEST 2 must commit');
    if (result.status !== 'committed') return;
    assert(!result.nextTurn.narration, 'Narrative area stays empty on dialogue-only response');
    assert(result.nextTurn.speaker === 'Draco Malfoy', 'Speaker set to Draco Malfoy');
    assert(result.nextTurn.dialogue === "Don't ask stupid questions.", 'Dialogue text matches cleanly');
    assert(phases[phases.length - 1] === 'ready', 'Lifecycle finishes at ready');
    console.log('✅ TEST 2 PASSED\n');
  }

  // TEST 3: Narrative + dialogue AI response
  {
    console.log('TEST 3: Narrative + dialogue AI response...');
    const repo = new InMemoryLifecycleRepository();
    const { story, book, initialTurn } = createBaseFixtures();

    const result = await executeStoryProgression({
      requestId: 'req_test_3',
      isRequestActive: () => true,
      actionText: 'I step closer to check the bandage.',
      currentTurn: initialTurn,
      history: restoreTurnStateFromStory(story, testBackgrounds).history,
      backgrounds: testBackgrounds,
      characters: testCharacters,
      activeStory: story,
      activeBook: book,
      stagedCharacters: initialTurn.characters,
      effectiveBackgroundId: 'hospital_wing',
      aiConfig,
      repository: repo,
      generateTurn: async () =>
        AiOrchestrator.resolveAndSanitizeTurn(
          {
            backgroundId: 'hospital_wing',
            characters: [{ characterId: 'draco', expression: 'uncertain', position: 'right', isSpeaking: true }],
            narrative: 'He flinches back against the starched pillow, guarding his left sleeve.',
            dialogue: [{ speaker: 'Draco Malfoy', text: 'Stay back. Madam Pomfrey already wrapped it.' }],
            choices: [],
          },
          testBackgrounds,
          testCharacters
        ),
    });

    assert(result.status === 'committed', 'TEST 3 must commit');
    if (result.status !== 'committed') return;
    assert(
      result.nextTurn.narration === 'He flinches back against the starched pillow, guarding his left sleeve.',
      'Top narrative preserved'
    );
    assert(
      result.nextTurn.dialogue === 'Stay back. Madam Pomfrey already wrapped it.',
      'Bottom spoken dialogue preserved'
    );
    assert(result.nextTurn.speaker === 'Draco Malfoy', 'Speaker preserved');
    console.log('✅ TEST 3 PASSED\n');
  }

  // TEST 4: Response with no choices (choices: [])
  {
    console.log('TEST 4: Response with choices: []...');
    const repo = new InMemoryLifecycleRepository();
    const { story, book, initialTurn } = createBaseFixtures();

    const result = await executeStoryProgression({
      requestId: 'req_test_4',
      isRequestActive: () => true,
      actionText: 'I pour a cup of lukewarm water for him.',
      currentTurn: initialTurn,
      history: restoreTurnStateFromStory(story, testBackgrounds).history,
      backgrounds: testBackgrounds,
      characters: testCharacters,
      activeStory: story,
      activeBook: book,
      stagedCharacters: initialTurn.characters,
      effectiveBackgroundId: 'hospital_wing',
      aiConfig,
      repository: repo,
      generateTurn: async () =>
        AiOrchestrator.resolveAndSanitizeTurn(
          {
            backgroundId: 'hospital_wing',
            characters: [{ characterId: 'draco', expression: 'neutral', position: 'right', isSpeaking: false }],
            narrative: 'The glass clinks softly on the bedside table.',
            dialogue: [],
            choices: [],
          },
          testBackgrounds,
          testCharacters
        ),
    });

    assert(result.status === 'committed' && result.updatedStory !== null, 'TEST 4 must commit cleanly without choices');
    if (result.status !== 'committed' || !result.updatedStory) return;
    const reloaded = restoreTurnStateFromStory(result.updatedStory, testBackgrounds);
    assert(Array.isArray(reloaded.turn.choices) && reloaded.turn.choices.length === 0, 'No synthetic choices injected on empty choices');
    console.log('✅ TEST 4 PASSED\n');
  }

  // TEST 5: Invalid / malformed JSON & empty response
  {
    console.log('TEST 5: Invalid / malformed JSON & empty AI response...');
    let malformedCaught = false;
    try {
      DeepSeekParser.sanitizeLiveResponse({
        choices: [{ message: { content: '{"narrative": "Truncated mid sentence...' } }],
      });
    } catch (e: any) {
      malformedCaught = e.message.includes('Malformed');
    }
    assert(malformedCaught, 'Truncated JSON must throw explicit malformed JSON error instead of passing through');

    let emptyCaught = false;
    try {
      AiOrchestrator.resolveAndSanitizeTurn(
        { backgroundId: 'hospital_wing', characters: [], narrative: '', dialogue: [], choices: [] },
        testBackgrounds,
        testCharacters
      );
    } catch (e: any) {
      emptyCaught = !e.message.includes('corridor falls quiet');
    }
    assert(emptyCaught, 'Empty AI response must reject explicitly instead of inventing corridor placeholder');

    const repo = new InMemoryLifecycleRepository();
    const { story, book, initialTurn } = createBaseFixtures();
    await repo.saveImportedStory(story);
    await repo.saveBook(book);
    const phases: StoryGenerationPhase[] = [];

    let progressionThrew = false;
    try {
      await executeStoryProgression({
        requestId: 'req_test_5',
        isRequestActive: () => true,
        actionText: 'Test malformed response',
        currentTurn: initialTurn,
        history: restoreTurnStateFromStory(story, testBackgrounds).history,
        backgrounds: testBackgrounds,
        characters: testCharacters,
        activeStory: story,
        activeBook: book,
        stagedCharacters: initialTurn.characters,
        effectiveBackgroundId: 'hospital_wing',
        aiConfig,
        repository: repo,
        onPhaseChange: (p) => phases.push(p),
        generateTurn: async () =>
          AiOrchestrator.resolveAndSanitizeTurn(
            { narrative: '', dialogue: [] },
            testBackgrounds,
            testCharacters
          ),
      });
    } catch {
      progressionThrew = true;
    }

    assert(progressionThrew, 'executeStoryProgression rejects on invalid/empty AI turn');
    assert(phases[phases.length - 1] === 'error', 'Lifecycle transitions to error without hanging');
    const persistedAfterError = await repo.getImportedStory(story.id);
    assert(
      persistedAfterError?.continuationPoint.lastDialogue === 'You actually stayed past curfew.',
      'Last valid story state remains intact after AI error'
    );
    console.log('✅ TEST 5 PASSED\n');
  }

  // TEST 6: Persistence failure (IndexedDB abort/error)
  {
    console.log('TEST 6: Persistence failure preserves last valid state and never hangs...');
    const repo = new InMemoryLifecycleRepository();
    const { story, book, initialTurn } = createBaseFixtures();
    await repo.saveImportedStory(story);
    await repo.saveBook(book);

    repo.failNextStorySave = true;
    const phases: StoryGenerationPhase[] = [];
    let persistThrew = false;

    try {
      await executeStoryProgression({
        requestId: 'req_test_6',
        isRequestActive: () => true,
        actionText: 'Check his pulse',
        currentTurn: initialTurn,
        history: restoreTurnStateFromStory(story, testBackgrounds).history,
        backgrounds: testBackgrounds,
        characters: testCharacters,
        activeStory: story,
        activeBook: book,
        stagedCharacters: initialTurn.characters,
        effectiveBackgroundId: 'hospital_wing',
        aiConfig,
        repository: repo,
        onPhaseChange: (p) => phases.push(p),
        generateTurn: async () =>
          AiOrchestrator.resolveAndSanitizeTurn(
            {
              backgroundId: 'hospital_wing',
              characters: [],
              narrative: 'This turn failed to persist to storage.',
              dialogue: [],
              choices: [],
            },
            testBackgrounds,
            testCharacters
          ),
      });
    } catch {
      persistThrew = true;
    }

    assert(persistThrew, 'Persistence failure rejects cleanly');
    assert(phases[phases.length - 1] === 'error', 'Lifecycle reaches error state when persistence fails');
    const persisted = await repo.getImportedStory(story.id);
    assert(
      persisted?.parsedMessages.length === 1 &&
        persisted.continuationPoint.lastDialogue === 'You actually stayed past curfew.',
      'Previous persisted state preserved untouched when persistence fails'
    );
    console.log('✅ TEST 6 PASSED\n');
  }

  // TEST 7: Refresh / reload restoration + Story Bible recovery (without fabricating)
  {
    console.log('TEST 7: Refresh/reload restoration & Story Bible recovery...');
    const repo = new InMemoryLifecycleRepository();
    const { story, book, initialTurn } = createBaseFixtures();

    const commitRes = await executeStoryProgression({
      requestId: 'req_test_7',
      isRequestActive: () => true,
      actionText: 'I snuff out the candle beside the bed.',
      currentTurn: initialTurn,
      history: restoreTurnStateFromStory(story, testBackgrounds).history,
      backgrounds: testBackgrounds,
      characters: testCharacters,
      activeStory: story,
      activeBook: book,
      stagedCharacters: initialTurn.characters,
      effectiveBackgroundId: 'hospital_wing',
      aiConfig,
      repository: repo,
      generateTurn: async () =>
        AiOrchestrator.resolveAndSanitizeTurn(
          {
            backgroundId: 'hospital_wing',
            characters: [{ characterId: 'draco', expression: 'neutral', position: 'right', isSpeaking: false }],
            narrative: 'The candlewick hisses out, leaving the infirmary bathed in silver moonlight.',
            dialogue: [],
            choices: [],
          },
          testBackgrounds,
          testCharacters
        ),
    });

    assert(commitRes.status === 'committed', 'TEST 7 initial save committed');
    const storedAfterReload = await repo.getImportedStory(story.id);
    assert(storedAfterReload !== null, 'Persisted story retrieved after simulated reload');
    const restored = restoreTurnStateFromStory(storedAfterReload!, testBackgrounds);
    assert(
      restored.turn.narration === 'The candlewick hisses out, leaving the infirmary bathed in silver moonlight.',
      'Narrative-only beat restored after reload'
    );
    assert(restored.turn.dialogue === '' && restored.turn.speaker === '', 'No fake dialogue or speaker on reload');
    assert(Array.isArray(restored.turn.choices) && restored.turn.choices.length === 0, 'Empty choices preserved on reload');

    // Story Bible recovery from unlinked imported_source (real data only)
    const unlinkedStory: ImportedStoryRecord = {
      ...storedAfterReload!,
      id: 'story_unlinked_bible',
      hasStoryBible: false,
      originalStoryBibleText: '',
      editedStoryBibleText: '',
    };
    const unlinkedBook: BookRecord = {
      ...book,
      id: 'book_unlinked_bible',
      activeStoryId: unlinkedStory.id,
      hasStoryBible: false,
    };
    await repo.saveImportedStory(unlinkedStory);
    await repo.saveBook(unlinkedBook);
    await repo.saveImportedSource({
      id: 'src_real_bible',
      bookId: unlinkedBook.id,
      fileName: 'Canon_Bible.txt',
      importedAt: Date.now(),
      sourceType: 'story_bible',
      rawContent: '## CONTINUITY RULES\n- Hogwarts curfew begins at 11 PM.',
      messageCount: 0,
      isIncorporated: true,
      importedMessageIds: [],
    });

    const recovered = await SourceManagerService.recoverLinkedStoryBible(unlinkedBook, unlinkedStory, repo as any);
    assert(recovered.recovered === true, 'Recovers actually persisted Story Bible source');
    assert(recovered.story?.hasStoryBible === true, 'Linked recovered Story Bible flag');

    // Genuine missing Story Bible must NOT fabricate one
    const emptyBibleBook: BookRecord = { ...unlinkedBook, id: 'book_no_bible', activeStoryId: 'story_no_bible' };
    const emptyBibleStory: ImportedStoryRecord = { ...unlinkedStory, id: 'story_no_bible' };
    await repo.saveBook(emptyBibleBook);
    await repo.saveImportedStory(emptyBibleStory);
    const noBible = await SourceManagerService.recoverLinkedStoryBible(emptyBibleBook, emptyBibleStory, repo as any);
    assert(noBible.recovered === false && !noBible.story?.hasStoryBible, 'Never fabricates Story Bible when none exists');
    console.log('✅ TEST 7 PASSED\n');
  }

  // TEST 8: Repeated consecutive interactions & stale request guard
  {
    console.log('TEST 8: Repeated consecutive turns & stale out-of-order request guard...');
    const repo = new InMemoryLifecycleRepository();
    const base = createBaseFixtures();
    let currentTurn = base.initialTurn;
    let currentHistory = restoreTurnStateFromStory(base.story, testBackgrounds).history;
    let activeStory: ImportedStoryRecord = base.story;
    let activeBook: BookRecord = base.book;

    const consecutiveInputs = [
      {
        action: 'Wait quietly beside him.',
        raw: { backgroundId: 'hospital_wing', characters: [], narrative: 'A distant clock chimes midnight across the castle grounds.', dialogue: [], choices: [] },
      },
      {
        action: 'Watch the doorway for Madam Pomfrey.',
        raw: { backgroundId: 'hospital_wing', characters: [], narrative: 'Footsteps echo faintly down the stone corridor and fade away.', dialogue: [], choices: [] },
      },
      {
        action: 'Whisper that the coast is clear.',
        raw: {
          backgroundId: 'hospital_wing',
          characters: [{ characterId: 'draco', expression: 'uncertain', position: 'right', isSpeaking: true }],
          narrative: 'Draco lets out a tight breath.',
          dialogue: [{ speaker: 'Draco Malfoy', text: 'Good. If she finds this, my father will hear about it by sunrise.' }],
          choices: [{ text: 'Promise to keep his secret', promptHint: 'Swear secrecy' }],
        },
      },
    ];

    for (let i = 0; i < consecutiveInputs.length; i++) {
      const step = consecutiveInputs[i];
      const res = await executeStoryProgression({
        requestId: `req_seq_${i}`,
        isRequestActive: () => true,
        actionText: step.action,
        currentTurn,
        history: currentHistory,
        backgrounds: testBackgrounds,
        characters: testCharacters,
        activeStory,
        activeBook,
        stagedCharacters: currentTurn.characters,
        effectiveBackgroundId: 'hospital_wing',
        aiConfig,
        repository: repo,
        generateTurn: async () => AiOrchestrator.resolveAndSanitizeTurn(step.raw, testBackgrounds, testCharacters),
      });

      assert(res.status === 'committed', `Sequential step ${i + 1} committed`);
      if (res.status !== 'committed') return;
      currentTurn = res.nextTurn;
      currentHistory = res.nextHistory;
      activeStory = res.updatedStory!;
      activeBook = res.updatedBook!;
    }

    assert(
      activeStory.parsedMessages.length === 1 + 6,
      `Expected 7 persisted messages (1 initial + 3 user + 3 assistant), got ${activeStory.parsedMessages.length}`
    );
    assert(currentTurn.speaker === 'Draco Malfoy' && currentTurn.choices?.length === 1, 'Final turn committed cleanly');

    // Stale request guard: if superseded before completion, must return status 'stale' without touching repo
    const callsBeforeStale = repo.storySaveCalls;
    let activeToken = 'req_newer';
    const staleRes = await executeStoryProgression({
      requestId: 'req_old',
      isRequestActive: () => activeToken === 'req_old',
      actionText: 'Superseded action',
      currentTurn,
      history: currentHistory,
      backgrounds: testBackgrounds,
      characters: testCharacters,
      activeStory,
      activeBook,
      stagedCharacters: currentTurn.characters,
      effectiveBackgroundId: 'hospital_wing',
      aiConfig,
      repository: repo,
      generateTurn: async () =>
        AiOrchestrator.resolveAndSanitizeTurn(
          { backgroundId: 'hospital_wing', characters: [], narrative: 'Stale turn', dialogue: [], choices: [] },
          testBackgrounds,
          testCharacters
        ),
    });

    assert(staleRes.status === 'stale', 'Superseded request returns stale without committing');
    assert(repo.storySaveCalls === callsBeforeStale, 'Stale request never writes to repository');
    console.log('✅ TEST 8 PASSED\n');
  }

  console.log('🎉 ALL 8 STORY PROGRESSION LIFECYCLE TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('❌ Unhandled test failure:', err);
  process.exit(1);
});
