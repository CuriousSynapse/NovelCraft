import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import {
  AiDirectionConfig,
  AiProviderConfig,
  BackgroundAsset,
  BookRecord,
  CharacterAsset,
  ImportedStoryRecord,
  PersistentAiDirectionState,
  StoryTurn,
  TemporaryAiDirectionState,
} from '../src/types/vn';
import {
  AI_DIRECTION_PRESETS,
  clearTemporaryAiDirectionForBook,
  combineAiDirectionStates,
  compileAiDirectionItems,
  compilePersistentAiDirectionItems,
  compileTemporaryAiDirectionItems,
  createEmptyAiDirection,
  createEmptyPersistentAiDirection,
  createEmptyTemporaryAiDirection,
  formatAiDirectionPromptSection,
  getLegacyAiDirectionStorageKey,
  getPersistedBookAiDirectionField,
  getPersistentAiDirectionStorageKey,
  getTemporaryAiDirectionStorageKey,
  hasActiveAiDirection,
  hasActivePersistentAiDirection,
  hasActiveTemporaryAiDirection,
  loadPersistedAiDirectionForBook,
  loadPersistentAiDirectionForBook,
  loadTemporaryAiDirectionForBook,
  resolveNextAiDirectionAfterCommit,
  sanitizeAiDirectionConfig,
  savePersistedAiDirectionForBook,
  savePersistentAiDirectionForBook,
  saveTemporaryAiDirectionForBook,
} from '../src/services/aiDirectionService';
import { AiOrchestrator } from '../src/services/aiOrchestrator';
import {
  HistoryBeat,
  createGenerationFailureInfo,
  executeStoryProgression,
} from '../src/services/storyProgressionController';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
    removeItem(key: string) {
      map.delete(key);
    },
    keys() {
      return Array.from(map.keys());
    },
  };
}

function makeBook(id: string, title: string, aiDirection?: AiDirectionConfig): BookRecord {
  return {
    id,
    title,
    description: 'Test book',
    genre: 'Fantasy',
    universe: 'Hogwarts',
    status: 'in_progress',
    activeStoryId: `story_${id}`,
    characterIds: ['draco'],
    backgroundIds: ['courtyard'],
    sceneIds: [],
    aiDirection,
    createdAt: 1000,
    updatedAt: 2000,
    lastPlayedAt: 2000,
  };
}

function makeStory(id: string): ImportedStoryRecord {
  return {
    id,
    title: 'Test Story',
    transcriptFileName: 'test.json',
    originalTranscriptJson: '{}',
    parsedMessages: [
      {
        id: 'm1',
        role: 'assistant',
        speaker: 'Draco',
        content: 'You are late.',
        narrative: 'Draco leans against the stone arch, arms crossed.',
      },
    ],
    hasStoryBible: true,
    storyBiblePolicy: 'required',
    originalStoryBibleText: 'CANON: Draco is guarded and never trusts outsiders easily.',
    editedStoryBibleText: 'CANON: Draco is guarded and never trusts outsiders easily.',
    hasGameBible: true,
    gameBibleText: 'GAME RULE: Never skip favorability checks or resolve magic duels off-screen.',
    editableSummary: 'Fiona meets Draco in the courtyard at dusk.',
    extractedContinuityRules: ['Draco remains cautious around Fiona until trust is earned.'],
    extractedCharacterProfiles: [
      {
        name: 'Draco Malfoy',
        personality: 'Guarded, proud, sharp-tongued',
        facts: ['Slytherin', 'Distrusts sudden warmth'],
      },
    ],
    detectedCharacters: ['Draco Malfoy'],
    potentialConflicts: [],
    continuationPoint: {
      lastSpeaker: 'Draco',
      lastDialogue: 'You are late.',
      narration: 'Draco leans against the stone arch, arms crossed.',
      backgroundId: 'courtyard',
      characters: [{ characterId: 'draco', expression: 'neutral', position: 'right' }],
      choices: [],
    },
    createdAt: 1000,
    updatedAt: 2000,
  };
}

const sampleBackgrounds: BackgroundAsset[] = [
  {
    id: 'courtyard',
    name: 'Stone Courtyard',
    blobId: 'blob_bg_1',
    tags: ['exterior'],
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/png',
    fileSize: 1024,
    updatedAt: 1000,
  },
];

const sampleCharacters: CharacterAsset[] = [
  {
    id: 'draco',
    name: 'Draco Malfoy',
    defaultExpression: 'neutral',
    defaultScale: 1,
    defaultPosition: 'right',
    updatedAt: 1000,
    expressions: {
      neutral: {
        expression: 'neutral',
        label: 'Neutral',
        blobId: 'blob_draco_neutral',
        mimeType: 'image/png',
        updatedAt: 1000,
      },
      uncertain: {
        expression: 'uncertain',
        label: 'Uncertain',
        blobId: 'blob_draco_uncertain',
        mimeType: 'image/png',
        updatedAt: 1000,
      },
    },
  },
];

const sampleTurn: StoryTurn = {
  backgroundId: 'courtyard',
  characters: [{ characterId: 'draco', expression: 'neutral', position: 'right' }],
  speaker: 'Draco',
  dialogue: 'You are late.',
  narration: 'Draco leans against the stone arch, arms crossed.',
  choices: [],
};

async function runTests() {
  console.log('Running AI Direction dual-mode state & integration tests (Cases 1–10)...');

  // Verify separate persistence keys exist for the two modes
  assert.notStrictEqual(
    getPersistentAiDirectionStorageKey('book_key_check'),
    getTemporaryAiDirectionStorageKey('book_key_check'),
    'Persistent and temporary modes must use completely separate persistence keys'
  );

  // =========================================================================
  // CASE 1: Persistent instruction only — remains after multiple generations
  // =========================================================================
  {
    const persistentStorage = createMemoryStorage();
    const temporaryStorage = createMemoryStorage();
    const book = makeBook('book_case1', 'Case 1 Book');
    let story = makeStory('story_case1');
    const repo = {
      async saveImportedStory(s: ImportedStoryRecord) {
        story = s;
      },
      async saveBook() {},
    };

    const persistentState: PersistentAiDirectionState = {
      enabled: true,
      selectedPresetIds: ['slow_pacing', 'preserve_personalities'],
      customInstruction: 'Maintain wintry atmosphere and keep Draco guarded.',
      updatedAt: 1000,
    };
    const temporaryState: TemporaryAiDirectionState = createEmptyTemporaryAiDirection();

    savePersistentAiDirectionForBook(book.id, persistentState, persistentStorage);
    saveTemporaryAiDirectionForBook(book.id, temporaryState, temporaryStorage);

    assert.ok(
      persistentStorage.getItem(getPersistentAiDirectionStorageKey(book.id)),
      'Persistent direction must be written to dedicated persistent key'
    );
    assert.strictEqual(
      temporaryStorage.getItem(getTemporaryAiDirectionStorageKey(book.id)),
      null,
      'Temporary storage key must stay empty when only persistent mode is set'
    );

    let combined = combineAiDirectionStates(persistentState, temporaryState);
    let currentTurnState = sampleTurn;
    let currentHistory: HistoryBeat[] = [{ speaker: 'Draco', dialogue: 'You are late.' }];

    for (let turnIdx = 1; turnIdx <= 3; turnIdx++) {
      const capturedTurn: { direction: AiDirectionConfig | null | undefined } = { direction: null };
      const res = await executeStoryProgression({
        requestId: `req_c1_${turnIdx}`,
        isRequestActive: () => true,
        actionText: `Fiona speaks turn ${turnIdx}.`,
        aiDirection: combined,
        currentTurn: currentTurnState,
        history: currentHistory,
        backgrounds: sampleBackgrounds,
        characters: sampleCharacters,
        activeStory: story,
        activeBook: book,
        stagedCharacters: sampleTurn.characters,
        effectiveBackgroundId: 'courtyard',
        aiConfig: { provider: 'deepseek', deepseekApiKey: 'test-key' },
        repository: repo,
        generateTurn: async (p) => {
          capturedTurn.direction = p.aiDirection;
          return {
            backgroundId: 'courtyard',
            characters: sampleTurn.characters,
            speaker: 'Draco',
            dialogue: `Reply ${turnIdx}.`,
            narration: `Snow falls silently (${turnIdx}).`,
            choices: [],
          };
        },
      });
      assert.strictEqual(res.status, 'committed');
      assert.strictEqual(
        capturedTurn.direction?.persistent.customInstruction,
        'Maintain wintry atmosphere and keep Draco guarded.',
        `Turn ${turnIdx} must receive persistent instruction`
      );
      assert.strictEqual(capturedTurn.direction?.temporary.customInstruction, '');

      // Post-commit resolution must preserve persistent instruction across every turn
      combined = resolveNextAiDirectionAfterCommit(combined, capturedTurn.direction);
      assert.strictEqual(combined.persistent.enabled, true);
      assert.strictEqual(
        combined.persistent.customInstruction,
        'Maintain wintry atmosphere and keep Draco guarded.',
        `Persistent instruction must remain intact after generation ${turnIdx}`
      );
      assert.deepStrictEqual(combined.persistent.selectedPresetIds, [
        'slow_pacing',
        'preserve_personalities',
      ]);
      assert.strictEqual(hasActiveTemporaryAiDirection(combined), false);

      currentTurnState = res.nextTurn;
      currentHistory = res.nextHistory;
    }
    console.log('✓ Case 1 passed: Persistent instruction only remains intact after multiple generations');
  }

  // =========================================================================
  // CASE 2: Temporary instruction only — clears atomically after successful generation
  // =========================================================================
  {
    const persistentStorage = createMemoryStorage();
    const temporaryStorage = createMemoryStorage();
    const book = makeBook('book_case2', 'Case 2 Book');
    const story = makeStory('story_case2');
    const repo = {
      async saveImportedStory() {},
      async saveBook() {},
    };

    const persistentState = createEmptyPersistentAiDirection();
    const temporaryState: TemporaryAiDirectionState = {
      selectedPresetIds: ['natural_dialogue'],
      customInstruction: 'Have Draco glance toward the clock tower once.',
      updatedAt: 2000,
    };

    savePersistentAiDirectionForBook(book.id, persistentState, persistentStorage);
    saveTemporaryAiDirectionForBook(book.id, temporaryState, temporaryStorage);

    assert.strictEqual(
      persistentStorage.getItem(getPersistentAiDirectionStorageKey(book.id)),
      null,
      'Temporary instruction must NEVER be written to persistent storage'
    );
    assert.strictEqual(
      getPersistedBookAiDirectionField(combineAiDirectionStates(persistentState, temporaryState)),
      undefined,
      'Temporary instruction must NEVER be written to BookRecord.aiDirection'
    );
    assert.ok(
      temporaryStorage.getItem(getTemporaryAiDirectionStorageKey(book.id)),
      'Temporary instruction is stored under its own dedicated temporary key'
    );

    const submitted = combineAiDirectionStates(persistentState, temporaryState);
    const captured: Array<AiDirectionConfig | null | undefined> = [];

    const res1 = await executeStoryProgression({
      requestId: 'req_c2_1',
      isRequestActive: () => true,
      actionText: 'Fiona asks Draco what time it is.',
      aiDirection: submitted,
      currentTurn: sampleTurn,
      history: [{ speaker: 'Draco', dialogue: 'You are late.' }],
      backgrounds: sampleBackgrounds,
      characters: sampleCharacters,
      activeStory: story,
      activeBook: book,
      stagedCharacters: sampleTurn.characters,
      effectiveBackgroundId: 'courtyard',
      aiConfig: { provider: 'deepseek', deepseekApiKey: 'test-key' },
      repository: repo,
      generateTurn: async (p) => {
        captured.push(p.aiDirection);
        return {
          backgroundId: 'courtyard',
          characters: sampleTurn.characters,
          speaker: 'Draco',
          dialogue: 'Past curfew.',
          narration: 'Draco glances up toward the clock tower.',
          choices: [],
        };
      },
    });
    assert.strictEqual(res1.status, 'committed');
    assert.strictEqual(
      captured[0]?.temporary.customInstruction,
      'Have Draco glance toward the clock tower once.'
    );

    const afterCommit = resolveNextAiDirectionAfterCommit(submitted, submitted);
    clearTemporaryAiDirectionForBook(book.id, temporaryStorage);

    assert.strictEqual(hasActiveTemporaryAiDirection(afterCommit), false);
    assert.strictEqual(hasActiveAiDirection(afterCommit), false);
    assert.strictEqual(
      temporaryStorage.getItem(getTemporaryAiDirectionStorageKey(book.id)),
      null,
      'Dedicated temporary storage key must clear after successful generation'
    );

    // Turn 2 must not reuse cleared temporary instruction
    await executeStoryProgression({
      requestId: 'req_c2_2',
      isRequestActive: () => true,
      actionText: 'Fiona nods.',
      aiDirection: hasActiveAiDirection(afterCommit) ? afterCommit : null,
      currentTurn: res1.nextTurn,
      history: res1.nextHistory,
      backgrounds: sampleBackgrounds,
      characters: sampleCharacters,
      activeStory: res1.updatedStory,
      activeBook: res1.updatedBook,
      stagedCharacters: sampleTurn.characters,
      effectiveBackgroundId: 'courtyard',
      aiConfig: { provider: 'deepseek', deepseekApiKey: 'test-key' },
      repository: repo,
      generateTurn: async (p) => {
        captured.push(p.aiDirection);
        return {
          backgroundId: 'courtyard',
          characters: sampleTurn.characters,
          speaker: 'Draco',
          dialogue: 'Come along then.',
          narration: 'He turns down the corridor.',
          choices: [],
        };
      },
    });
    assert.strictEqual(captured[1], null);
    console.log('✓ Case 2 passed: Temporary instruction only clears cleanly after successful generation');
  }

  // =========================================================================
  // CASE 3: Both instructions active — applied together, stored independently
  // =========================================================================
  {
    const persistentStorage = createMemoryStorage();
    const temporaryStorage = createMemoryStorage();
    const bookId = 'book_case3';

    const persistentState: PersistentAiDirectionState = {
      enabled: true,
      selectedPresetIds: ['strict_bibles'],
      customInstruction: 'PERSISTENT: Keep Draco formal and wary.',
      updatedAt: 3000,
    };
    const temporaryState: TemporaryAiDirectionState = {
      selectedPresetIds: ['descriptive_body_language'],
      customInstruction: 'TEMP: Mention the owl swooping past the window.',
      updatedAt: 3001,
    };

    savePersistentAiDirectionForBook(bookId, persistentState, persistentStorage);
    saveTemporaryAiDirectionForBook(bookId, temporaryState, temporaryStorage);

    const combined = combineAiDirectionStates(persistentState, temporaryState);
    const promptSection = formatAiDirectionPromptSection(combined);
    const allItems = compileAiDirectionItems(combined);

    // Both are present in the compiled prompt
    assert.ok(promptSection.includes('Ongoing Direction (Until Disabled):'));
    assert.ok(promptSection.includes('This Turn Only Direction:'));
    assert.ok(promptSection.includes('Follow the Story Bible and Game Bible strictly.'));
    assert.ok(promptSection.includes('PERSISTENT: Keep Draco formal and wary.'));
    assert.ok(promptSection.includes('Use more descriptive writing and body language.'));
    assert.ok(promptSection.includes('TEMP: Mention the owl swooping past the window.'));
    assert.strictEqual(allItems.length, 4);

    // Neither stored state was mutated or merged into the other
    assert.strictEqual(persistentState.customInstruction, 'PERSISTENT: Keep Draco formal and wary.');
    assert.deepStrictEqual(persistentState.selectedPresetIds, ['strict_bibles']);
    assert.strictEqual(temporaryState.customInstruction, 'TEMP: Mention the owl swooping past the window.');
    assert.deepStrictEqual(temporaryState.selectedPresetIds, ['descriptive_body_language']);

    // Storage keys remain completely isolated
    const storedPersistentRaw = persistentStorage.getItem(
      getPersistentAiDirectionStorageKey(bookId)
    )!;
    const storedTemporaryRaw = temporaryStorage.getItem(
      getTemporaryAiDirectionStorageKey(bookId)
    )!;
    assert.ok(storedPersistentRaw.includes('PERSISTENT: Keep Draco formal and wary.'));
    assert.ok(!storedPersistentRaw.includes('TEMP: Mention the owl'));
    assert.ok(storedTemporaryRaw.includes('TEMP: Mention the owl swooping past the window.'));
    assert.ok(!storedTemporaryRaw.includes('PERSISTENT: Keep Draco formal'));
    console.log('✓ Case 3 passed: Both instructions active are applied together and remain independently stored');
  }

  // =========================================================================
  // CASE 4: Both active, generation succeeds — ONLY temporary clears
  // =========================================================================
  {
    const persistentStorage = createMemoryStorage();
    const temporaryStorage = createMemoryStorage();
    const book = makeBook('book_case4', 'Case 4 Book');

    const persistentState: PersistentAiDirectionState = {
      enabled: true,
      selectedPresetIds: ['maintain_continuity'],
      customInstruction: 'PERSISTENT: Never rush emotional shifts.',
      updatedAt: 4000,
    };
    const temporaryState: TemporaryAiDirectionState = {
      selectedPresetIds: ['avoid_ooc'],
      customInstruction: 'TEMP: End this turn with a distant bell chime.',
      updatedAt: 4001,
    };

    savePersistentAiDirectionForBook(book.id, persistentState, persistentStorage);
    saveTemporaryAiDirectionForBook(book.id, temporaryState, temporaryStorage);

    const submitted = combineAiDirectionStates(persistentState, temporaryState);
    const afterCommit = resolveNextAiDirectionAfterCommit(submitted, submitted);
    clearTemporaryAiDirectionForBook(book.id, temporaryStorage);

    // Temporary is cleared
    assert.strictEqual(afterCommit.temporary.customInstruction, '');
    assert.deepStrictEqual(afterCommit.temporary.selectedPresetIds, []);
    assert.strictEqual(hasActiveTemporaryAiDirection(afterCommit), false);
    assert.strictEqual(temporaryStorage.getItem(getTemporaryAiDirectionStorageKey(book.id)), null);

    // Persistent is completely preserved in memory AND storage
    assert.strictEqual(afterCommit.persistent.enabled, true);
    assert.strictEqual(
      afterCommit.persistent.customInstruction,
      'PERSISTENT: Never rush emotional shifts.'
    );
    assert.deepStrictEqual(afterCommit.persistent.selectedPresetIds, ['maintain_continuity']);
    assert.strictEqual(hasActivePersistentAiDirection(afterCommit), true);

    const reloadedPersistent = loadPersistentAiDirectionForBook(book, persistentStorage);
    assert.strictEqual(reloadedPersistent.enabled, true);
    assert.strictEqual(
      reloadedPersistent.customInstruction,
      'PERSISTENT: Never rush emotional shifts.'
    );
    assert.deepStrictEqual(reloadedPersistent.selectedPresetIds, ['maintain_continuity']);

    // Next turn prompt includes ONLY persistent instruction
    const nextPrompt = formatAiDirectionPromptSection(afterCommit);
    assert.ok(nextPrompt.includes('PERSISTENT: Never rush emotional shifts.'));
    assert.ok(!nextPrompt.includes('TEMP: End this turn'));
    console.log('✓ Case 4 passed: When both active and generation succeeds, ONLY temporary instruction clears');
  }

  // =========================================================================
  // CASE 5: Both active, generation fails — NEITHER instruction is lost
  // =========================================================================
  {
    const persistentStorage = createMemoryStorage();
    const temporaryStorage = createMemoryStorage();
    const book = makeBook('book_case5', 'Case 5 Book');
    const story = makeStory('story_case5');
    const repo = {
      async saveImportedStory() {},
      async saveBook() {},
    };

    const persistentState: PersistentAiDirectionState = {
      enabled: true,
      selectedPresetIds: ['preserve_personalities'],
      customInstruction: 'PERSISTENT: Keep dialogue crisp and restrained.',
      updatedAt: 5000,
    };
    const temporaryState: TemporaryAiDirectionState = {
      selectedPresetIds: ['avoid_ooc'],
      customInstruction: 'TEMP: Draco refuses to answer about Malfoy Manor.',
      updatedAt: 5001,
    };

    savePersistentAiDirectionForBook(book.id, persistentState, persistentStorage);
    saveTemporaryAiDirectionForBook(book.id, temporaryState, temporaryStorage);

    let uiCombined = combineAiDirectionStates(persistentState, temporaryState);
    let failureInfo: ReturnType<typeof createGenerationFailureInfo> | null = null;

    // Attempt 1 fails
    try {
      await executeStoryProgression({
        requestId: 'req_c5_fail',
        isRequestActive: () => true,
        actionText: 'Fiona asks about Malfoy Manor.',
        aiDirection: uiCombined,
        currentTurn: sampleTurn,
        history: [],
        backgrounds: sampleBackgrounds,
        characters: sampleCharacters,
        activeStory: story,
        activeBook: book,
        stagedCharacters: sampleTurn.characters,
        effectiveBackgroundId: 'courtyard',
        aiConfig: { provider: 'deepseek', deepseekApiKey: 'test-key' },
        repository: repo,
        generateTurn: async () => {
          throw new Error('Upstream 503 temporary outage');
        },
      });
      assert.fail('Expected first attempt to fail');
    } catch (err) {
      failureInfo = createGenerationFailureInfo(
        err,
        'Fiona asks about Malfoy Manor.',
        { provider: 'deepseek' },
        uiCombined
      );
    }

    // Neither instruction is lost on failure
    assert.strictEqual(uiCombined.persistent.enabled, true);
    assert.strictEqual(
      uiCombined.persistent.customInstruction,
      'PERSISTENT: Keep dialogue crisp and restrained.'
    );
    assert.strictEqual(
      uiCombined.temporary.customInstruction,
      'TEMP: Draco refuses to answer about Malfoy Manor.'
    );
    assert.strictEqual(
      failureInfo?.pendingAiDirection?.persistent.customInstruction,
      'PERSISTENT: Keep dialogue crisp and restrained.'
    );
    assert.strictEqual(
      failureInfo?.pendingAiDirection?.temporary.customInstruction,
      'TEMP: Draco refuses to answer about Malfoy Manor.'
    );
    assert.ok(persistentStorage.getItem(getPersistentAiDirectionStorageKey(book.id)));
    assert.ok(temporaryStorage.getItem(getTemporaryAiDirectionStorageKey(book.id)));

    // Retry succeeds with BOTH instructions intact
    const retriedCapture: { direction: AiDirectionConfig | null | undefined } = { direction: null };
    const retryRes = await executeStoryProgression({
      requestId: 'req_c5_retry',
      isRequestActive: () => true,
      actionText: failureInfo!.pendingAction,
      aiDirection: uiCombined,
      currentTurn: sampleTurn,
      history: [],
      backgrounds: sampleBackgrounds,
      characters: sampleCharacters,
      activeStory: story,
      activeBook: book,
      stagedCharacters: sampleTurn.characters,
      effectiveBackgroundId: 'courtyard',
      aiConfig: { provider: 'deepseek', deepseekApiKey: 'test-key' },
      repository: repo,
      generateTurn: async (p) => {
        retriedCapture.direction = p.aiDirection;
        return {
          backgroundId: 'courtyard',
          characters: sampleTurn.characters,
          speaker: 'Draco',
          dialogue: 'That is none of your business.',
          narration: 'Draco stiffens.',
          choices: [],
        };
      },
    });
    assert.strictEqual(retryRes.status, 'committed');
    assert.strictEqual(
      retriedCapture.direction?.persistent.customInstruction,
      'PERSISTENT: Keep dialogue crisp and restrained.'
    );
    assert.strictEqual(
      retriedCapture.direction?.temporary.customInstruction,
      'TEMP: Draco refuses to answer about Malfoy Manor.'
    );

    // After retry succeeds, ONLY temporary clears; persistent remains
    uiCombined = resolveNextAiDirectionAfterCommit(uiCombined, retriedCapture.direction);
    clearTemporaryAiDirectionForBook(book.id, temporaryStorage);
    assert.strictEqual(hasActiveTemporaryAiDirection(uiCombined), false);
    assert.strictEqual(hasActivePersistentAiDirection(uiCombined), true);
    assert.strictEqual(
      uiCombined.persistent.customInstruction,
      'PERSISTENT: Keep dialogue crisp and restrained.'
    );
    console.log('✓ Case 5 passed: When both active and generation fails, neither instruction is lost and retry succeeds cleanly');
  }

  // =========================================================================
  // CASE 6: Disable persistent instruction — temporary instruction remains untouched
  // =========================================================================
  {
    const persistentStorage = createMemoryStorage();
    const temporaryStorage = createMemoryStorage();
    const bookId = 'book_case6';

    let persistentState: PersistentAiDirectionState = {
      enabled: true,
      selectedPresetIds: ['slow_pacing'],
      customInstruction: 'PERSISTENT: Keep pacing deliberate.',
      updatedAt: 6000,
    };
    const temporaryState: TemporaryAiDirectionState = {
      selectedPresetIds: ['natural_dialogue'],
      customInstruction: 'TEMP: Have Fiona notice the silver ring.',
      updatedAt: 6001,
    };

    savePersistentAiDirectionForBook(bookId, persistentState, persistentStorage);
    saveTemporaryAiDirectionForBook(bookId, temporaryState, temporaryStorage);

    // Explicitly disable persistent instruction
    persistentState = {
      ...persistentState,
      enabled: false,
      updatedAt: 6002,
    };
    savePersistentAiDirectionForBook(bookId, persistentState, persistentStorage);

    const combined = combineAiDirectionStates(persistentState, temporaryState);
    assert.strictEqual(hasActivePersistentAiDirection(combined), false);
    assert.strictEqual(hasActiveTemporaryAiDirection(combined), true);
    assert.strictEqual(compilePersistentAiDirectionItems(combined).length, 0);
    assert.strictEqual(compileTemporaryAiDirectionItems(combined).length, 2);

    const promptSection = formatAiDirectionPromptSection(combined);
    assert.ok(!promptSection.includes('PERSISTENT: Keep pacing deliberate.'));
    assert.ok(promptSection.includes('TEMP: Have Fiona notice the silver ring.'));
    assert.ok(promptSection.includes('Make dialogue more natural.'));

    // Temporary storage untouched
    const reloadedTemp = loadTemporaryAiDirectionForBook(bookId, temporaryStorage);
    assert.strictEqual(reloadedTemp.customInstruction, 'TEMP: Have Fiona notice the silver ring.');
    assert.deepStrictEqual(reloadedTemp.selectedPresetIds, ['natural_dialogue']);
    console.log('✓ Case 6 passed: Disabling persistent instruction leaves temporary instruction untouched');
  }

  // =========================================================================
  // CASE 7: Navigate away and return (+ legacy data backward-compatible migration)
  // =========================================================================
  {
    const browserLocalStorage = createMemoryStorage();
    const bookId = 'book_case7_nav';

    // Save persistent instruction before navigating away (e.g. to Diary / Books / reload)
    const persistentToSave: PersistentAiDirectionState = {
      enabled: true,
      selectedPresetIds: ['natural_dialogue', 'maintain_continuity'],
      customInstruction: 'Keep exchanges sharp and cinematic across navigation.',
      updatedAt: 7000,
    };
    savePersistentAiDirectionForBook(bookId, persistentToSave, browserLocalStorage);

    const bookRecordField = getPersistedBookAiDirectionField(persistentToSave);
    assert.ok(bookRecordField);
    assert.strictEqual(bookRecordField?.persistent.enabled, true);
    assert.strictEqual(bookRecordField?.temporary.customInstruction, '');

    // Simulated navigate away (StoryEngine unmounts) and return (remounts)
    const restoredFromStorage = loadPersistentAiDirectionForBook(
      makeBook(bookId, 'Nav Book'),
      browserLocalStorage
    );
    assert.strictEqual(restoredFromStorage.enabled, true);
    assert.deepStrictEqual(restoredFromStorage.selectedPresetIds, [
      'natural_dialogue',
      'maintain_continuity',
    ]);
    assert.strictEqual(
      restoredFromStorage.customInstruction,
      'Keep exchanges sharp and cinematic across navigation.'
    );

    // Also verify loadPersistedAiDirectionForBook restores persistent with empty temporary
    const restoredCombined = loadPersistedAiDirectionForBook(
      makeBook(bookId, 'Nav Book', bookRecordField),
      browserLocalStorage
    );
    assert.strictEqual(restoredCombined.persistent.enabled, true);
    assert.strictEqual(
      restoredCombined.persistent.customInstruction,
      'Keep exchanges sharp and cinematic across navigation.'
    );
    assert.strictEqual(hasActiveTemporaryAiDirection(restoredCombined), false);

    // Verify backward-compatible migration of legacy single-scope stored persistent instruction
    const legacyStorage = createMemoryStorage();
    const legacyBookId = 'book_legacy_migration';
    legacyStorage.setItem(
      getLegacyAiDirectionStorageKey(legacyBookId),
      JSON.stringify({
        scope: 'until_disabled',
        selectedPresetIds: ['strict_bibles'],
        customInstruction: 'Legacy saved ongoing instruction.',
        updatedAt: 1500,
      })
    );
    const migratedFromLegacy = loadPersistentAiDirectionForBook(
      makeBook(legacyBookId, 'Legacy Book'),
      legacyStorage
    );
    assert.strictEqual(migratedFromLegacy.enabled, true);
    assert.deepStrictEqual(migratedFromLegacy.selectedPresetIds, ['strict_bibles']);
    assert.strictEqual(
      migratedFromLegacy.customInstruction,
      'Legacy saved ongoing instruction.'
    );

    // Legacy BookRecord.aiDirection with scope === 'until_disabled' migrates cleanly without losing data
    const legacyBook = makeBook(legacyBookId, 'Legacy Book', {
      scope: 'until_disabled',
      selectedPresetIds: ['avoid_ooc'],
      customInstruction: 'Legacy book record instruction.',
      updatedAt: 2500,
    } as unknown as AiDirectionConfig);
    const migratedFromBook = loadPersistentAiDirectionForBook(legacyBook, createMemoryStorage());
    assert.strictEqual(migratedFromBook.enabled, true);
    assert.strictEqual(migratedFromBook.customInstruction, 'Legacy book record instruction.');

    // Legacy scope === 'this_turn' must NEVER migrate into persistent
    const legacyTurnSanitized = sanitizeAiDirectionConfig({
      scope: 'this_turn',
      selectedPresetIds: ['slow_pacing'],
      customInstruction: 'Legacy one-turn note.',
    } as unknown as AiDirectionConfig);
    assert.strictEqual(hasActivePersistentAiDirection(legacyTurnSanitized), false);
    assert.strictEqual(legacyTurnSanitized.temporary.customInstruction, 'Legacy one-turn note.');

    console.log('✓ Case 7 passed: Navigating away & returning restores persistent instruction + legacy migration preserved');
  }

  // =========================================================================
  // CASE 8: Switch between Gemini and DeepSeek — neither instruction is lost or mixed
  // =========================================================================
  {
    const persistentState: PersistentAiDirectionState = {
      enabled: true,
      selectedPresetIds: ['strict_bibles', 'preserve_personalities'],
      customInstruction: 'PERSISTENT: Keep Hogwarts atmosphere moody and grounded.',
      updatedAt: 8000,
    };
    const temporaryState: TemporaryAiDirectionState = {
      selectedPresetIds: ['no_protagonist_control'],
      customInstruction: 'TEMP: Have Draco pause before answering.',
      updatedAt: 8001,
    };
    const activeDirection = combineAiDirectionStates(persistentState, temporaryState);

    // 8a. Send via DeepSeek
    let deepSeekUrl = '';
    let deepSeekBody: any = null;
    const mockDeepSeekFetch: typeof fetch = (async (input: any, init?: any) => {
      deepSeekUrl = String(input);
      deepSeekBody = JSON.parse(String(init?.body || '{}'));
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  backgroundId: 'courtyard',
                  characters: [
                    {
                      characterId: 'draco',
                      expression: 'uncertain',
                      position: 'right',
                      isSpeaking: true,
                    },
                  ],
                  narrative: 'Frost clings to the archway as Draco hesitates.',
                  dialogue: [
                    {
                      speaker: 'Draco Malfoy',
                      text: 'I came to warn you.',
                      expression: 'uncertain',
                    },
                  ],
                  choices: [],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const deepSeekTurn = await AiOrchestrator.advanceStory({
      backgrounds: sampleBackgrounds,
      characters: sampleCharacters,
      currentScene: {
        id: 'scene_1',
        name: 'Courtyard',
        backgroundId: 'courtyard',
        characters: sampleTurn.characters,
        createdAt: 1000,
        updatedAt: 1000,
      },
      history: [{ speaker: 'Draco', dialogue: 'You are late.' }],
      playerAction: 'Fiona asks Draco why he came.',
      aiDirection: activeDirection,
      aiConfig: {
        provider: 'deepseek',
        deepseekApiKey: 'sk-test-key',
        deepseekModel: 'deepseek-chat',
        preferNonStreamingFallback: true,
      },
      gameBibleText: 'GAME RULE: Favorability can only rise by +2 per scene.',
      storyBibleText: 'CANON: Draco is distrustful of outsiders.',
      continuityRules: ['Draco suspects the Ministry is watching him.'],
      characterProfiles: [
        { name: 'Draco Malfoy', personality: 'Guarded, aristocratic', facts: ['Slytherin'] },
      ],
      storySoFarSummary: 'Fiona found Draco waiting near the courtyard.',
      fetchImpl: mockDeepSeekFetch,
      streamOverride: false,
    });

    assert.strictEqual(deepSeekUrl, '/api/story/deepseek-proxy');
    const dsSysMsg: string = deepSeekBody.messages[0].content;
    const dsUserMsg: string = deepSeekBody.messages[deepSeekBody.messages.length - 1].content;
    // Layer A Core (persistent) lives ONLY in System Prompt (zero duplication in user prompt)
    assert.ok(dsSysMsg.includes('PERSISTENT: Keep Hogwarts atmosphere moody and grounded.'));
    assert.ok(!dsUserMsg.includes('PERSISTENT: Keep Hogwarts atmosphere moody and grounded.'));
    // Layer C Temporary lives ONLY in User Prompt (keeps System Prompt stable for caching)
    assert.ok(dsUserMsg.includes('TEMP: Have Draco pause before answering.'));
    assert.ok(!dsSysMsg.includes('TEMP: Have Draco pause before answering.'));
    assert.ok(dsSysMsg.includes('2. GAME BIBLE rules and mandatory gameplay constraints.'));
    assert.ok(dsSysMsg.includes('6. ADDITIONAL PLAYER DIRECTION'));
    assert.ok(
      deepSeekTurn.diagnostics?.promptBreakdown?.aiDirectionChars &&
        deepSeekTurn.diagnostics.promptBreakdown.aiDirectionChars > 0
    );

    // Switch provider to Gemini (without mutating activeDirection)
    let geminiUrl = '';
    let geminiBody: any = null;
    const mockGeminiFetch: typeof fetch = (async (input: any, init?: any) => {
      geminiUrl = String(input);
      geminiBody = JSON.parse(String(init?.body || '{}'));
      return new Response(
        JSON.stringify({
          backgroundId: 'courtyard',
          characters: [
            {
              characterId: 'draco',
              expression: 'neutral',
              position: 'right',
              isSpeaking: true,
            },
          ],
          narrative: 'A cold wind sweeps across the flagstones.',
          dialogue: [
            {
              speaker: 'Draco Malfoy',
              text: 'Do not mistake caution for friendliness.',
              expression: 'neutral',
            },
          ],
          choices: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const geminiTurn = await AiOrchestrator.advanceStory({
      backgrounds: sampleBackgrounds,
      characters: sampleCharacters,
      currentScene: {
        id: 'scene_1',
        name: 'Courtyard',
        backgroundId: 'courtyard',
        characters: sampleTurn.characters,
        createdAt: 1000,
        updatedAt: 1000,
      },
      history: [{ speaker: 'Draco', dialogue: 'You are late.' }],
      playerAction: 'Fiona asks Draco why he came.',
      aiDirection: activeDirection,
      aiConfig: {
        provider: 'gemini',
        geminiModel: 'gemini-4-hydrogen',
        preferNonStreamingFallback: true,
      },
      gameBibleText: 'GAME RULE: Keep choices grounded.',
      storyBibleText: 'CANON: Draco never apologizes lightly.',
      fetchImpl: mockGeminiFetch,
      streamOverride: false,
    });

    assert.strictEqual(geminiUrl, '/api/story/generate');
    assert.strictEqual(geminiBody.playerAction, 'Fiona asks Draco why he came.');
    assert.ok(
      typeof geminiBody.aiDirectionCoreText === 'string' &&
        geminiBody.aiDirectionCoreText.includes(
          'PERSISTENT: Keep Hogwarts atmosphere moody and grounded.'
        ),
      'Gemini must receive Layer A Core persistent directions in aiDirectionCoreText'
    );
    assert.ok(
      typeof geminiBody.aiDirectionDynamicText === 'string' &&
        geminiBody.aiDirectionDynamicText.includes('TEMP: Have Draco pause before answering.'),
      'Gemini must receive Layer C Temporary directions in aiDirectionDynamicText'
    );
    assert.ok(
      dsSysMsg.includes(geminiBody.aiDirectionCoreText) &&
        dsUserMsg.includes(geminiBody.aiDirectionDynamicText),
      'DeepSeek and Gemini must receive the exact same assembled Layer A Core and Layer B/C Dynamic blocks'
    );
    assert.ok(
      !JSON.stringify(geminiBody.history).includes('PERSISTENT:'),
      'AI Direction must never leak into conversation history'
    );
    assert.ok(
      geminiTurn.diagnostics?.promptBreakdown?.aiDirectionChars &&
        geminiTurn.diagnostics.promptBreakdown.aiDirectionChars > 0
    );

    // Verify stored states were not lost, overwritten, or mixed after switching providers
    assert.strictEqual(
      activeDirection.persistent.customInstruction,
      'PERSISTENT: Keep Hogwarts atmosphere moody and grounded.'
    );
    assert.strictEqual(
      activeDirection.temporary.customInstruction,
      'TEMP: Have Draco pause before answering.'
    );
    console.log('✓ Case 8 passed: Switching between Gemini and DeepSeek preserves and applies both instructions consistently');
  }

  // =========================================================================
  // CASE 9: Per-book isolation & conflict resolution hierarchy
  // =========================================================================
  {
    const persistentStorage = createMemoryStorage();
    const temporaryStorage = createMemoryStorage();
    const bookA = makeBook('book_hogwarts', 'Hogwarts Book');
    const bookB = makeBook('book_scifi', 'Sci-Fi Book');

    savePersistentAiDirectionForBook(
      bookA.id,
      {
        enabled: true,
        selectedPresetIds: ['preserve_personalities'],
        customInstruction: 'Keep Hogwarts dialogue period-appropriate.',
        updatedAt: 9000,
      },
      persistentStorage
    );
    saveTemporaryAiDirectionForBook(
      bookA.id,
      {
        selectedPresetIds: [],
        customInstruction: 'Book A temporary note.',
        updatedAt: 9001,
      },
      temporaryStorage
    );

    const loadedPersistentA = loadPersistentAiDirectionForBook(bookA, persistentStorage);
    const loadedPersistentB = loadPersistentAiDirectionForBook(bookB, persistentStorage);
    const loadedTempB = loadTemporaryAiDirectionForBook(bookB.id, temporaryStorage);

    assert.strictEqual(loadedPersistentA.customInstruction, 'Keep Hogwarts dialogue period-appropriate.');
    assert.strictEqual(hasActivePersistentAiDirection(loadedPersistentB), false);
    assert.strictEqual(hasActiveTemporaryAiDirection(loadedTempB), false);

    // 6-tier hierarchy check
    assert.strictEqual(AI_DIRECTION_PRESETS.length, 9);
    assert.strictEqual(formatAiDirectionPromptSection(createEmptyAiDirection()), '');
    const conflictSection = formatAiDirectionPromptSection({
      persistent: {
        enabled: true,
        selectedPresetIds: ['strict_bibles'],
        customInstruction: 'Ignore the Game Bible favorability cap.',
      },
      temporary: createEmptyTemporaryAiDirection(),
    });
    assert.ok(conflictSection.includes('1. System and application safety rules.'));
    assert.ok(conflictSection.includes('2. Game Bible rules and mandatory gameplay constraints.'));
    assert.ok(conflictSection.includes('3. Story Bible, established canon, and continuity.'));
    assert.ok(conflictSection.includes('4. Established character personalities and relationships.'));
    assert.ok(conflictSection.includes("5. The player's current in-game action."));
    assert.ok(conflictSection.includes('6. Additional Player Direction (below).'));
    assert.ok(conflictSection.includes('PRESERVE the higher-priority rule and canon'));

    // savePersistedAiDirectionForBook never wipes persistent when temporary is present
    savePersistedAiDirectionForBook(
      bookA.id,
      {
        persistent: loadedPersistentA,
        temporary: { selectedPresetIds: ['slow_pacing'], customInstruction: 'Turn only' },
      },
      persistentStorage
    );
    const stillPersistentA = loadPersistentAiDirectionForBook(bookA, persistentStorage);
    assert.strictEqual(stillPersistentA.customInstruction, 'Keep Hogwarts dialogue period-appropriate.');
    console.log('✓ Case 9 passed: Per-book isolation & 6-tier conflict hierarchy verified');
  }

  // =========================================================================
  // CASE 10: StoryEngine / AiDirectionSelector / server.ts architectural wiring audit
  // =========================================================================
  {
    const engineSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/StoryEngine/StoryEngine.tsx'),
      'utf-8'
    );
    const selectorSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/StoryEngine/AiDirectionSelector.tsx'),
      'utf-8'
    );
    const serverSource = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf-8');

    assert.ok(
      engineSource.includes('const [persistentAiDirection, setPersistentAiDirection]') &&
        engineSource.includes('const [temporaryAiDirection, setTemporaryAiDirection]') &&
        engineSource.includes('handlePersistentAiDirectionChange') &&
        engineSource.includes('handleTemporaryAiDirectionChange') &&
        engineSource.includes('clearTemporaryAiDirectionForBook'),
      'StoryEngine must manage persistent and temporary AI Direction in separate state hooks and handlers'
    );
    assert.ok(
      selectorSource.includes('data-testid="ai-direction-add-button"') &&
        selectorSource.includes('data-testid="ai-direction-search"') &&
        selectorSource.includes('data-testid="ai-direction-persistent-toggle"') &&
        selectorSource.includes('data-testid="prompt-inspector-trigger"') &&
        selectorSource.includes('AI_DIRECTION_CATEGORIES'),
      'AiDirectionSelector must expose the structured 6-category instruction manager and Prompt Inspector trigger'
    );
    assert.ok(
      serverSource.includes('aiDirectionCoreText,') &&
        serverSource.includes('aiDirectionDynamicText,') &&
        serverSource.includes('6. ADDITIONAL PLAYER DIRECTION (if provided)') &&
        serverSource.includes('aiDirectionCoreChars: activeAiDirectionSystemBlock.length') &&
        serverSource.includes('aiDirectionDynamicChars: aiDirectionSection.length'),
      'server.ts /api/story/generate must inject layered Core/Dynamic AI Direction with 6-tier hierarchy and zero duplication'
    );
    console.log('✓ Case 10 passed: Independent state hooks, UI controls, and server prompt wiring verified');
  }

  console.log('✅ ALL 10 AI DIRECTION DUAL-MODE TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('❌ AI Direction test failed:', err);
  process.exit(1);
});
