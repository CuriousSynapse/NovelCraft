import {
  buildHistoryFromMessages,
  buildRollingContinuitySummary,
  executeStoryProgression,
  restoreTurnStateFromStory,
} from '../src/services/storyProgressionController';
import {
  ensureStoryMemoryInitialized,
  mergeTurnMemoryUpdates,
  retrieveRelevantMemoryForPrompt,
} from '../src/services/storyMemoryService';
import {
  AiProviderConfig,
  BackgroundAsset,
  BookRecord,
  CharacterAsset,
  ImportedMessage,
  ImportedStoryRecord,
  StoryTurn,
} from '../src/types/vn';

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`❌ Assertion Failed: ${message}`);
    process.exit(1);
  }
}

class InMemoryRepo {
  public stories = new Map<string, ImportedStoryRecord>();
  public books = new Map<string, BookRecord>();
  public storySaves = 0;

  async saveImportedStory(story: ImportedStoryRecord) {
    this.storySaves++;
    this.stories.set(story.id, JSON.parse(JSON.stringify(story)));
  }

  async saveBook(book: BookRecord) {
    this.books.set(book.id, JSON.parse(JSON.stringify(book)));
  }

  async getImportedStory(id: string) {
    const s = this.stories.get(id);
    return s ? JSON.parse(JSON.stringify(s)) : null;
  }

  async getBook(id: string) {
    const b = this.books.get(id);
    return b ? JSON.parse(JSON.stringify(b)) : null;
  }
}

function makeDeepSeekJsonResponse(payloadObj: Record<string, any>): Response {
  const normalized = {
    id: `chatcmpl_${Math.random().toString(36).slice(2, 8)}`,
    backgroundId: payloadObj.backgroundId,
    characters: payloadObj.characters || [],
    narrative: payloadObj.narration || payloadObj.narrative || '',
    dialogue: payloadObj.dialogue
      ? [
          {
            speaker: payloadObj.speaker || 'Speaker',
            text: payloadObj.dialogue,
          },
        ]
      : [],
    choices: payloadObj.choices || [],
    ...(payloadObj.memoryUpdates ? { memoryUpdates: payloadObj.memoryUpdates } : {}),
  };
  return new Response(JSON.stringify(normalized), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

const backgrounds: BackgroundAsset[] = [
  {
    id: 'courtyard',
    name: 'Castle Courtyard',
    blobId: 'bg_courtyard',
    tags: [],
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/png',
    fileSize: 100,
    updatedAt: 1,
  },
  {
    id: 'library',
    name: 'Hogwarts Library',
    blobId: 'bg_library',
    tags: [],
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/png',
    fileSize: 100,
    updatedAt: 1,
  },
  {
    id: 'starship_bridge',
    name: 'Starship Bridge',
    blobId: 'bg_bridge',
    tags: [],
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/png',
    fileSize: 100,
    updatedAt: 1,
  },
];

const characters: CharacterAsset[] = [
  {
    id: 'fiona',
    name: 'Fiona',
    aliases: ['Fiona Evans'],
    role: 'Protagonist',
    expressions: {
      neutral: { expression: 'neutral', blobId: 'b_fn', label: 'Neutral', mimeType: 'image/png', updatedAt: 1 },
    },
    defaultExpression: 'neutral',
    defaultScale: 1,
    defaultPosition: 'left',
    updatedAt: 1,
  },
  {
    id: 'blaise',
    name: 'Blaise Zabini',
    aliases: ['Blaise'],
    expressions: {
      neutral: { expression: 'neutral', blobId: 'b_bn', label: 'Neutral', mimeType: 'image/png', updatedAt: 1 },
    },
    defaultExpression: 'neutral',
    defaultScale: 1,
    defaultPosition: 'right',
    updatedAt: 1,
  },
  {
    id: 'draco',
    name: 'Draco Malfoy',
    aliases: ['Draco', 'Malfoy'],
    expressions: {
      neutral: { expression: 'neutral', blobId: 'b_dn', label: 'Neutral', mimeType: 'image/png', updatedAt: 1 },
    },
    defaultExpression: 'neutral',
    defaultScale: 1,
    defaultPosition: 'right',
    updatedAt: 1,
  },
];

const deepSeekConfig: AiProviderConfig = {
  provider: 'deepseek',
  deepseekApiKey: 'sk-test-secret-memory-suite-98765',
  deepseekModel: 'deepseek-chat',
  narrativeMode: 'novel_roleplay',
  preferNonStreamingFallback: true,
};

function makeBookAStory(): ImportedStoryRecord {
  return {
    id: 'story_book_a',
    title: 'Chronicle of Secrets (Book A)',
    createdAt: 1000,
    updatedAt: 1000,
    transcriptFileName: 'book_a.json',
    originalTranscriptJson: '[]',
    parsedMessages: [
      {
        id: 'm0',
        role: 'assistant',
        speaker: 'Blaise Zabini',
        content: 'What do you want from me, Fiona?',
        narrative: 'Blaise Zabini lowers his voice beside the stone colonnade.',
        classification: 'dialogue',
        timestamp: 1000,
        turnId: 'turn_0',
      },
    ],
    hasStoryBible: true,
    originalStoryBibleText: 'Book A Canon: Preserve deals, secrets, and character knowledge.',
    editedStoryBibleText: 'Book A Canon: Preserve deals, secrets, and character knowledge.',
    editableSummary: 'Fiona meets Blaise in the courtyard.',
    extractedContinuityRules: ['Keep agreements and secrets accurate.'],
    extractedCharacterProfiles: [],
    detectedCharacters: ['Fiona', 'Blaise Zabini', 'Draco Malfoy'],
    potentialConflicts: [],
    playerCharacterProfile: {
      name: 'Fiona',
      creationMethod: 'text_file',
      sourceFileName: 'fiona.txt',
      rawProfileText: 'Name: Fiona',
      attributes: { Name: 'Fiona' },
      confirmedAt: 1000,
    },
    continuationPoint: {
      lastSpeaker: 'Blaise Zabini',
      lastDialogue: 'What do you want from me, Fiona?',
      narration: 'Blaise Zabini lowers his voice beside the stone colonnade.',
      backgroundId: 'courtyard',
      characters: [
        { characterId: 'fiona', expression: 'neutral', position: 'left', isSpeaking: false },
        { characterId: 'blaise', expression: 'neutral', position: 'right', isSpeaking: true },
      ],
      choices: [],
    },
  };
}

function makeBookA(): BookRecord {
  return {
    id: 'book_a',
    title: 'Book A',
    description: 'Academy intrigue',
    genre: 'Drama',
    universe: 'Magic',
    status: 'in_progress',
    createdAt: 1000,
    updatedAt: 1000,
    lastPlayedAt: 1000,
    activeStoryId: 'story_book_a',
    characterIds: ['fiona', 'blaise', 'draco'],
    backgroundIds: ['courtyard', 'library'],
  };
}

async function runTests() {
  console.log('--- Running Story Memory & Continuity Architecture Tests (1 - 10) ---\n');

  const repo = new InMemoryRepo();
  let storyA = makeBookAStory();
  let bookA = makeBookA();
  await repo.saveImportedStory(storyA);
  await repo.saveBook(bookA);

  let currentTurn = restoreTurnStateFromStory(storyA, backgrounds).turn;
  let history = buildHistoryFromMessages(storyA.parsedMessages, 40);

  // =========================================================================
  // 1. Fiona and Blaise PROPOSE an agreement -> stored as 'proposed', NOT 'active'
  // =========================================================================
  const turn1Res = await executeStoryProgression({
    requestId: 'req_1',
    playerActionId: 'act_1',
    isRequestActive: () => true,
    actionText: '"If I distract Filch tonight, will you give me the restricted key?"',
    currentTurn,
    history,
    backgrounds,
    characters,
    activeStory: storyA,
    activeBook: bookA,
    stagedCharacters: currentTurn.characters,
    effectiveBackgroundId: 'courtyard',
    aiConfig: deepSeekConfig,
    playerCharacterProfile: storyA.playerCharacterProfile,
    repository: repo as any,
    fetchImpl: async () =>
      makeDeepSeekJsonResponse({
        backgroundId: 'courtyard',
        narration: 'Blaise Zabini studies Fiona carefully before answering.',
        speaker: 'Blaise Zabini',
        dialogue: 'An intriguing offer, Fiona. Let me weigh the risk before I agree to anything.',
        characters: [
          { characterId: 'fiona', expression: 'neutral', position: 'left', isSpeaking: false },
          { characterId: 'blaise', expression: 'neutral', position: 'right', isSpeaking: true },
        ],
        choices: [],
        memoryUpdates: {
          agreements: [
            {
              status: 'proposed',
              proposer: 'Fiona',
              participants: ['Fiona', 'Blaise Zabini'],
              summary: 'Fiona distracts Filch tonight in exchange for the restricted key from Blaise.',
              conditions: ['Must occur after curfew without exposing Blaise'],
              obligations: ['Fiona must distract Filch; Blaise would hand over restricted key if accepted'],
              reason: 'Fiona proposed the bargain; Blaise has not yet accepted.',
            },
          ],
          facts: [
            {
              category: 'secret',
              summary: 'Fiona is seeking the restricted key behind the scenes tonight.',
              knownBy: ['Fiona', 'Blaise Zabini'],
              doNotRequestion: true,
            },
          ],
        },
      }),
  });

  if (turn1Res.status !== 'committed' || !turn1Res.updatedStory || !turn1Res.updatedBook) {
    assert(false, 'Turn 1 must commit');
    return;
  }
  storyA = turn1Res.updatedStory;
  bookA = turn1Res.updatedBook;
  currentTurn = turn1Res.nextTurn;
  history = turn1Res.nextHistory;

  const agreementsAfterTurn1 = storyA.storyMemory?.agreements || [];
  assert(agreementsAfterTurn1.length === 1, 'Expected 1 agreement stored after proposal turn');
  assert(
    agreementsAfterTurn1[0].status === 'proposed',
    `Proposal must be stored with status="proposed", got "${agreementsAfterTurn1[0].status}"`
  );
  console.log('✓ Test 1 passed: Agreement proposal stored as "proposed" (not prematurely "active").');

  // =========================================================================
  // 2. Blaise EXPLICITLY ACCEPTS -> status transitions to 'active', preserving history
  // =========================================================================
  const turn2Res = await executeStoryProgression({
    requestId: 'req_2',
    playerActionId: 'act_2',
    isRequestActive: () => true,
    actionText: '"I guarantee nobody will trace it back to you. Deal?"',
    currentTurn,
    history,
    backgrounds,
    characters,
    activeStory: storyA,
    activeBook: bookA,
    stagedCharacters: currentTurn.characters,
    effectiveBackgroundId: 'courtyard',
    aiConfig: deepSeekConfig,
    playerCharacterProfile: storyA.playerCharacterProfile,
    repository: repo as any,
    fetchImpl: async () =>
      makeDeepSeekJsonResponse({
        backgroundId: 'courtyard',
        narration: 'Blaise Zabini extends his hand in quiet confirmation.',
        speaker: 'Blaise Zabini',
        dialogue: 'Very well. We have a deal. Draw Filch away at midnight and the restricted key is yours.',
        characters: [
          { characterId: 'fiona', expression: 'neutral', position: 'left', isSpeaking: false },
          { characterId: 'blaise', expression: 'neutral', position: 'right', isSpeaking: true },
        ],
        choices: [],
        memoryUpdates: {
          agreements: [
            {
              status: 'active',
              accepter: 'Blaise Zabini',
              participants: ['Fiona', 'Blaise Zabini'],
              summary: 'Fiona distracts Filch tonight in exchange for the restricted key from Blaise.',
              conditions: ['Must occur at midnight without exposing Blaise'],
              obligations: ['Fiona owes midnight distraction; Blaise owes the restricted key'],
              reason: 'Blaise explicitly accepted the deal.',
            },
          ],
          relationships: [
            {
              participants: ['Fiona', 'Blaise Zabini'],
              type: 'alliance',
              summary: 'Entered a secret mutual favor pact over the restricted key.',
              impact: 'Tentative covert cooperation',
            },
          ],
        },
      }),
  });

  if (turn2Res.status !== 'committed' || !turn2Res.updatedStory || !turn2Res.updatedBook) {
    assert(false, 'Turn 2 must commit');
    return;
  }
  storyA = turn2Res.updatedStory;
  bookA = turn2Res.updatedBook;
  currentTurn = turn2Res.nextTurn;
  history = turn2Res.nextHistory;

  const activeAgreement = (storyA.storyMemory?.agreements || [])[0];
  assert(
    activeAgreement.status === 'active',
    `Expected agreement status to transition to "active", got "${activeAgreement.status}"`
  );
  assert(
    activeAgreement.statusHistory.length >= 2 &&
      activeAgreement.statusHistory[0].status === 'proposed' &&
      activeAgreement.statusHistory[1].status === 'active',
    'Expected agreement statusHistory to preserve proposed -> active transitions'
  );
  assert(
    activeAgreement.sourceTurnIds.length >= 2,
    'Expected sourceTurnIds to retain both proposal and acceptance turn references'
  );
  console.log('✓ Test 2 passed: Explicit acceptance transitions deal to "active" with full statusHistory & sourceTurnIds.');

  // =========================================================================
  // 3. 42 unrelated conversation turns happen (pushing agreement out of active window)
  // =========================================================================
  const fillerMessages: ImportedMessage[] = [];
  for (let i = 1; i <= 42; i++) {
    fillerMessages.push({
      id: `filler_u_${i}`,
      role: 'user',
      speaker: 'Player',
      content: `Fiona attends Transfiguration lecture ${i} and reviews parchment notes.`,
      classification: 'action',
      timestamp: 2000 + i * 2,
      turnId: `filler_t_${i}`,
    });
    fillerMessages.push({
      id: `filler_a_${i}`,
      role: 'assistant',
      speaker: 'Narrator',
      content: '',
      narrative: `Professor McGonagall demonstrates spellwork exercise ${i} across the classroom desks.`,
      classification: 'narration',
      timestamp: 2000 + i * 2 + 1,
      turnId: `filler_t_${i}`,
    });
  }
  storyA = {
    ...storyA,
    parsedMessages: [...(storyA.parsedMessages || []), ...fillerMessages],
    rollingSummary: buildRollingContinuitySummary(
      [...(storyA.parsedMessages || []), ...fillerMessages],
      32,
      storyA.rollingSummary
    ),
    updatedAt: 5000,
  };
  await repo.saveImportedStory(storyA);
  history = buildHistoryFromMessages(storyA.parsedMessages, 40);

  assert(
    (storyA.storyMemory?.agreements || []).some(
      (a) => a.status === 'active' && a.summary.includes('restricted key')
    ),
    'Agreement must persist in storyMemory after 42+ unrelated turns'
  );
  assert(
    Boolean(storyA.rollingSummary?.toLowerCase().includes('restricted key')),
    'Rolling continuity summary should prioritize high-signal deal/Q&A lines outside the recent window'
  );
  console.log('✓ Test 3 passed: Deal persists across 42+ unrelated turns beyond recent turn window.');

  // =========================================================================
  // 4. Blaise appears in a later scene -> inspect DeepSeek request payload
  // =========================================================================
  let capturedBlaisePayload: any = null;
  let capturedDebugPayload: Record<string, unknown> | null = null;
  const blaiseSceneTurn: StoryTurn = {
    ...currentTurn,
    backgroundId: 'library',
    characters: [
      { characterId: 'fiona', expression: 'neutral', position: 'left', isSpeaking: false },
      { characterId: 'blaise', expression: 'neutral', position: 'right', isSpeaking: true },
    ],
  };

  const turn3Res = await executeStoryProgression({
    requestId: 'req_3',
    playerActionId: 'act_3',
    isRequestActive: () => true,
    actionText: '"About tonight, Blaise — are we still on?"',
    currentTurn: blaiseSceneTurn,
    history,
    backgrounds,
    characters,
    activeStory: storyA,
    activeBook: bookA,
    stagedCharacters: blaiseSceneTurn.characters,
    effectiveBackgroundId: 'library',
    aiConfig: deepSeekConfig,
    playerCharacterProfile: storyA.playerCharacterProfile,
    repository: repo as any,
    onDebugRequestPayload: (dbg) => {
      capturedDebugPayload = dbg;
    },
    fetchImpl: async (_url, init) => {
      capturedBlaisePayload = JSON.parse(String(init?.body || '{}'));
      return makeDeepSeekJsonResponse({
        backgroundId: 'library',
        narration: 'Blaise Zabini taps the pocket inside his cloak knowingly.',
        speaker: 'Blaise Zabini',
        dialogue: 'Midnight stands. Distract Filch on the third floor and the restricted key is yours.',
        characters: blaiseSceneTurn.characters,
        choices: [],
      });
    },
  });

  if (turn3Res.status !== 'committed' || !turn3Res.updatedStory || !turn3Res.updatedBook) {
    assert(false, 'Turn 3 must commit');
    return;
  }
  assert(Boolean(capturedBlaisePayload), 'DeepSeek request payload must be captured');
  const serializedBlaiseMessages = JSON.stringify(capturedBlaisePayload.messages || []);
  assert(
    serializedBlaiseMessages.includes('[ACTIVE]') &&
      serializedBlaiseMessages.includes('restricted key') &&
      serializedBlaiseMessages.includes('KNOWS & REMEMBERS'),
    'DeepSeek prompt for Blaise scene must include [ACTIVE] agreement and Blaise knowledge ledger'
  );
  assert(
    serializedBlaiseMessages.includes('memoryUpdates'),
    'DeepSeek system prompt must include memoryUpdates JSON extraction instructions'
  );
  assert(
    !JSON.stringify(capturedDebugPayload || {}).includes(deepSeekConfig.deepseekApiKey!),
    'Debug payload must never leak the raw DeepSeek API key'
  );
  assert(
    Boolean((turn3Res.nextTurn.diagnostics?.retrievedMemoryCount || 0) >= 1),
    'Turn diagnostics must report retrievedMemoryCount'
  );
  storyA = turn3Res.updatedStory;
  bookA = turn3Res.updatedBook;
  currentTurn = turn3Res.nextTurn;
  history = turn3Res.nextHistory;
  console.log('✓ Test 4 passed: DeepSeek payload injects [ACTIVE] deal & Blaise knowledge despite long history.');

  // =========================================================================
  // 5. Absent character (Draco Malfoy) enters later -> strict boundary enforced
  // =========================================================================
  let capturedDracoPayload: any = null;
  const dracoSceneTurn: StoryTurn = {
    ...currentTurn,
    backgroundId: 'courtyard',
    characters: [
      { characterId: 'fiona', expression: 'neutral', position: 'left', isSpeaking: false },
      { characterId: 'draco', expression: 'neutral', position: 'right', isSpeaking: true },
    ],
  };

  const turn4Res = await executeStoryProgression({
    requestId: 'req_4',
    playerActionId: 'act_4',
    isRequestActive: () => true,
    actionText: '"Evening, Malfoy. What brings you out here?"',
    currentTurn: dracoSceneTurn,
    history,
    backgrounds,
    characters,
    activeStory: storyA,
    activeBook: bookA,
    stagedCharacters: dracoSceneTurn.characters,
    effectiveBackgroundId: 'courtyard',
    aiConfig: deepSeekConfig,
    playerCharacterProfile: storyA.playerCharacterProfile,
    repository: repo as any,
    fetchImpl: async (_url, init) => {
      capturedDracoPayload = JSON.parse(String(init?.body || '{}'));
      return makeDeepSeekJsonResponse({
        backgroundId: 'courtyard',
        narration: 'Draco Malfoy narrows his eyes, completely unaware of your midnight arrangement.',
        speaker: 'Draco Malfoy',
        dialogue: 'Just keeping track of who wanders the courtyard after dusk.',
        characters: dracoSceneTurn.characters,
        choices: [],
      });
    },
  });

  if (turn4Res.status !== 'committed' || !turn4Res.updatedStory) {
    assert(false, 'Turn 4 must commit');
    return;
  }
  const dracoPromptText = JSON.stringify(capturedDracoPayload?.messages || []);
  const dracoSegment = dracoPromptText.split('• Draco Malfoy:')[1] || '';
  assert(
    Boolean(dracoSegment) &&
      dracoSegment.includes('DOES NOT KNOW (NOT PRESENT — STRICT BOUNDARY') &&
      dracoSegment.includes('restricted key'),
    'Draco prompt must explicitly enforce epistemic boundary marking Draco unaware of Fiona & Blaise secret/deal'
  );
  assert(
    !dracoSegment.split('DOES NOT KNOW')[0].includes('restricted key'),
    'Draco must NOT be listed as knowing the secret Fiona-Blaise restricted key deal'
  );
  storyA = turn4Res.updatedStory;
  currentTurn = turn4Res.nextTurn;
  history = turn4Res.nextHistory;
  console.log('✓ Test 5 passed: Absent character (Draco) receives strict DOES NOT KNOW knowledge boundary.');

  // =========================================================================
  // 6. Agreement fulfillment preserves original summary & full statusHistory
  // =========================================================================
  const turn5Res = await executeStoryProgression({
    requestId: 'req_5',
    playerActionId: 'act_5',
    isRequestActive: () => true,
    actionText: '"Filch is busy on the east staircase. Hand over the key."',
    currentTurn: blaiseSceneTurn,
    history,
    backgrounds,
    characters,
    activeStory: storyA,
    activeBook: bookA,
    stagedCharacters: blaiseSceneTurn.characters,
    effectiveBackgroundId: 'library',
    aiConfig: deepSeekConfig,
    playerCharacterProfile: storyA.playerCharacterProfile,
    repository: repo as any,
    fetchImpl: async () =>
      makeDeepSeekJsonResponse({
        backgroundId: 'library',
        narration: 'Blaise slips the brass key into Fiona’s palm without a word.',
        speaker: 'Blaise Zabini',
        dialogue: 'Then our bargain is fulfilled. Keep my name out of it.',
        characters: blaiseSceneTurn.characters,
        choices: [],
        memoryUpdates: {
          agreements: [
            {
              status: 'fulfilled',
              participants: ['Fiona', 'Blaise Zabini'],
              summary: 'Fiona distracts Filch tonight in exchange for the restricted key from Blaise.',
              reason: 'Fiona distracted Filch and Blaise handed over the restricted key.',
            },
          ],
        },
      }),
  });

  if (turn5Res.status !== 'committed' || !turn5Res.updatedStory) {
    assert(false, 'Turn 5 must commit');
    return;
  }
  storyA = turn5Res.updatedStory;
  const fulfilledAgreement = (storyA.storyMemory?.agreements || [])[0];
  assert(fulfilledAgreement.status === 'fulfilled', 'Agreement should update to "fulfilled"');
  assert(
    fulfilledAgreement.statusHistory.map((h) => h.status).join('->') === 'proposed->active->fulfilled',
    `Expected proposed->active->fulfilled history, got ${fulfilledAgreement.statusHistory
      .map((h) => h.status)
      .join('->')}`
  );
  console.log('✓ Test 6 passed: Agreement fulfillment preserves full proposed -> active -> fulfilled history.');

  // =========================================================================
  // 7. Reload restoration preserves storyMemory & all progress untouched
  // =========================================================================
  const reloadedStoryA = await repo.getImportedStory('story_book_a');
  assert(Boolean(reloadedStoryA), 'Reloaded story A must exist');
  const restoredA = restoreTurnStateFromStory(reloadedStoryA!, backgrounds);
  assert(
    (reloadedStoryA!.storyMemory?.agreements || []).length === 1 &&
      reloadedStoryA!.storyMemory!.agreements[0].status === 'fulfilled' &&
      restoredA.history.length > 0,
    'Reloading from repository must preserve storyMemory and turn history intact'
  );
  console.log('✓ Test 7 passed: Reload restoration preserves storyMemory and existing progress.');

  // =========================================================================
  // 8. Book B isolation -> zero Book A memories leak into Book B prompt
  // =========================================================================
  const storyB: ImportedStoryRecord = {
    id: 'story_book_b',
    title: 'Mars Colony (Book B)',
    createdAt: 9000,
    updatedAt: 9000,
    transcriptFileName: 'book_b.json',
    originalTranscriptJson: '[]',
    parsedMessages: [],
    hasStoryBible: true,
    originalStoryBibleText: 'Book B Canon: Sci-fi Mars habitat.',
    editedStoryBibleText: 'Book B Canon: Sci-fi Mars habitat.',
    editableSummary: 'Commander arrives on Mars bridge.',
    extractedContinuityRules: [],
    extractedCharacterProfiles: [],
    detectedCharacters: ['Captain Vega'],
    potentialConflicts: [],
    continuationPoint: {
      lastSpeaker: 'Narrator',
      lastDialogue: '',
      narration: 'Airlock pressurized.',
      backgroundId: 'starship_bridge',
      characters: [],
      choices: [],
    },
  };
  const bookB: BookRecord = {
    id: 'book_b',
    title: 'Book B',
    description: 'Sci-fi',
    genre: 'Sci-Fi',
    universe: 'Mars',
    status: 'in_progress',
    createdAt: 9000,
    updatedAt: 9000,
    lastPlayedAt: 9000,
    activeStoryId: 'story_book_b',
    characterIds: [],
    backgroundIds: ['starship_bridge'],
  };
  await repo.saveImportedStory(storyB);
  await repo.saveBook(bookB);

  let capturedBookBPayload: any = null;
  const bookBRes = await executeStoryProgression({
    requestId: 'req_b_1',
    playerActionId: 'act_b_1',
    isRequestActive: () => true,
    actionText: '"Check oxygen telemetry on Deck 4 with Blaise."',
    currentTurn: restoreTurnStateFromStory(storyB, backgrounds).turn,
    history: [],
    backgrounds,
    characters,
    activeStory: storyB,
    activeBook: bookB,
    stagedCharacters: [],
    effectiveBackgroundId: 'starship_bridge',
    aiConfig: deepSeekConfig,
    repository: repo as any,
    fetchImpl: async (_url, init) => {
      capturedBookBPayload = JSON.parse(String(init?.body || '{}'));
      return makeDeepSeekJsonResponse({
        backgroundId: 'starship_bridge',
        narration: 'The console chimes.',
        speaker: 'Narrator',
        dialogue: '',
        characters: [],
        choices: [],
      });
    },
  });

  const bookBPromptText = JSON.stringify(capturedBookBPayload?.messages || []);
  assert(
    !bookBPromptText.includes('restricted key') &&
      !bookBPromptText.includes('AUTHORITATIVE STORY MEMORY & CONTINUITY LEDGER') &&
      (bookBRes.status === 'committed' && (bookBRes.nextTurn.diagnostics?.retrievedMemoryCount || 0) === 0),
    'Book B request must NOT leak any Book A memories or agreements even when sharing character names'
  );
  console.log('✓ Test 8 passed: Book switching strictly isolates Story Memory per book.');

  // =========================================================================
  // 9. Non-destructive legacy initialization preserves existing state & marks needsReview
  // =========================================================================
  const legacyStory: ImportedStoryRecord = {
    id: 'legacy_story_1',
    title: 'Legacy Save',
    createdAt: 100,
    updatedAt: 200,
    transcriptFileName: 'legacy.json',
    originalTranscriptJson: '[]',
    parsedMessages: [
      {
        id: 'leg_1',
        role: 'assistant',
        speaker: 'Blaise Zabini',
        content: 'We agreed to keep the vault secret between us, right?',
        classification: 'dialogue',
        timestamp: 101,
        turnId: 'leg_turn_1',
      },
      {
        id: 'leg_2',
        role: 'user',
        speaker: 'Player',
        content: 'Yes, my name is Eleanor and we have a deal.',
        classification: 'action',
        timestamp: 102,
        turnId: 'leg_turn_2',
      },
    ],
    hasStoryBible: true,
    originalStoryBibleText: 'Preserved Legacy Canon.',
    editedStoryBibleText: 'Preserved Legacy Canon.',
    editableSummary: 'Preserved manual summary.',
    extractedContinuityRules: ['Rule 1 intact'],
    extractedCharacterProfiles: [],
    detectedCharacters: ['Blaise Zabini'],
    potentialConflicts: [],
    continuationPoint: {
      lastSpeaker: 'Blaise Zabini',
      lastDialogue: 'Existing dialogue intact',
      narration: 'Existing narration intact',
      backgroundId: 'library',
      characters: [],
      choices: [{ id: 'c1', text: 'Keep choice intact', promptHint: 'keep' }],
    },
  };

  const ensuredLegacy = ensureStoryMemoryInitialized(legacyStory, {
    characters,
    detectedCharacters: legacyStory.detectedCharacters,
  });
  assert(ensuredLegacy.wasInitialized === true, 'Legacy story without storyMemory should initialize lazily');
  assert(
    legacyStory.parsedMessages.length === 2 &&
      legacyStory.editedStoryBibleText === 'Preserved Legacy Canon.' &&
      legacyStory.continuationPoint?.lastDialogue === 'Existing dialogue intact',
    'Legacy initialization must NEVER overwrite existing messages, Story Bible, or continuationPoint'
  );
  const flaggedItems = [
    ...ensuredLegacy.memory.agreements.filter((a) => a.needsReview),
    ...ensuredLegacy.memory.facts.filter((f) => f.needsReview),
  ];
  assert(
    flaggedItems.length >= 1,
    'Uncertain legacy pattern matches must be conservatively marked needsReview: true'
  );
  console.log('✓ Test 9 passed: Legacy initialization is non-destructive and flags uncertain matches needsReview.');

  // =========================================================================
  // 10. Manual overrides (`manualOverride: true`) are respected on subsequent AI turns
  // =========================================================================
  const lockedAgreement = {
    ...fulfilledAgreement,
    status: 'active' as const,
    summary: 'Fiona owes Blaise a signed favor token (Manual User Edit).',
    manualOverride: true,
    needsReview: false,
  };
  const manualMemoryState = {
    ...storyA.storyMemory!,
    agreements: [lockedAgreement],
  };

  const mergedAfterAiTryOverwrite = mergeTurnMemoryUpdates({
    existingMemory: manualMemoryState,
    memoryUpdates: {
      agreements: [
        {
          status: 'broken',
          participants: ['Fiona', 'Blaise Zabini'],
          summary: 'Fiona owes Blaise a signed favor token (Manual User Edit).',
          reason: 'AI tried to alter manual lock',
        },
      ],
    },
    turn: currentTurn,
    turnId: 'turn_after_manual_lock',
    messageIds: ['msg_after_lock'],
    playerAction: 'Speak casually',
    ctx: { characters },
    timestamp: Date.now(),
  });

  assert(
    mergedAfterAiTryOverwrite.nextMemory.agreements[0].status === 'active' &&
      mergedAfterAiTryOverwrite.nextMemory.agreements[0].manualOverride === true,
    'Manual override lock must prevent AI turn updates from overwriting manually edited agreement status'
  );

  // Also test retrieval confirms manual override stays visible in prompt
  const retrievalCheck = retrieveRelevantMemoryForPrompt({
    storyMemory: mergedAfterAiTryOverwrite.nextMemory,
    playerAction: 'Talk with Blaise',
    currentScene: blaiseSceneTurn.backgroundId
      ? {
          id: 'scene_check',
          name: 'Library',
          backgroundId: 'library',
          characters: [
            { characterId: 'fiona', expression: 'neutral', position: 'left', isSpeaking: false },
            { characterId: 'blaise', expression: 'neutral', position: 'right', isSpeaking: true },
          ],
          lighting: 'day',
          dialogue: { speaker: 'Blaise Zabini', text: '' },
          createdAt: 1,
          updatedAt: 1,
        }
      : undefined,
    ctx: { characters },
  });
  assert(
    retrievalCheck.promptSection.includes('signed favor token (Manual User Edit)'),
    'Prompt retrieval must include manual override edits immediately'
  );
  console.log('✓ Test 10 passed: Manual edits (manualOverride: true) persist and resist AI overwrite.');

  console.log('\n🎉 All 10 Story Memory & Continuity tests passed successfully!\n');
}

runTests().catch((err) => {
  console.error('❌ Test suite failed:', err);
  process.exit(1);
});
