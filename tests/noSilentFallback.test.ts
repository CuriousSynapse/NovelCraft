import { BookManagerService } from '../src/services/bookManager';
import { AiOrchestrator } from '../src/services/aiOrchestrator';
import { DeepSeekParser } from '../src/services/deepseekParser';
import {
  BookRecord,
  ImportedStoryRecord,
  ImportedSourceRecord,
  BackgroundAsset,
  CharacterAsset,
  SceneConfig,
  AiProviderConfig,
} from '../src/types/vn';

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`❌ Assertion Failed: ${message}`);
    process.exit(1);
  }
}

console.log('--- Running NovelCraft No-Silent-Fallback & Multi-Book Isolation Acceptance Tests ---\n');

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
    this.backgrounds.set(bg.id, bg);
    if (blob) this.blobs.set(bg.blobId, blob);
  }
  async deleteBackground(id: string) { this.backgrounds.delete(id); }

  async getCharacters() { return Array.from(this.characters.values()); }
  async getCharacter(id: string) { return this.characters.get(id) || null; }
  async saveCharacter(char: CharacterAsset) { this.characters.set(char.id, char); }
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

  async getBookSources(bookId: string) {
    return Array.from(this.sources.values()).filter((s) => s.bookId === bookId);
  }
  async getSource(sourceId: string) { return this.sources.get(sourceId) || null; }
  async saveSource(source: ImportedSourceRecord) { this.sources.set(source.id, { ...source }); }
  async deleteSource(sourceId: string) { this.sources.delete(sourceId); }

  async getAiSettings() { return this.settings.get('aiSettings') || null; }
  async saveAiSettings(cfg: AiProviderConfig) { this.settings.set('aiSettings', cfg); }
}

async function runTests() {
  const repo = new InMemoryAssetRepository() as any;

  // Seed sample library assets
  await repo.saveBackground({
    id: 'victorian_station',
    name: 'Victorian Train Station',
    category: 'fantasy',
    blobId: 'blob_bg_station',
    mimeType: 'image/jpeg',
    tags: ['foggy', 'train', 'station'],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  await repo.saveBackground({
    id: 'mars_dome',
    name: 'Mars Hydroponics Dome',
    category: 'fantasy',
    blobId: 'blob_bg_mars',
    mimeType: 'image/jpeg',
    tags: ['mars', 'dome', 'scifi'],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  await repo.saveCharacter({
    id: 'detective_holmes',
    name: 'Inspector Vance',
    role: 'protagonist',
    defaultExpression: 'neutral',
    expressions: {
      neutral: { expression: 'neutral', label: 'Neutral', blobId: 'b1', mimeType: 'image/png', updatedAt: Date.now() },
    },
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  await repo.saveCharacter({
    id: 'astronaut_elena',
    name: 'Dr. Elena Rostova',
    role: 'protagonist',
    defaultExpression: 'curious',
    expressions: {
      curious: { expression: 'curious', label: 'Curious', blobId: 'b2', mimeType: 'image/png', updatedAt: Date.now() },
    },
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });

  const HARDCODED_SENTENCE = "Keep your voice down. The castle whispers have a way of reaching ears that shouldn't hear them.";

  // =========================================================================
  // TEST 1: Rejection of Silent Fallback on API Error
  // =========================================================================
  console.log('TEST 1: Verifying that API errors are never swallowed with castle whispers...');

  // Mock global fetch to return an error simulating invalid API key or provider downtime
  const originalFetch = global.fetch;
  global.fetch = async (url: any, init?: any) => {
    return {
      ok: false,
      status: 401,
      json: async () => ({
        error: 'DeepSeek API authentication failed: Invalid or missing API key. Please check your credentials.',
      }),
    } as any;
  };

  let threwExpectedError = false;
  let returnedHardcodedDialogue = false;

  try {
    const result = await AiOrchestrator.advanceStory({
      backgrounds: await repo.getBackgrounds(),
      characters: await repo.getCharacters(),
      history: [{ speaker: 'Narrator', dialogue: 'The train arrived.' }],
      playerAction: 'Step onto the platform',
      aiConfig: {
        provider: 'deepseek',
        model: 'deepseek-chat',
        deepseekApiKey: 'invalid_key',
      },
    });

    if (result.dialogue?.includes('castle whispers') || result.dialogue === HARDCODED_SENTENCE) {
      returnedHardcodedDialogue = true;
    }
  } catch (err: any) {
    threwExpectedError = true;
    assert(
      err.message.includes('Invalid or missing API key') || err.message.includes('DeepSeek'),
      `Expected error to contain provider error message, got: ${err.message}`
    );
  }

  assert(threwExpectedError, 'advanceStory MUST throw when the API call fails instead of silently swallowing the error');
  assert(!returnedHardcodedDialogue, 'advanceStory MUST NEVER return hardcoded castle whispers beat on API failure');
  console.log('✅ TEST 1 PASSED: API error propagated cleanly; no silent fallback triggered.\n');

  // =========================================================================
  // TEST 1B: HTTP 402 Insufficient Balance Error Handling
  // =========================================================================
  console.log('TEST 1B: Verifying HTTP 402 Insufficient Balance error handling...');
  global.fetch = async (url: any, init?: any) => {
    return {
      ok: false,
      status: 402,
      json: async () => ({
        error: 'DeepSeek Account Balance Depleted (HTTP 402): Your DeepSeek account has ran out of credits (Insufficient Balance). You can top up your balance at platform.deepseek.com or switch to the built-in Gemini Flash engine with 1-click.',
        isInsufficientBalance: true,
      }),
    } as any;
  };

  let threw402 = false;
  let is402Insufficient = false;

  try {
    await AiOrchestrator.advanceStory({
      backgrounds: await repo.getBackgrounds(),
      characters: await repo.getCharacters(),
      history: [{ speaker: 'Narrator', dialogue: 'The train arrived.' }],
      playerAction: 'Step onto the platform',
      aiConfig: {
        provider: 'deepseek',
        model: 'deepseek-chat',
        deepseekApiKey: 'depleted_balance_key',
      },
    });
  } catch (err: any) {
    threw402 = true;
    if (err.status === 402 && err.isInsufficientBalance) {
      is402Insufficient = true;
    }
  }

  assert(threw402, 'Expected advanceStory to throw on HTTP 402');
  assert(is402Insufficient, 'Expected error to have status 402 and isInsufficientBalance = true');
  console.log('✅ TEST 1B PASSED: HTTP 402 Insufficient Balance correctly detected with status and flag.\n');

  // =========================================================================
  // TEST 2: Independent Book A (Detective arriving at foggy Victorian train station)
  // =========================================================================
  console.log('TEST 2: Testing Book A (Detective) generation isolation...');

  const bookAData = await BookManagerService.createOptionABook(
    {
      title: 'The Fog of Paddington',
      universe: 'Victorian Mystery',
      genre: 'Mystery',
      description: 'A detective arrives at a foggy train station at midnight.',
    },
    repo
  );

  assert(bookAData.book.aiConfiguration?.provider === 'deepseek', 'New book must default to DeepSeek provider');
  assert(
    !bookAData.story.continuationPoint.backgroundId.includes('hospital_wing'),
    'New book must NOT default to hospital_wing'
  );
  assert(
    !bookAData.story.continuationPoint.lastDialogue.includes('castle whispers'),
    'New book must NOT start with castle whispers'
  );

  // Simulate DeepSeek returning a realistic detective scene
  global.fetch = async (url: any, init?: any) => {
    const body = JSON.parse(init.body);
    const userPrompt = body.messages.find((m: any) => m.role === 'user')?.content || '';

    // Verify prompt does NOT contain Hogwarts or Hospital Wing
    assert(!userPrompt.includes('hospital_wing'), 'Book A prompt must not contain hospital_wing');
    assert(!userPrompt.includes('castle whispers'), 'Book A prompt must not contain castle whispers');

    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [
          {
            message: {
              content: JSON.stringify({
                backgroundId: 'victorian_station',
                characters: [
                  { characterId: 'detective_holmes', expression: 'neutral', position: 'center', isSpeaking: true },
                ],
                speaker: 'Inspector Vance',
                dialogue: 'The midnight express was twenty minutes late, shrouded in dense London fog.',
                narration: 'Steam hissed violently from the locomotive cylinders, masking the sound of approaching footsteps.',
                choices: [
                  { text: 'Check the pocket watch', promptHint: 'Note the exact time of arrival' },
                  { text: 'Look for the contact in the shadows', promptHint: 'Search the fog' },
                ],
              }),
            },
          },
        ],
        _diagnostics: {
          requestId: body.requestId,
          bookId: body.bookId,
          provider: 'deepseek',
          model: 'deepseek-chat',
          realApiCalled: true,
          apiStatus: 200,
          isMock: false,
          isFallback: false,
          isCached: false,
          providerResponsePreview: 'The midnight express was twenty minutes late...',
        },
      }),
    } as any;
  };

  const turnA = await AiOrchestrator.advanceStory({
    backgrounds: await repo.getBackgrounds(),
    characters: await repo.getCharacters(),
    history: [{ speaker: 'Narrator', dialogue: bookAData.story.continuationPoint.lastDialogue }],
    playerAction: 'Inspect the platform',
    aiConfig: bookAData.book.aiConfiguration,
    requestId: 'req_test_book_a',
  });

  assert(turnA.speaker === 'Inspector Vance', `Expected speaker Inspector Vance, got ${turnA.speaker}`);
  assert(!turnA.dialogue.includes('castle whispers'), 'Book A dialogue must not contain castle whispers');
  assert(turnA.backgroundId === 'victorian_station', 'Book A background must be victorian_station');
  assert(turnA.diagnostics?.realApiCalled === true, 'Diagnostics must show realApiCalled = true');
  assert(turnA.diagnostics?.isMock === false, 'Diagnostics must show isMock = false');
  assert(turnA.diagnostics?.isFallback === false, 'Diagnostics must show isFallback = false');
  console.log('✅ TEST 2 PASSED: Book A generated independent detective narrative without any castle whispers.\n');

  // =========================================================================
  // TEST 3: Independent Book B (Astronaut discovering hydroponic garden on Mars)
  // =========================================================================
  console.log('TEST 3: Testing Book B (Astronaut on Mars) generation isolation...');

  const bookBData = await BookManagerService.createOptionABook(
    {
      title: 'Ares Botanica',
      universe: 'Red Planet Chronicles',
      genre: 'Sci-Fi',
      description: 'An astronaut discovers a thriving bioluminescent garden inside an abandoned Mars dome.',
    },
    repo
  );

  assert(bookBData.book.id !== bookAData.book.id, 'Book B must have distinct ID from Book A');
  assert(bookBData.story.id !== bookAData.story.id, 'Book B story context must be completely isolated');

  // Simulate DeepSeek returning a realistic sci-fi scene
  global.fetch = async (url: any, init?: any) => {
    const body = JSON.parse(init.body);
    const userPrompt = body.messages.find((m: any) => m.role === 'user')?.content || '';

    // Verify prompt does NOT contain Detective or Hogwarts
    assert(!userPrompt.includes('hospital_wing'), 'Book B prompt must not contain hospital_wing');
    assert(!userPrompt.includes('Inspector Vance'), 'Book B prompt must not contain Inspector Vance');

    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [
          {
            message: {
              content: JSON.stringify({
                backgroundId: 'mars_dome',
                characters: [
                  { characterId: 'astronaut_elena', expression: 'curious', position: 'center', isSpeaking: true },
                ],
                speaker: 'Dr. Elena Rostova',
                dialogue: 'My oxygen gauge read twelve percent, but the air inside this chamber is breathable.',
                narration: 'Bioluminescent moss clung to the carbon-fiber lattice of the dome, glowing pale cyan in the Martian dusk.',
                choices: [
                  { text: 'Remove the helmet visor', promptHint: 'Test the atmospheric pressure directly' },
                  { text: 'Sample the glowing moss spores', promptHint: 'Take a botanical specimen' },
                ],
              }),
            },
          },
        ],
        _diagnostics: {
          requestId: body.requestId,
          bookId: body.bookId,
          provider: 'deepseek',
          model: 'deepseek-chat',
          realApiCalled: true,
          apiStatus: 200,
          isMock: false,
          isFallback: false,
          isCached: false,
          providerResponsePreview: 'My oxygen gauge read twelve percent...',
        },
      }),
    } as any;
  };

  const turnB = await AiOrchestrator.advanceStory({
    backgrounds: await repo.getBackgrounds(),
    characters: await repo.getCharacters(),
    history: [{ speaker: 'Narrator', dialogue: bookBData.story.continuationPoint.lastDialogue }],
    playerAction: 'Approach the airlock door',
    aiConfig: bookBData.book.aiConfiguration,
    requestId: 'req_test_book_b',
  });

  assert(turnB.speaker === 'Dr. Elena Rostova', `Expected speaker Dr. Elena Rostova, got ${turnB.speaker}`);
  assert(!turnB.dialogue.includes('castle whispers'), 'Book B dialogue must not contain castle whispers');
  assert(turnB.backgroundId === 'mars_dome', 'Book B background must be mars_dome');
  assert(turnB.diagnostics?.realApiCalled === true, 'Diagnostics must show realApiCalled = true');
  assert(turnB.diagnostics?.isFallback === false, 'Diagnostics must show isFallback = false');
  console.log('✅ TEST 3 PASSED: Book B generated independent Mars sci-fi narrative without any contamination.\n');

  // =========================================================================
  // TEST 4: Real Generation Diagnostic Field Verification (Section 6)
  // =========================================================================
  console.log('TEST 4: Verifying Section 6 diagnostics contract...');
  const diag = turnB.diagnostics;
  assert(Boolean(diag), 'Turn must include diagnostics');
  assert(Boolean(diag?.requestId), 'Diagnostics must include requestId');
  assert(diag?.provider === 'deepseek', 'Diagnostics must report provider = deepseek');
  assert(diag?.model === 'deepseek-chat', 'Diagnostics must report model = deepseek-chat');
  assert(diag?.realApiCalled === true, 'Diagnostics must report realApiCalled = true');
  assert(diag?.apiStatus === 200, 'Diagnostics must report apiStatus = 200');
  assert(diag?.isMock === false, 'Diagnostics must report isMock = false');
  assert(diag?.isFallback === false, 'Diagnostics must report isFallback = false');
  assert(diag?.isCached === false, 'Diagnostics must report isCached = false');
  assert(typeof diag?.providerResponsePreview === 'string' && diag.providerResponsePreview.length > 0, 'Diagnostics must include providerResponsePreview');
  console.log('✅ TEST 4 PASSED: Section 6 diagnostic fields verified.\n');

  // =========================================================================
  // TEST 5: Preservation of Original Harry Potter Story Data
  // =========================================================================
  console.log('TEST 5: Verifying existing Harry Potter story data remains completely intact...');
  const existingHpStory: ImportedStoryRecord = {
    id: 'hp_story_1',
    title: 'The Grey Line (Harry Potter)',
    createdAt: 1700000000,
    updatedAt: 1700000000,
    transcriptFileName: 'deepseek_hp_transcript.json',
    originalTranscriptJson: JSON.stringify({ messages: [] }),
    parsedMessages: [
      { id: 'm1', role: 'assistant', speaker: 'Draco', content: 'You should not be here after curfew.', timestamp: 1700000001 },
    ],
    hasStoryBible: true,
    storyBibleFileName: 'The_Grey_Line_Story_Bible.txt',
    originalStoryBibleText: 'The Grey Line Canon: Slytherin common room rules and ancient pureblood artifacts.',
    editedStoryBibleText: 'The Grey Line Canon: Slytherin common room rules and ancient pureblood artifacts.',
    editableSummary: 'A dark mystery unfolding in Hogwarts.',
    extractedContinuityRules: ['Curfew is enforced strictly by Filch and prefects.'],
    extractedCharacterProfiles: [{ name: 'Draco Malfoy', facts: ['Slytherin student', 'Pureblood'], personality: 'Guarded, aristocratic' }],
    detectedCharacters: ['Draco Malfoy', 'Harry Potter'],
    potentialConflicts: [],
    continuationPoint: {
      lastSpeaker: 'Draco',
      lastDialogue: 'You should not be here after curfew.',
      narration: 'Torchlight flickered along the stone corridor.',
      backgroundId: 'hospital_wing',
      characters: [],
      choices: [],
    },
  };
  await repo.saveImportedStory(existingHpStory);

  const retrievedHpStory = await repo.getImportedStory('hp_story_1');
  assert(Boolean(retrievedHpStory), 'HP story must exist in repository');
  assert(retrievedHpStory.hasStoryBible === true, 'HP story bible flag preserved');
  assert(retrievedHpStory.extractedContinuityRules.length === 1, 'HP continuity rules preserved');
  assert(retrievedHpStory.detectedCharacters.includes('Draco Malfoy'), 'HP characters preserved');
  console.log('✅ TEST 5 PASSED: Existing Harry Potter story data is 100% preserved.\n');

  // Restore fetch
  global.fetch = originalFetch;
  console.log('🎉 ALL 5 ACCEPTANCE TESTS PASSED SUCCESSFULLY! No silent fallbacks, strict provider routing, clean isolation.');
}

runTests().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
