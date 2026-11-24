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
  StoryTurn,
} from '../src/types/vn';
import {
  AI_DIRECTION_PRESETS,
  compileAiDirectionItems,
  createEmptyAiDirection,
  formatAiDirectionPromptSection,
  getAiDirectionStorageKey,
  getPersistedBookAiDirectionField,
  hasActiveAiDirection,
  loadPersistedAiDirectionForBook,
  resolveNextAiDirectionAfterCommit,
  savePersistedAiDirectionForBook,
} from '../src/services/aiDirectionService';
import { AiOrchestrator } from '../src/services/aiOrchestrator';
import {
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
  console.log('Running AI Direction feature acceptance tests (Tests 1–10)...');

  // =========================================================================
  // TEST 1: One-turn custom instruction (applied once, cleared after commit, never persisted)
  // =========================================================================
  {
    const storage = createMemoryStorage();
    const book = makeBook('book_alpha', 'Book Alpha');
    const oneTurnConfig: AiDirectionConfig = {
      scope: 'this_turn',
      selectedPresetIds: [],
      customInstruction:
        'Keep Draco guarded and consistent with his established personality. Do not make him friendly without believable character development.',
    };

    // Never persisted to LocalStorage or BookRecord
    savePersistedAiDirectionForBook(book.id, oneTurnConfig, storage);
    assert.strictEqual(
      storage.getItem(getAiDirectionStorageKey(book.id)),
      null,
      'One-turn AI Direction must NOT be stored permanently in LocalStorage'
    );
    assert.strictEqual(
      getPersistedBookAiDirectionField(oneTurnConfig),
      undefined,
      'One-turn AI Direction must NOT be persisted onto BookRecord'
    );

    const capturedDirections: Array<AiDirectionConfig | null | undefined> = [];
    const savedStories: ImportedStoryRecord[] = [];
    const savedBooks: BookRecord[] = [];
    const repo = {
      async saveImportedStory(s: ImportedStoryRecord) {
        savedStories.push(s);
      },
      async saveBook(b: BookRecord) {
        savedBooks.push(b);
      },
    };

    const story = makeStory('story_book_alpha');
    const res1 = await executeStoryProgression({
      requestId: 'req_1',
      isRequestActive: () => true,
      actionText: 'Fiona asks Draco why he came.',
      aiDirection: oneTurnConfig,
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
        capturedDirections.push(p.aiDirection);
        return {
          backgroundId: 'courtyard',
          characters: sampleTurn.characters,
          speaker: 'Draco',
          dialogue: 'Because someone had to make sure you did not walk straight into trouble.',
          narration: 'Draco keeps his distance, expression unreadable.',
          choices: [],
        };
      },
    });

    assert.strictEqual(res1.status, 'committed');
    assert.strictEqual(capturedDirections.length, 1);
    assert.strictEqual(
      capturedDirections[0]?.customInstruction,
      oneTurnConfig.customInstruction,
      'Turn 1 must receive the one-turn AI Direction'
    );

    // After commit, one-turn instruction clears automatically
    const afterCommit = resolveNextAiDirectionAfterCommit(oneTurnConfig, oneTurnConfig);
    assert.strictEqual(
      hasActiveAiDirection(afterCommit),
      false,
      'One-turn AI Direction must clear cleanly after successful commit'
    );

    // Subsequent Turn 2 does NOT reuse it
    await executeStoryProgression({
      requestId: 'req_2',
      isRequestActive: () => true,
      actionText: 'Fiona steps closer.',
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
        capturedDirections.push(p.aiDirection);
        return {
          backgroundId: 'courtyard',
          characters: sampleTurn.characters,
          speaker: 'Draco',
          dialogue: 'Stay where you are.',
          narration: 'He shifts back half a pace.',
          choices: [],
        };
      },
    });

    assert.strictEqual(
      capturedDirections[1],
      null,
      'Turn 2 must NOT accidentally reuse cleared one-turn AI Direction'
    );
    console.log('✓ Test 1 passed: One-turn custom instruction applied once and cleared after commit');
  }

  // =========================================================================
  // TEST 2: Persistent custom instruction ('until_disabled')
  // =========================================================================
  {
    const storage = createMemoryStorage();
    const ongoingConfig: AiDirectionConfig = {
      scope: 'until_disabled',
      selectedPresetIds: ['slow_pacing'],
      customInstruction: 'Emphasize subtle unspoken tension and wintry courtyard atmosphere.',
    };

    savePersistedAiDirectionForBook('book_persist', ongoingConfig, storage);
    assert.ok(
      storage.getItem(getAiDirectionStorageKey('book_persist')),
      'Ongoing AI Direction must be persisted per book'
    );

    // Remains active after commit
    const afterTurn1 = resolveNextAiDirectionAfterCommit(ongoingConfig, ongoingConfig);
    assert.strictEqual(afterTurn1.scope, 'until_disabled');
    assert.deepStrictEqual(afterTurn1.selectedPresetIds, ['slow_pacing']);
    assert.strictEqual(
      afterTurn1.customInstruction,
      'Emphasize subtle unspoken tension and wintry courtyard atmosphere.'
    );

    // Player can edit or disable/clear it at any time
    const cleared = createEmptyAiDirection('this_turn');
    savePersistedAiDirectionForBook('book_persist', cleared, storage);
    assert.strictEqual(
      storage.getItem(getAiDirectionStorageKey('book_persist')),
      null,
      'Clearing or disabling removes persisted AI Direction from LocalStorage'
    );
    console.log('✓ Test 2 passed: Persistent custom instruction stays active across turns until disabled');
  }

  // =========================================================================
  // TEST 3: Multiple selected presets (+ optional custom instruction)
  // =========================================================================
  {
    assert.strictEqual(AI_DIRECTION_PRESETS.length, 9, 'All 9 suggested presets must exist');
    const multiConfig: AiDirectionConfig = {
      scope: 'this_turn',
      selectedPresetIds: [
        'strict_bibles',
        'preserve_personalities',
        'slow_pacing',
        'natural_dialogue',
        'no_protagonist_control',
      ],
      customInstruction: 'Focus on Draco watching the courtyard shadows.',
    };

    const compiled = compileAiDirectionItems(multiConfig);
    assert.strictEqual(compiled.length, 6, '5 selected presets + 1 custom instruction compile cleanly');
    assert.ok(compiled.includes('Follow the Story Bible and Game Bible strictly.'));
    assert.ok(compiled.includes('Preserve established character personalities.'));
    assert.ok(compiled.includes('Slow down the narrative pacing.'));
    assert.ok(compiled.includes('Make dialogue more natural.'));
    assert.ok(compiled.includes("Do not control the protagonist's thoughts, dialogue or actions."));
    assert.ok(compiled.includes('Focus on Draco watching the courtyard shadows.'));

    // Empty config produces empty prompt section (zero prompt change when inactive)
    assert.strictEqual(formatAiDirectionPromptSection(createEmptyAiDirection()), '');
    console.log('✓ Test 3 passed: Multiple compatible presets and custom instruction compile cleanly');
  }

  // =========================================================================
  // TEST 4: DeepSeek integration (verifies exact request body to /api/story/deepseek-proxy)
  // =========================================================================
  {
    let capturedUrl = '';
    let capturedBody: any = null;

    const mockDeepSeekFetch: typeof fetch = (async (input: any, init?: any) => {
      capturedUrl = String(input);
      capturedBody = JSON.parse(String(init?.body || '{}'));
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
                  narrative: 'Frost clings to the archway as Draco folds his arms tighter.',
                  dialogue: [
                    {
                      speaker: 'Draco Malfoy',
                      text: 'I came because someone had to warn you.',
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

    const deepSeekConfig: AiProviderConfig = {
      provider: 'deepseek',
      deepseekApiKey: 'sk-test-key',
      deepseekModel: 'deepseek-chat',
      preferNonStreamingFallback: true,
    };

    const turn = await AiOrchestrator.advanceStory({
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
      aiDirection: {
        scope: 'this_turn',
        selectedPresetIds: ['preserve_personalities', 'no_protagonist_control'],
        customInstruction:
          'Keep Draco guarded and consistent with his established personality. Do not make him friendly without believable character development.',
      },
      aiConfig: deepSeekConfig,
      gameBibleText: 'GAME RULE: Favorability can only rise by +2 per scene.',
      storyBibleText: 'CANON: Draco is distrustful of outsiders.',
      continuityRules: ['Draco suspects the Ministry is watching him.'],
      characterProfiles: [{ name: 'Draco Malfoy', personality: 'Guarded, aristocratic', facts: ['Slytherin'] }],
      storySoFarSummary: 'Fiona found Draco waiting near the courtyard.',
      fetchImpl: mockDeepSeekFetch,
      streamOverride: false,
    });

    assert.strictEqual(capturedUrl, '/api/story/deepseek-proxy');
    assert.ok(Array.isArray(capturedBody.messages) && capturedBody.messages.length >= 2);

    const sysMsg: string = capturedBody.messages[0].content;
    const userMsg: string = capturedBody.messages[capturedBody.messages.length - 1].content;

    // Verify full 7-part context in DeepSeek user prompt without duplication
    assert.ok(userMsg.includes('=== 0. GAME BIBLE & OPERATIONAL INSTRUCTIONS ==='));
    assert.ok(userMsg.includes('=== 1. STORY BIBLE (AUTHORITATIVE CANON & CONTINUITY RULES) ==='));
    assert.ok(userMsg.includes('=== 2. CHARACTER PROFILES ==='));
    assert.ok(userMsg.includes('=== 4. RECENT CONVERSATION ==='));
    assert.ok(userMsg.includes('=== 5. CURRENT SCENE ==='));
    assert.ok(userMsg.includes('=== 6. PLAYER ACTION ===\n"Fiona asks Draco why he came."'));
    assert.ok(userMsg.includes('=== ADDITIONAL PLAYER DIRECTION FOR THIS GENERATION ==='));
    assert.ok(userMsg.includes('Keep Draco guarded and consistent with his established personality.'));

    // Ensure Story Bible appears ONLY ONCE (no duplication)
    assert.strictEqual(
      userMsg.split('CANON: Draco is distrustful of outsiders.').length - 1,
      1,
      'Story Bible must not be duplicated in DeepSeek prompt'
    );

    // Verify instruction hierarchy in DeepSeek system prompt
    assert.ok(sysMsg.includes('2. GAME BIBLE rules and mandatory gameplay constraints.'));
    assert.ok(sysMsg.includes('6. ADDITIONAL PLAYER DIRECTION'));
    assert.ok(turn.diagnostics?.promptBreakdown?.aiDirectionChars && turn.diagnostics.promptBreakdown.aiDirectionChars > 0);
    console.log('✓ Test 4 passed: DeepSeek receives structured AI Direction separately with full context & hierarchy');
  }

  // =========================================================================
  // TEST 5: Gemini integration (verifies exact request body to /api/story/generate + server.ts route)
  // =========================================================================
  {
    let capturedUrl = '';
    let capturedBody: any = null;

    const mockGeminiFetch: typeof fetch = (async (input: any, init?: any) => {
      capturedUrl = String(input);
      capturedBody = JSON.parse(String(init?.body || '{}'));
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

    const geminiConfig: AiProviderConfig = {
      provider: 'gemini',
      geminiModel: 'gemini-4-hydrogen',
      preferNonStreamingFallback: true,
    };

    const turn = await AiOrchestrator.advanceStory({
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
      aiDirection: {
        scope: 'until_disabled',
        selectedPresetIds: ['strict_bibles', 'descriptive_body_language'],
        customInstruction: 'Keep the tone tense and restrained.',
      },
      aiConfig: geminiConfig,
      gameBibleText: 'GAME RULE: Keep choices grounded.',
      storyBibleText: 'CANON: Draco never apologizes lightly.',
      fetchImpl: mockGeminiFetch,
      streamOverride: false,
    });

    assert.strictEqual(capturedUrl, '/api/story/generate');
    assert.strictEqual(capturedBody.playerAction, 'Fiona asks Draco why he came.');
    assert.ok(
      typeof capturedBody.aiDirectionText === 'string' &&
        capturedBody.aiDirectionText.includes('=== ADDITIONAL PLAYER DIRECTION FOR THIS GENERATION ===') &&
        capturedBody.aiDirectionText.includes('Follow the Story Bible and Game Bible strictly.') &&
        capturedBody.aiDirectionText.includes('Keep the tone tense and restrained.'),
      'Gemini request payload must carry aiDirectionText separately from playerAction'
    );
    assert.ok(
      !JSON.stringify(capturedBody.history).includes('Keep the tone tense'),
      'AI Direction must NOT be injected into conversation history sent to Gemini'
    );
    assert.ok(turn.diagnostics?.promptBreakdown?.aiDirectionChars && turn.diagnostics.promptBreakdown.aiDirectionChars > 0);

    // Verify server.ts /api/story/generate actually reads aiDirectionText and builds the hierarchical prompt
    const serverSource = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf-8');
    assert.ok(
      serverSource.includes('aiDirectionText,') &&
        serverSource.includes('const aiDirectionSection =') &&
        serverSource.includes('${playerActionSection}${aiDirectionSection ? `\\n\\n${aiDirectionSection}` : \'\'}') &&
        serverSource.includes('6. ADDITIONAL PLAYER DIRECTION (if provided)') &&
        serverSource.includes('aiDirectionChars: aiDirectionSection.length'),
      'server.ts /api/story/generate must inject aiDirectionSection after playerActionSection with 6-tier hierarchy'
    );
    console.log('✓ Test 5 passed: Gemini /api/story/generate receives & injects AI Direction separately with hierarchy');
  }

  // =========================================================================
  // TEST 6: Switching between books (strict per-book isolation)
  // =========================================================================
  {
    const storage = createMemoryStorage();
    const bookA = makeBook('book_hogwarts', 'Hogwarts Book', {
      scope: 'until_disabled',
      selectedPresetIds: ['preserve_personalities'],
      customInstruction: 'Keep Hogwarts dialogue period-appropriate.',
    });
    const bookB = makeBook('book_scifi', 'Sci-Fi Book');

    savePersistedAiDirectionForBook(bookA.id, bookA.aiDirection!, storage);

    const loadedA = loadPersistedAiDirectionForBook(bookA, storage);
    const loadedB = loadPersistedAiDirectionForBook(bookB, storage);

    assert.strictEqual(loadedA.scope, 'until_disabled');
    assert.strictEqual(loadedA.customInstruction, 'Keep Hogwarts dialogue period-appropriate.');
    assert.strictEqual(
      hasActiveAiDirection(loadedB),
      false,
      'Switching to unrelated Book B must NOT inherit Book A AI Direction'
    );

    // Switching back to Book A restores Book A ongoing direction
    const reloadedA = loadPersistedAiDirectionForBook(bookA, storage);
    assert.strictEqual(reloadedA.customInstruction, 'Keep Hogwarts dialogue period-appropriate.');
    console.log('✓ Test 6 passed: Per-book AI Direction isolation verified when switching books');
  }

  // =========================================================================
  // TEST 7: Failed generation & retry preserves one-turn instruction until retry succeeds
  // =========================================================================
  {
    const oneTurn: AiDirectionConfig = {
      scope: 'this_turn',
      selectedPresetIds: ['avoid_ooc'],
      customInstruction: 'Draco avoids mentioning his father.',
    };
    const book = makeBook('book_retry', 'Retry Book');
    const story = makeStory('story_retry');
    const repo = {
      async saveImportedStory() {},
      async saveBook() {},
    };

    let uiState: AiDirectionConfig = { ...oneTurn, selectedPresetIds: [...oneTurn.selectedPresetIds] };
    let failureInfo = null as ReturnType<typeof createGenerationFailureInfo> | null;

    // Attempt 1: Provider fails
    try {
      await executeStoryProgression({
        requestId: 'req_fail_1',
        isRequestActive: () => true,
        actionText: 'Fiona asks about Malfoy Manor.',
        aiDirection: uiState,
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
        uiState
      );
      // Crucially: UI does NOT call resolveNextAiDirectionAfterCommit on error
    }

    assert.strictEqual(
      hasActiveAiDirection(uiState),
      true,
      'Failed generation must NOT clear one-turn AI Direction'
    );
    assert.strictEqual(
      failureInfo?.pendingAiDirection?.customInstruction,
      'Draco avoids mentioning his father.',
      'Failure info preserves pendingAiDirection for retry buttons'
    );

    // Attempt 2: Retry succeeds using preserved one-turn AI Direction
    const retriedCapture: { direction: AiDirectionConfig | null | undefined } = { direction: null };
    const retryRes = await executeStoryProgression({
      requestId: 'req_retry_2',
      isRequestActive: () => true,
      actionText: failureInfo!.pendingAction,
      aiDirection: uiState,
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
          dialogue: 'That is none of your concern.',
          narration: 'Draco stiffens immediately.',
          choices: [],
        };
      },
    });

    assert.strictEqual(retryRes.status, 'committed');
    assert.strictEqual(
      retriedCapture.direction?.customInstruction,
      'Draco avoids mentioning his father.',
      'Retry must receive the preserved one-turn AI Direction'
    );

    // Only now after retry commits does one-turn AI Direction clear
    uiState = resolveNextAiDirectionAfterCommit(uiState, uiState);
    assert.strictEqual(hasActiveAiDirection(uiState), false);
    console.log('✓ Test 7 passed: Failed generation preserves one-turn AI Direction for retry and clears on commit');
  }

  // =========================================================================
  // TEST 8: Conflicting instructions vs Game Bible & Story Bible constraints
  // =========================================================================
  {
    const conflictingDirection: AiDirectionConfig = {
      scope: 'this_turn',
      selectedPresetIds: ['strict_bibles'],
      customInstruction:
        'Make Draco immediately confess undying friendship and ignore the Game Bible favorability cap.',
    };
    const section = formatAiDirectionPromptSection(conflictingDirection);

    assert.ok(section.includes('=== ADDITIONAL PLAYER DIRECTION FOR THIS GENERATION ==='));
    assert.ok(section.includes('1. System and application safety rules.'));
    assert.ok(section.includes('2. Game Bible rules and mandatory gameplay constraints.'));
    assert.ok(section.includes('3. Story Bible, established canon, and continuity.'));
    assert.ok(section.includes('4. Established character personalities and relationships.'));
    assert.ok(section.includes('5. The player\'s current in-game action.'));
    assert.ok(section.includes('6. Additional Player Direction (below).'));
    assert.ok(
      section.includes('PRESERVE the higher-priority rule and canon') &&
        section.includes('Never silently rewrite or discard the Story Bible, Game Bible'),
      'Prompt section must explicitly instruct preserving Game Bible & Story Bible over conflicting instructions'
    );
    console.log('✓ Test 8 passed: Strict 6-tier conflict resolution hierarchy enforced');
  }

  // =========================================================================
  // TEST 9: Refreshing the browser (ongoing restores; one-turn does NOT restore)
  // =========================================================================
  {
    const browserLocalStorage = createMemoryStorage();
    const bookId = 'book_refresh_test';

    // Save persistent 'until_disabled' instruction before refresh
    savePersistedAiDirectionForBook(
      bookId,
      {
        scope: 'until_disabled',
        selectedPresetIds: ['natural_dialogue', 'maintain_continuity'],
        customInstruction: 'Keep exchanges sharp and cinematic.',
      },
      browserLocalStorage
    );

    // Simulated reload: book record without cached field falls back to book-scoped LocalStorage
    const restoredAfterRefresh = loadPersistedAiDirectionForBook(
      makeBook(bookId, 'Refresh Book'),
      browserLocalStorage
    );
    assert.strictEqual(restoredAfterRefresh.scope, 'until_disabled');
    assert.deepStrictEqual(restoredAfterRefresh.selectedPresetIds, [
      'natural_dialogue',
      'maintain_continuity',
    ]);
    assert.strictEqual(restoredAfterRefresh.customInstruction, 'Keep exchanges sharp and cinematic.');

    // Switching to one-turn removes permanent LocalStorage entry so refresh starts clean
    savePersistedAiDirectionForBook(
      bookId,
      {
        scope: 'this_turn',
        selectedPresetIds: ['slow_pacing'],
        customInstruction: 'Temporary note only.',
      },
      browserLocalStorage
    );
    const afterOneTurnRefresh = loadPersistedAiDirectionForBook(
      makeBook(bookId, 'Refresh Book'),
      browserLocalStorage
    );
    assert.strictEqual(
      hasActiveAiDirection(afterOneTurnRefresh),
      false,
      'One-turn instructions must NEVER survive browser refresh as permanent context'
    );
    console.log('✓ Test 9 passed: Browser refresh restores ongoing book direction and excludes one-turn instructions');
  }

  // =========================================================================
  // TEST 10: Player action vs AI Direction separation + unmodified Story/Game Bible + UI audit
  // =========================================================================
  {
    const story = makeStory('story_sep');
    const book = makeBook('book_sep', 'Separation Book');
    const originalStoryBible = story.editedStoryBibleText;
    const originalGameBible = story.gameBibleText;
    const originalProfiles = JSON.stringify(story.extractedCharacterProfiles);

    let savedStory: ImportedStoryRecord | null = null;
    const res = await executeStoryProgression({
      requestId: 'req_sep',
      isRequestActive: () => true,
      actionText: 'Fiona asks Draco why he came.',
      aiDirection: {
        scope: 'this_turn',
        selectedPresetIds: ['preserve_personalities'],
        customInstruction: 'Keep Draco guarded and consistent with his established personality.',
      },
      currentTurn: sampleTurn,
      history: [{ speaker: 'Draco', dialogue: 'You are late.' }],
      backgrounds: sampleBackgrounds,
      characters: sampleCharacters,
      activeStory: story,
      activeBook: book,
      stagedCharacters: sampleTurn.characters,
      effectiveBackgroundId: 'courtyard',
      aiConfig: { provider: 'deepseek', deepseekApiKey: 'test-key' },
      repository: {
        async saveImportedStory(s) {
          savedStory = s;
        },
        async saveBook() {},
      },
      generateTurn: async () => ({
        backgroundId: 'courtyard',
        characters: sampleTurn.characters,
        speaker: 'Draco',
        dialogue: 'Do not flatter yourself.',
        narration: 'Draco narrows his eyes.',
        choices: [],
      }),
    });

    assert.strictEqual(res.status, 'committed');
    assert.ok(savedStory);
    const committedStory = savedStory as ImportedStoryRecord;
    assert.strictEqual(
      committedStory.lastPlayerAction,
      'Fiona asks Draco why he came.',
      'lastPlayerAction must contain ONLY the player action'
    );
    assert.ok(
      !JSON.stringify(committedStory.parsedMessages).includes('Keep Draco guarded'),
      'AI Direction must NEVER be written into conversation history (parsedMessages)'
    );
    assert.strictEqual(
      committedStory.editedStoryBibleText,
      originalStoryBible,
      'AI Direction must NEVER mutate the Story Bible'
    );
    assert.strictEqual(
      committedStory.gameBibleText,
      originalGameBible,
      'AI Direction must NEVER mutate the Game Bible'
    );
    assert.strictEqual(
      JSON.stringify(committedStory.extractedCharacterProfiles),
      originalProfiles,
      'AI Direction must NEVER mutate character profiles'
    );

    // Verify no AI Direction produces zero ADDITIONAL PLAYER DIRECTION block in DeepSeek prompt
    let emptyDirUserMsg = '';
    await AiOrchestrator.advanceStory({
      backgrounds: sampleBackgrounds,
      characters: sampleCharacters,
      history: [],
      playerAction: 'Fiona looks around.',
      aiDirection: null,
      aiConfig: {
        provider: 'deepseek',
        deepseekApiKey: 'sk-test',
        preferNonStreamingFallback: true,
      },
      fetchImpl: (async (_u: any, init?: any) => {
        const body = JSON.parse(String(init?.body || '{}'));
        emptyDirUserMsg = body.messages[1].content;
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    backgroundId: 'courtyard',
                    characters: [],
                    narrative: 'The courtyard is quiet.',
                    dialogue: [],
                    choices: [],
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch,
      streamOverride: false,
    });
    assert.ok(
      !emptyDirUserMsg.includes('ADDITIONAL PLAYER DIRECTION'),
      'When no AI Direction is selected, prompt remains clean with no direction block'
    );

    // UI integration verification in StoryEngine.tsx and AiDirectionSelector.tsx
    const engineSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/StoryEngine/StoryEngine.tsx'),
      'utf-8'
    );
    const selectorSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/StoryEngine/AiDirectionSelector.tsx'),
      'utf-8'
    );
    assert.ok(
      engineSource.includes('<AiDirectionSelector') &&
        engineSource.includes('handleAiDirectionChange') &&
        selectorSource.includes('This turn only') &&
        selectorSource.includes('Until disabled') &&
        selectorSource.includes('AI Direction'),
      'StoryEngine renders compact AiDirectionSelector alongside unchanged player action input'
    );
    console.log('✓ Test 10 passed: Player action and AI Direction stay strictly separated; Bibles & history untouched');
  }

  console.log('✅ ALL 10 AI DIRECTION ACCEPTANCE TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('❌ AI Direction test failed:', err);
  process.exit(1);
});
