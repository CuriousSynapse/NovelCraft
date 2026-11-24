import {
  auditStoryHistoricalMemory,
  confirmMemoryRecordInState,
  extractEligibleTurnGroups,
  getSourceMessagesForMemoryItem,
  restorePreBackfillBackup,
  runHistoricalMemoryBackfill,
} from '../src/services/storyMemoryBackfillService';
import {
  ensureStoryMemoryInitialized,
  retrieveRelevantMemoryForPrompt,
} from '../src/services/storyMemoryService';
import { executeStoryProgression } from '../src/services/storyProgressionController';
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

const backgrounds: BackgroundAsset[] = [
  {
    id: 'hogwarts_express_carriage',
    name: 'Hogwarts Express Carriage',
    blobId: 'bg_express',
    tags: [],
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/png',
    fileSize: 100,
    updatedAt: 1,
  },
  {
    id: 'great_hall',
    name: 'Great Hall',
    blobId: 'bg_great_hall',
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
    id: 'char_fiona',
    name: 'Fiona',
    role: 'Protagonist',
    expressions: { neutral: { expression: 'neutral', label: 'Neutral', blobId: 'b1', mimeType: 'image/png', updatedAt: 1 } },
    defaultExpression: 'neutral',
    defaultScale: 1,
    defaultPosition: 'left',
    updatedAt: 1,
  },
  {
    id: 'char_luna',
    name: 'Luna Lovegood',
    expressions: { neutral: { expression: 'neutral', label: 'Neutral', blobId: 'b2', mimeType: 'image/png', updatedAt: 1 } },
    defaultExpression: 'neutral',
    defaultScale: 1,
    defaultPosition: 'right',
    updatedAt: 1,
  },
  {
    id: 'char_blaise',
    name: 'Blaise Zabini',
    expressions: { neutral: { expression: 'neutral', label: 'Neutral', blobId: 'b3', mimeType: 'image/png', updatedAt: 1 } },
    defaultExpression: 'neutral',
    defaultScale: 1,
    defaultPosition: 'right',
    updatedAt: 1,
  },
];

const deepSeekConfig: AiProviderConfig = {
  provider: 'deepseek',
  model: 'deepseek-chat',
  deepseekApiKey: 'test-key-123',
  deepseekModel: 'deepseek-chat',
};

function makeLegacyHogwartsStory(): ImportedStoryRecord {
  const messages: ImportedMessage[] = [
    {
      id: 'bible_msg_0',
      role: 'system',
      speaker: 'System',
      content: 'Story Bible setup context...',
      classification: 'story_bible',
      timestamp: 10,
    },
    {
      id: 'msg_1_user',
      role: 'user',
      speaker: 'Player',
      content: 'I step into the empty carriage on the Hogwarts Express and greet the girl reading upside down.',
      classification: 'action',
      timestamp: 100,
      turnId: 'turn_1',
    },
    {
      id: 'msg_1_asst',
      role: 'assistant',
      speaker: 'Luna Lovegood',
      narrative:
        'Inside the Hogwarts Express carriage, Fiona met Luna Lovegood for the first time while rain tapped calmly against the closed glass.',
      content: 'Hello. I am Luna Lovegood. You have a very quiet aura for a first meeting.',
      classification: 'dialogue',
      timestamp: 101,
      turnId: 'turn_1',
    },
    {
      id: 'msg_2_user',
      role: 'user',
      speaker: 'Player',
      content: 'Nice to meet you, Luna. I am Fiona.',
      classification: 'action',
      timestamp: 200,
      turnId: 'turn_2',
    },
    {
      id: 'msg_2_asst',
      role: 'assistant',
      speaker: 'Luna Lovegood',
      narrative:
        'Luna smiled dreamily, tucking her magazine into her satchel as the Hogwarts Express whistle sounded.',
      content: 'I will remember you, Fiona.',
      classification: 'dialogue',
      timestamp: 201,
      turnId: 'turn_2',
    },
    {
      id: 'msg_3_user',
      role: 'user',
      speaker: 'Player',
      content: 'Later at Hogwarts, I whisper to Blaise in the corridor about the hidden silver key under the library floor.',
      classification: 'action',
      timestamp: 300,
      turnId: 'turn_3',
    },
    {
      id: 'msg_3_asst',
      role: 'assistant',
      speaker: 'Blaise Zabini',
      narrative: 'Blaise Zabini lowers his voice in the empty corridor.',
      content: 'I swear I will keep your secret about the silver key under the library floor between us.',
      classification: 'dialogue',
      timestamp: 301,
      turnId: 'turn_3',
    },
    {
      id: 'msg_4_user',
      role: 'user',
      speaker: 'Player',
      content: 'Walk into the Great Hall for dinner.',
      classification: 'action',
      timestamp: 400,
      turnId: 'turn_4',
    },
    {
      id: 'msg_4_asst',
      role: 'assistant',
      speaker: 'Narrator',
      narrative: 'Fiona enters the Great Hall where candles float overhead and students gather at the long tables.',
      content: '',
      classification: 'narration',
      timestamp: 401,
      turnId: 'turn_4',
    },
  ];

  // Simulate an existing book that started BEFORE historical backfill existed:
  // It already has a partial storyMemory with ONLY turn_4 processed, missing turns 1-3!
  return {
    id: 'story_legacy_luna',
    title: 'Fiona & Hogwarts Legacy Book',
    createdAt: 1,
    transcriptFileName: 'legacy.json',
    originalTranscriptJson: '[]',
    parsedMessages: messages,
    hasStoryBible: true,
    originalStoryBibleText: 'Preserved Legacy Story Bible Canon.',
    editedStoryBibleText: 'Preserved Legacy Story Bible Canon.',
    gameBibleText: 'Preserved Legacy Game Bible Canon.',
    editableSummary: 'Preserved manual summary.',
    extractedContinuityRules: ['Keep character ages consistent.'],
    extractedCharacterProfiles: [],
    detectedCharacters: ['Fiona', 'Luna Lovegood', 'Blaise Zabini'],
    potentialConflicts: [],
    playerCharacterProfile: {
      name: 'Fiona',
      attributes: { age: '12', house: 'Ravenclaw' },
      confirmedAt: 1,
    },
    continuationPoint: {
      lastSpeaker: 'Narrator',
      lastDialogue: '',
      narration: 'Fiona enters the Great Hall where candles float overhead.',
      backgroundId: 'great_hall',
      locationName: 'Great Hall',
      characters: [
        {
          characterId: 'char_fiona',
          characterName: 'Fiona',
          expression: 'neutral',
          position: 'left',
          isSpeaking: false,
        },
      ],
      choices: [{ id: 'c1', text: 'Look around the Great Hall', promptHint: 'Look around' }],
    },
    storyMemory: {
      version: 1,
      updatedAt: 401,
      lastProcessedTurnId: 'turn_4',
      lastProcessedMessageId: 'msg_4_asst',
      agreements: [],
      facts: [],
      events: [
        {
          id: 'ev_recent_only',
          category: 'unresolved_task',
          summary: 'Recent turn 4 event only.',
          participants: ['Fiona'],
          witnessedBy: ['Fiona'],
          resolved: false,
          sourceTurnIds: ['turn_4'],
          sourceMessageIds: ['msg_4_user', 'msg_4_asst'],
          createdAt: 401,
          updatedAt: 401,
        },
      ],
      characterKnowledge: {},
      relationships: [],
      locationHistory: [],
      // Notice: NO historicalBackfill yet!
    },
    updatedAt: 401,
  };
}

async function runTests() {
  console.log('Running Historical Story Memory Backfill tests...');
  const repo = new InMemoryRepo();
  const activeBook: BookRecord = {
    id: 'book_hogwarts',
    title: 'Book One: First Year',
    description: 'First year at Hogwarts',
    genre: 'Fantasy',
    universe: 'Hogwarts',
    status: 'in_progress',
    activeStoryId: 'story_legacy_luna',
    characterIds: ['char_fiona', 'char_luna', 'char_blaise'],
    backgroundIds: ['hogwarts_express_carriage', 'great_hall'],
    playerCharacterProfile: { name: 'Fiona', attributes: { age: '12' }, confirmedAt: 1 },
    createdAt: 1,
    updatedAt: 1,
    lastPlayedAt: 1,
  };
  await repo.saveBook(activeBook);

  // =========================================================================
  // 1. Pre-backfill audit detects unprocessed historical turns on partial legacy story
  // =========================================================================
  const legacyStory = makeLegacyHogwartsStory();
  await repo.saveImportedStory(legacyStory);

  const resolverCtx = {
    characters,
    detectedCharacters: legacyStory.detectedCharacters,
    playerCharacterProfile: legacyStory.playerCharacterProfile,
  };

  const preAudit = auditStoryHistoricalMemory(legacyStory, resolverCtx);
  assert(preAudit.hasStoryMemory === true, 'Legacy story has partial storyMemory');
  assert(preAudit.totalTurnGroups === 4, `Expected 4 eligible turn groups, got ${preAudit.totalTurnGroups}`);
  assert(
    preAudit.unprocessedTurnCount === 4 && preAudit.unprocessedMessageCount === 8,
    `Expected all 4 turns / 8 eligible messages pending historical scan before backfill, got turns=${preAudit.unprocessedTurnCount}`
  );
  console.log('✓ Test 1 passed: Pre-backfill audit identifies missing historical coverage on existing partial books.');

  // =========================================================================
  // 2. Non-destructive Conservative Historical Backfill recovers Luna carriage meeting
  //    with verbatim evidence, source turn IDs, and zero invented window details
  // =========================================================================
  const origMessagesSnapshot = JSON.stringify(legacyStory.parsedMessages);
  const origCpSnapshot = JSON.stringify(legacyStory.continuationPoint);
  const origStoryBible = legacyStory.editedStoryBibleText;
  const origGameBible = legacyStory.gameBibleText;

  const backfillRes = await runHistoricalMemoryBackfill({
    story: legacyStory,
    activeBook,
    ctx: resolverCtx,
    mode: 'conservative',
    batchSize: 8,
    repository: repo,
  });

  const recoveredStory = backfillRes.updatedStory;
  assert(
    JSON.stringify(recoveredStory.parsedMessages) === origMessagesSnapshot,
    'Historical backfill must NEVER alter parsedMessages'
  );
  assert(
    JSON.stringify(recoveredStory.continuationPoint) === origCpSnapshot,
    'Historical backfill must NEVER alter continuationPoint'
  );
  assert(
    recoveredStory.editedStoryBibleText === origStoryBible &&
      recoveredStory.gameBibleText === origGameBible,
    'Historical backfill must NEVER alter Story Bible or Game Bible'
  );

  const memAfter = recoveredStory.storyMemory!;
  assert(
    Boolean(memAfter.preBackfillBackup),
    'Pre-backfill rollback snapshot must be stored automatically before mutating storyMemory'
  );
  assert(
    memAfter.historicalBackfill?.status === 'completed',
    `Expected backfill status completed, got ${memAfter.historicalBackfill?.status}`
  );

  const allRecoveredTexts = [
    ...memAfter.events.map((e) => e.summary),
    ...memAfter.relationships.map((r) => r.summary),
    ...memAfter.facts.map((f) => f.summary),
    ...memAfter.agreements.map((a) => a.summary),
  ]
    .join(' \n ')
    .toLowerCase();

  assert(
    allRecoveredTexts.includes('luna lovegood') &&
      (allRecoveredTexts.includes('hogwarts express') || allRecoveredTexts.includes('carriage')),
    'Recovered historical memory must preserve Fiona meeting Luna Lovegood in the Hogwarts Express carriage'
  );
  assert(
    !allRecoveredTexts.includes('window') && !allRecoveredTexts.includes('would not shut'),
    'Recovered memory must NEVER fabricate unstated details like a window that would not shut'
  );

  const lunaMeetingEvent = memAfter.events.find(
    (e) =>
      e.participants.some((p) => p.toLowerCase().includes('luna')) &&
      e.sourceTurnIds.includes('turn_1')
  );
  assert(Boolean(lunaMeetingEvent), 'Recovered Luna encounter event must preserve sourceTurnIds=["turn_1"]');
  assert(
    Boolean(lunaMeetingEvent?.evidenceQuote) && lunaMeetingEvent?.extractedFromLegacy === true,
    'Recovered Luna encounter event must include verbatim evidenceQuote and extractedFromLegacy=true'
  );

  // Verify source turn inspection helper retrieves exact original turn_1 messages
  const sourceMsgs = getSourceMessagesForMemoryItem(
    recoveredStory,
    lunaMeetingEvent?.sourceMessageIds,
    lunaMeetingEvent?.sourceTurnIds
  );
  assert(
    sourceMsgs.length >= 2 &&
      sourceMsgs.some((m) => m.id === 'msg_1_user') &&
      sourceMsgs.some((m) => m.id === 'msg_1_asst'),
    'Source message inspection must locate original carriage turn messages'
  );
  console.log('✓ Test 2 passed: Conservative backfill non-destructively recovers Luna Hogwarts Express carriage encounter with exact provenance.');

  // =========================================================================
  // 3. Prompt Retrieval & DeepSeek Payload Continuity + Anti-Hallucination Check
  //    AND strict DOES NOT KNOW boundary for Blaise's secret when Luna is present
  // =========================================================================
  let capturedDeepSeekMessages: Array<{ role: string; content: string }> = [];
  const nextTurnWithLuna: StoryTurn = {
    backgroundId: 'great_hall',
    locationName: 'Great Hall',
    characters: [
      {
        characterId: 'char_fiona',
        characterName: 'Fiona',
        expression: 'neutral',
        position: 'left',
        isSpeaking: false,
      },
      {
        characterId: 'char_luna',
        characterName: 'Luna Lovegood',
        expression: 'neutral',
        position: 'right',
        isSpeaking: true,
      },
    ],
    speaker: 'Luna Lovegood',
    dialogue: 'Hello again, Fiona.',
  };

  // Even if many unrelated unresolved tasks exist, Luna's older carriage encounter must NEVER be evicted!
  const crowdedMemory = JSON.parse(JSON.stringify(memAfter));
  for (let i = 0; i < 16; i++) {
    crowdedMemory.events.push({
      id: `filler_task_${i}`,
      category: 'unresolved_task',
      summary: `Unrelated Hogwarts chore #${i} in courtyard.`,
      participants: ['Fiona'],
      witnessedBy: ['Fiona'],
      resolved: false,
      sourceTurnIds: [`filler_turn_${i}`],
      sourceMessageIds: [],
      createdAt: 500 + i,
      updatedAt: 500 + i,
    });
  }
  const storyWithCrowdedMemory: ImportedStoryRecord = {
    ...recoveredStory,
    storyMemory: crowdedMemory,
  };
  await repo.saveImportedStory(storyWithCrowdedMemory);

  const retrievalForLuna = retrieveRelevantMemoryForPrompt({
    storyMemory: crowdedMemory,
    currentScene: {
      id: 'sc_great_hall',
      name: 'Great Hall',
      backgroundId: 'great_hall',
      characters: nextTurnWithLuna.characters,
      createdAt: 1,
      updatedAt: 1,
    },
    playerAction: 'Ask Luna Lovegood if she remembers where we first met.',
    ctx: resolverCtx,
  });

  assert(
    retrievalForLuna.eventsIncluded.some((e) => e.id === lunaMeetingEvent?.id),
    'Luna historical carriage encounter MUST stay anchored for present NPC even with 16+ newer open tasks'
  );
  assert(
    retrievalForLuna.promptSection.includes('NEVER invent, swap, or fabricate unestablished shared memories') &&
      retrievalForLuna.promptSection.includes('Hogwarts Express'),
    'Memory prompt block must include anti-hallucination rule and actual Hogwarts Express encounter'
  );

  // Check strict DOES NOT KNOW boundary: Blaise's silver key secret happened in Luna's absence
  const lunaScopeBlock =
    retrievalForLuna.promptSection.split('• Luna Lovegood:')[1]?.split('\n• ')[0] || '';
  assert(
    lunaScopeBlock.includes('KNOWS & REMEMBERS') &&
      lunaScopeBlock.includes('DOES NOT KNOW') &&
      lunaScopeBlock.toLowerCase().includes('silver key'),
    'Luna character scope must list Blaise secret under DOES NOT KNOW while keeping her real carriage memory'
  );

  const mockFetchDeepSeek = async (_url: any, init: any): Promise<Response> => {
    const body = JSON.parse(init.body);
    capturedDeepSeekMessages = body.messages || [];
    return new Response(
      JSON.stringify({
        id: 'chatcmpl_luna_check',
        backgroundId: 'great_hall',
        characters: nextTurnWithLuna.characters,
        narrative: 'Luna tilts her head gently in the Great Hall.',
        dialogue: [
          {
            speaker: 'Luna Lovegood',
            text: 'Of course I remember. We first met in that quiet carriage on the Hogwarts Express.',
          },
        ],
        choices: [{ id: 'c1', text: 'Smile at Luna', promptHint: 'Smile' }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  await executeStoryProgression({
    requestId: 'req_luna_memory_test',
    playerActionId: 'act_luna_memory_test',
    isRequestActive: () => true,
    actionText: 'Ask Luna Lovegood if she remembers where we first met.',
    activeBook,
    activeStory: storyWithCrowdedMemory,
    backgrounds,
    characters,
    stagedCharacters: nextTurnWithLuna.characters,
    effectiveBackgroundId: 'great_hall',
    currentTurn: nextTurnWithLuna,
    history: [],
    aiConfig: deepSeekConfig,
    playerCharacterProfile: storyWithCrowdedMemory.playerCharacterProfile,
    repository: repo as any,
    fetchImpl: mockFetchDeepSeek as any,
    streamOverride: false,
  });

  const joinedDeepSeekPrompt = capturedDeepSeekMessages.map((m) => m.content).join('\n');
  assert(
    joinedDeepSeekPrompt.includes('Hogwarts Express') &&
      joinedDeepSeekPrompt.includes('AUTHORITATIVE STORY MEMORY'),
    'DeepSeek prompt payload must contain recovered historical Hogwarts Express carriage memory'
  );
  console.log('✓ Test 3 passed: DeepSeek payload injects recovered carriage memory without eviction and enforces absent-NPC secret boundaries.');

  // =========================================================================
  // 4. Multi-batch Resumable & Idempotent Backfill Checkpointing (10 turns, batchSize 4)
  // =========================================================================
  const manyMessages: ImportedMessage[] = [];
  for (let t = 0; t < 10; t++) {
    manyMessages.push({
      id: `mb_u_${t}`,
      role: 'user',
      speaker: 'Player',
      content: `Turn ${t}: Speak with Blaise Zabini in the courtyard.`,
      classification: 'action',
      timestamp: 1000 + t * 10,
      turnId: `mb_turn_${t}`,
    });
    manyMessages.push({
      id: `mb_a_${t}`,
      role: 'assistant',
      speaker: 'Blaise Zabini',
      narrative: `In the courtyard during turn ${t}, Blaise Zabini spoke with Fiona about clue ${t}.`,
      content: `We met here for step ${t}, Fiona.`,
      classification: 'dialogue',
      timestamp: 1001 + t * 10,
      turnId: `mb_turn_${t}`,
    });
  }
  const multiBatchStory: ImportedStoryRecord = {
    id: 'story_multibatch',
    title: 'Multi-batch Legacy Story',
    createdAt: 1,
    transcriptFileName: 'multibatch.json',
    originalTranscriptJson: '[]',
    parsedMessages: manyMessages,
    hasStoryBible: false,
    originalStoryBibleText: '',
    editedStoryBibleText: '',
    editableSummary: '',
    extractedContinuityRules: [],
    extractedCharacterProfiles: [],
    detectedCharacters: ['Fiona', 'Blaise Zabini'],
    potentialConflicts: [],
    playerCharacterProfile: { name: 'Fiona', attributes: {}, confirmedAt: 1 },
    continuationPoint: {
      lastSpeaker: 'Blaise Zabini',
      lastDialogue: 'We met here for step 9, Fiona.',
      backgroundId: 'courtyard',
      characters: [],
      choices: [],
    },
    updatedAt: 2000,
  };
  await repo.saveImportedStory(multiBatchStory);

  const batchProgressEvents: number[] = [];
  const step1 = await runHistoricalMemoryBackfill({
    story: multiBatchStory,
    ctx: resolverCtx,
    mode: 'conservative',
    batchSize: 4,
    maxBatches: 1,
    repository: repo,
    onBatchProgress: (p) => batchProgressEvents.push(p.batchNumber),
  });

  assert(step1.batchesProcessed === 1 && step1.turnsProcessedInRun === 4, 'First batch run must stop after 1 batch of 4 turns');
  assert(
    step1.audit.backfillStatus === 'in_progress' && step1.audit.unprocessedTurnCount === 6 && step1.audit.canResume === true,
    `Expected resumable state with 6 remaining turns, got status=${step1.audit.backfillStatus}, remaining=${step1.audit.unprocessedTurnCount}`
  );
  const persistedAfterBatch1 = await repo.getImportedStory('story_multibatch');
  assert(
    persistedAfterBatch1?.storyMemory?.historicalBackfill?.processedMessageIds.length === 8,
    'Checkpoint must persist processedMessageIds after each batch'
  );

  // Resume from persisted checkpoint
  const step2 = await runHistoricalMemoryBackfill({
    story: persistedAfterBatch1!,
    ctx: resolverCtx,
    mode: 'conservative',
    batchSize: 4,
    repository: repo,
  });

  assert(
    step2.batchesProcessed === 2 &&
      step2.turnsProcessedInRun === 6 &&
      step2.audit.backfillStatus === 'completed' &&
      step2.audit.unprocessedTurnCount === 0,
    'Resumed backfill must process remaining 6 turns in 2 batches and reach completed'
  );

  const countBeforeIdempotentRerun =
    step2.updatedStory.storyMemory!.events.length +
    step2.updatedStory.storyMemory!.facts.length +
    step2.updatedStory.storyMemory!.relationships.length +
    step2.updatedStory.storyMemory!.agreements.length;

  // Idempotency: running again without forceRescan should process 0 turns and add 0 duplicates
  const step3Idempotent = await runHistoricalMemoryBackfill({
    story: step2.updatedStory,
    ctx: resolverCtx,
    mode: 'conservative',
    batchSize: 4,
    repository: repo,
  });
  const countAfterIdempotentRerun =
    step3Idempotent.updatedStory.storyMemory!.events.length +
    step3Idempotent.updatedStory.storyMemory!.facts.length +
    step3Idempotent.updatedStory.storyMemory!.relationships.length +
    step3Idempotent.updatedStory.storyMemory!.agreements.length;

  assert(
    step3Idempotent.turnsProcessedInRun === 0 &&
      countAfterIdempotentRerun === countBeforeIdempotentRerun,
    'Re-running backfill must be idempotent with zero duplicate records'
  );
  console.log('✓ Test 4 passed: Multi-batch backfill checkpoints after each batch, resumes cleanly, and is idempotent.');

  // =========================================================================
  // 5. AI-Assisted Batch Extraction (confirmed/inferred/needs_review + Proposal vs Active),
  //    Confirm/Manual-Lock Survival, and Pre-Backfill Snapshot Rollback
  // =========================================================================
  const freshAiStory = makeLegacyHogwartsStory();
  const mockAiBackfillFetch = async (_url: any, _init: any): Promise<Response> => {
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                turns: [
                  {
                    turnIndex: 0,
                    locationName: 'Hogwarts Express Carriage',
                    locationTransition: true,
                    memoryUpdates: {
                      events: [
                        {
                          category: 'event',
                          summary: 'Fiona met Luna Lovegood in a Hogwarts Express carriage while rain tapped the glass.',
                          participants: ['Fiona', 'Luna Lovegood'],
                          witnessedBy: ['Fiona', 'Luna Lovegood'],
                          resolved: true,
                          confidence: 'confirmed',
                          evidenceQuote: 'Inside the Hogwarts Express carriage, Fiona met Luna Lovegood for the first time',
                        },
                      ],
                      relationships: [
                        {
                          participants: ['Fiona', 'Luna Lovegood'],
                          type: 'shared_experience',
                          summary: 'First met in a quiet Hogwarts Express carriage.',
                          impact: 'Established peaceful first impression',
                          confidence: 'confirmed',
                          evidenceQuote: 'You have a very quiet aura for a first meeting.',
                        },
                      ],
                    },
                  },
                  {
                    turnIndex: 2,
                    locationName: 'Corridor',
                    memoryUpdates: {
                      agreements: [
                        {
                          participants: ['Fiona', 'Blaise Zabini'],
                          summary: 'Blaise Zabini proposed keeping the silver key secret, awaiting formal terms.',
                          status: 'proposed',
                          confidence: 'inferred',
                          evidenceQuote: 'I swear I will keep your secret about the silver key',
                        },
                      ],
                    },
                  },
                ],
              }),
            },
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const aiRun = await runHistoricalMemoryBackfill({
    story: freshAiStory,
    ctx: resolverCtx,
    mode: 'ai_assisted',
    forceRescan: true,
    aiConfig: deepSeekConfig,
    fetchImpl: mockAiBackfillFetch as any,
    repository: repo,
  });

  assert(aiRun.usedAi === true, 'AI-assisted backfill must invoke configured provider endpoint');
  const aiMem = aiRun.updatedStory.storyMemory!;
  const confirmedLunaEv = aiMem.events.find(
    (e) => e.summary.includes('rain tapped the glass') && e.confidence === 'confirmed'
  );
  const inferredProposal = aiMem.agreements.find(
    (a) => a.status === 'proposed' && a.confidence === 'inferred' && a.needsReview === true
  );
  assert(Boolean(confirmedLunaEv), 'Confirmed AI extraction with verbatim quote must keep confidence="confirmed"');
  assert(
    Boolean(inferredProposal),
    'Inferred/proposed AI extraction must keep status="proposed", confidence="inferred", and needsReview=true'
  );

  // Confirm & manually lock an item, then forceRescan -> manual edit must NOT be overwritten
  const manuallyConfirmedMem = confirmMemoryRecordInState(
    aiMem,
    'agreement',
    inferredProposal!.id,
    'Verified user-edited agreement: Blaise and Fiona pledged secrecy on the silver key.'
  );
  const storyWithManualLock: ImportedStoryRecord = {
    ...aiRun.updatedStory,
    storyMemory: manuallyConfirmedMem,
  };

  const afterForceRescan = await runHistoricalMemoryBackfill({
    story: storyWithManualLock,
    ctx: resolverCtx,
    mode: 'conservative',
    forceRescan: true,
    repository: repo,
  });
  const survivingManual = afterForceRescan.updatedStory.storyMemory!.agreements.find(
    (a) => a.id === inferredProposal!.id
  );
  assert(
    Boolean(survivingManual) &&
      survivingManual!.manualOverride === true &&
      survivingManual!.needsReview === false &&
      survivingManual!.summary.includes('Verified user-edited agreement'),
    'Force rescan must preserve manualOverride edits without overwriting or re-flagging them'
  );

  // Rollback restores exact pre-backfill memory state non-destructively
  const rollbackRes = restorePreBackfillBackup(afterForceRescan.updatedStory);
  assert(rollbackRes.restored === true, 'Rollback must succeed when preBackfillBackup exists');
  assert(
    rollbackRes.restoredStory.storyMemory?.events.length === 1 &&
      rollbackRes.restoredStory.storyMemory?.events[0].id === 'ev_recent_only' &&
      JSON.stringify(rollbackRes.restoredStory.parsedMessages) === origMessagesSnapshot,
    'Rollback must restore pre-backfill storyMemory snapshot without touching parsedMessages'
  );
  console.log('✓ Test 5 passed: AI-assisted batch extraction, epistemic confidence, manual-lock preservation, and rollback snapshot all work cleanly.');

  // =========================================================================
  // 6. Lazy initialization bridge on partial legacy book (`ensureStoryMemoryInitialized`)
  // =========================================================================
  const partialStory = makeLegacyHogwartsStory();
  const lazyEnsured = ensureStoryMemoryInitialized(partialStory, resolverCtx);
  assert(
    lazyEnsured.wasInitialized === true &&
      lazyEnsured.memory.events.some((e) => e.summary.toLowerCase().includes('luna lovegood')),
    'ensureStoryMemoryInitialized must non-destructively recover missing historical encounters even when partial storyMemory existed without historicalBackfill'
  );
  assert(
    extractEligibleTurnGroups(partialStory, resolverCtx).length === 4,
    'extractEligibleTurnGroups must ignore system story_bible rows and count 4 real turns'
  );
  console.log('✓ Test 6 passed: ensureStoryMemoryInitialized bridges partial legacy saves seamlessly.');

  console.log('ALL HISTORICAL MEMORY BACKFILL TESTS PASSED ✅');
}

runTests().catch((err) => {
  console.error('❌ Test crashed:', err);
  process.exit(1);
});
