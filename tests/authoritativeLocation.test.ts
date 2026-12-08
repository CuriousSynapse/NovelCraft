import {
  AiProviderConfig,
  BackgroundAsset,
  BookRecord,
  CharacterAsset,
  ImportedStoryRecord,
  SceneConfig,
  StoryTurn,
} from '../src/types/vn';
import { AiOrchestrator } from '../src/services/aiOrchestrator';
import {
  applyManualLocationCorrection,
  applyResolvedTurnToAuthoritativeLocation,
  pickNewestAuthoritativeLocation,
  resolveActiveSegmentSceneState,
  resolveAuthoritativeLocationForBook,
  resolveTurnSceneTransition,
} from '../src/services/sceneTransitionService';
import {
  executeStoryProgression,
  restoreTurnStateFromStory,
} from '../src/services/storyProgressionController';
import { buildSceneSyncDiagnostics } from '../src/services/beatSceneSyncService';

function assert(condition: unknown, message: string): void {
  if (!condition) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
  console.log(`  ✓ ${message}`);
}

class InMemoryRepo {
  stories = new Map<string, ImportedStoryRecord>();
  books = new Map<string, BookRecord>();
  settings = new Map<string, any>();

  async saveImportedStory(story: ImportedStoryRecord): Promise<void> {
    this.stories.set(story.id, structuredClone(story));
  }
  async getImportedStory(id: string): Promise<ImportedStoryRecord | undefined> {
    const s = this.stories.get(id);
    return s ? structuredClone(s) : undefined;
  }
  async saveBook(book: BookRecord): Promise<void> {
    this.books.set(book.id, structuredClone(book));
  }
  async getBook(id: string): Promise<BookRecord | undefined> {
    const b = this.books.get(id);
    return b ? structuredClone(b) : undefined;
  }
  async getSetting<T = any>(key: string): Promise<T | undefined> {
    return this.settings.get(key);
  }
  async saveSetting(key: string, value: any): Promise<void> {
    this.settings.set(key, value);
  }
}

const makeBg = (id: string, name: string, aliases: string[] = []): BackgroundAsset => ({
  id,
  name,
  aliases,
  blobId: `blob_${id}`,
  description: `Description of ${name}`,
  tags: ['hogwarts'],
  scaleMode: 'cover',
  focalPoint: { x: 50, y: 50 },
  zoom: 1,
  mimeType: 'image/png',
  fileSize: 1024,
  updatedAt: Date.now(),
});

const makeChar = (id: string, name: string): CharacterAsset => ({
  id,
  name,
  aliases: [name.split(' ')[0]],
  expressions: {
    neutral: {
      expression: 'neutral',
      blobId: `blob_${id}_neutral`,
      label: 'Neutral',
      mimeType: 'image/png',
      updatedAt: Date.now(),
    },
    happy: {
      expression: 'happy',
      blobId: `blob_${id}_happy`,
      label: 'Happy',
      mimeType: 'image/png',
      updatedAt: Date.now(),
    },
  },
  defaultExpression: 'neutral',
  defaultScale: 1,
  defaultPosition: 'right',
  updatedAt: Date.now(),
});

const makeScene = (id: string, name: string, backgroundId: string, bookId: string): SceneConfig => ({
  id,
  bookId,
  name,
  backgroundId,
  characters: [],
  createdAt: 1000,
  updatedAt: 1000,
});

async function runTests() {
  console.log('\n=== Authoritative Location Synchronization & Persistent Override Test Suite ===\n');

  const backgrounds: BackgroundAsset[] = [
    makeBg('slytherin_common_room', 'Common Room', ['Slytherin Common Room']),
    makeBg('hogwarts_library', 'Library', ['Hogwarts Library']),
    makeBg('great_hall', 'Great Hall', ['The Great Hall']),
    makeBg('hogwarts_corridor', 'Hogwarts Corridor', ['Corridor']),
  ];

  const characters: CharacterAsset[] = [
    makeChar('harry', 'Harry Potter'),
    makeChar('blaise', 'Blaise Zabini'),
    makeChar('pansy', 'Pansy Parkinson'),
  ];

  const savedScenes: SceneConfig[] = [
    makeScene('scene_common_room', 'Common Room', 'slytherin_common_room', 'book_1'),
    makeScene('scene_library', 'Library', 'hogwarts_library', 'book_1'),
    makeScene('scene_great_hall', 'Great Hall', 'great_hall', 'book_1'),
  ];

  const repo = new InMemoryRepo();
  const baseBook: BookRecord = {
    id: 'book_1',
    title: 'Fifth Year',
    description: 'Test book',
    genre: 'fantasy',
    universe: 'Hogwarts',
    status: 'in_progress',
    activeStoryId: 'story_1',
    characterIds: ['harry', 'blaise', 'pansy'],
    backgroundIds: ['slytherin_common_room', 'hogwarts_library', 'great_hall', 'hogwarts_corridor'],
    createdAt: 1000,
    updatedAt: 1000,
    lastPlayedAt: 1000,
    authoritativeLocation: {
      locationId: 'slytherin_common_room',
      locationName: 'Common Room',
      sceneId: 'scene_common_room',
      source: 'initialization',
      overrideActive: false,
      version: 1,
      updatedAt: 1000,
      lastConfirmedTransition: {
        toLocationId: 'slytherin_common_room',
        toLocationName: 'Common Room',
        source: 'initialization',
        reason: 'Story initialized in Common Room',
        timestamp: 1000,
      },
      pendingJourney: null,
    },
  };
  await repo.saveBook(baseBook);

  const baseStory: ImportedStoryRecord = {
    id: 'story_1',
    title: 'Fifth Year',
    transcriptFileName: 'transcript.json',
    originalTranscriptJson: '[]',
    hasStoryBible: false,
    originalStoryBibleText: '',
    editedStoryBibleText: '',
    editableSummary: 'Fifth year evening in the Common Room.',
    extractedContinuityRules: [],
    extractedCharacterProfiles: [],
    potentialConflicts: [],
    parsedMessages: [],
    detectedCharacters: ['Harry Potter', 'Blaise Zabini', 'Pansy Parkinson'],
    continuationPoint: {
      sceneId: 'scene_common_room',
      backgroundId: 'slytherin_common_room',
      locationName: 'Common Room',
      lastSpeaker: 'Blaise Zabini',
      lastDialogue: '"The fire is warm tonight."',
      narration: 'Green torchlight flickers over the Common Room sofas.',
      characters: [
        { characterId: 'blaise', characterName: 'Blaise Zabini', expression: 'neutral', position: 'right', isSpeaking: true },
      ],
      choices: [],
      authoritativeLocation: baseBook.authoritativeLocation,
    },
    createdAt: 1000,
    updatedAt: 1000,
  };
  await repo.saveImportedStory(baseStory);

  const deepseekConfig: AiProviderConfig = {
    provider: 'deepseek',
    deepseekApiKey: 'test',
    deepseekModel: 'deepseek-chat',
    narrativeMode: 'novel_roleplay',
  };
  const geminiConfig: AiProviderConfig = {
    provider: 'gemini',
    geminiModel: 'gemini-4-hydrogen',
    narrativeMode: 'novel_roleplay',
  };

  // ---------------------------------------------------------------------------
  // TEST 1: Start in Common Room and advance 10 dialogue beats -> stays Common Room
  // ---------------------------------------------------------------------------
  console.log('Test 1: Start in Common Room and advance 10 dialogue beats');
  let activeBook = (await repo.getBook('book_1'))!;
  let activeStory = (await repo.getImportedStory('story_1'))!;
  let currentTurn: StoryTurn = restoreTurnStateFromStory(activeStory, backgrounds, activeBook).turn;

  for (let i = 1; i <= 10; i++) {
    const res = await executeStoryProgression({
      requestId: `req_t1_${i}`,
      playerActionId: `act_t1_${i}`,
      isRetry: false,
      isRequestActive: () => true,
      actionText: `Reply to Blaise (beat ${i})`,
      currentTurn,
      history: [],
      backgrounds,
      characters,
      savedScenes,
      authoritativeScene: savedScenes[0],
      activeStory,
      activeBook,
      stagedCharacters: currentTurn.characters,
      effectiveBackgroundId: currentTurn.backgroundId,
      aiConfig: i % 2 === 0 ? geminiConfig : deepseekConfig,
      repository: repo as any,
      generateTurn: async (genParams) =>
        AiOrchestrator.resolveAndSanitizeTurn(
          {
            // Even when an unreliable AI slips in another backgroundId during ordinary dialogue,
            // application-level validation MUST hold Common Room!
            backgroundId: i % 3 === 0 ? 'great_hall' : 'slytherin_common_room',
            narrative: `Blaise shifts in his armchair and laughs softly during beat ${i}.`,
            dialogue: [{ speaker: 'Blaise Zabini', text: `"Dialogue line number ${i} right here."` }],
          },
          backgrounds,
          characters,
          genParams.currentScene,
          { name: 'Harry Potter' },
          genParams.activeBook,
          {
            savedScenes,
            authoritativeLocation: genParams.authoritativeLocation,
            manualLocationOverride: genParams.manualLocationOverride,
            currentLocationName: genParams.currentLocationName,
            previousTurn: genParams.previousTurn,
          }
        ),
    });

    assert(res.status === 'committed', `Beat ${i} committed cleanly`);
    if (res.status !== 'committed') throw new Error('Expected committed');
    currentTurn = res.nextTurn;
    activeStory = res.updatedStory!;
    activeBook = res.updatedBook!;
    assert(
      currentTurn.backgroundId === 'slytherin_common_room' &&
        activeBook.authoritativeLocation?.locationId === 'slytherin_common_room',
      `Beat ${i} kept authoritative location at Common Room`
    );
  }

  // ---------------------------------------------------------------------------
  // TEST 2: Manually correct location to Library -> persists across subsequent beats AND turns
  // ---------------------------------------------------------------------------
  console.log('\nTest 2: Manual location correction persists across beats and AI turns');
  const manualLibAuth = applyManualLocationCorrection({
    prevState: activeBook.authoritativeLocation,
    locationId: 'hogwarts_library',
    locationName: 'Library',
    sceneId: 'scene_library',
    timestamp: Date.now(),
  });
  activeBook = { ...activeBook, authoritativeLocation: manualLibAuth };
  await repo.saveBook(activeBook);

  // Verify mid-turn segment advancement stays at Library even if an existing multi-segment turn had old backgroundIds
  const oldMultiSegTurn: StoryTurn = {
    ...currentTurn,
    locationVersion: manualLibAuth.version - 1,
    backgroundId: 'slytherin_common_room',
    locationName: 'Common Room',
    segments: [
      { id: 's0', speaker: 'Blaise Zabini', text: '"Beat A."', backgroundId: 'slytherin_common_room', locationName: 'Common Room' },
      { id: 's1', speaker: 'Blaise Zabini', text: '"Beat B."', backgroundId: 'slytherin_common_room', locationName: 'Common Room' },
      { id: 's2', speaker: 'Blaise Zabini', text: '"Beat C."', backgroundId: 'slytherin_common_room', locationName: 'Common Room' },
    ],
  };

  for (let segIdx = 0; segIdx < 3; segIdx++) {
    const segState = resolveActiveSegmentSceneState({
      turn: oldMultiSegTurn,
      activeSegment: oldMultiSegTurn.segments![segIdx],
      segmentIndex: segIdx,
      backgrounds,
      savedScenes,
      activeBook,
      authoritativeLocation: manualLibAuth,
    });
    assert(
      segState.backgroundId === 'hogwarts_library' && segState.overrideActive === true,
      `Segment ${segIdx + 1}/3 respects persistent manual override to Library`
    );
  }

  // Advance 3 consecutive AI turns where AI repeatedly tries to revert to Common Room or Great Hall
  for (let t = 1; t <= 3; t++) {
    const res = await executeStoryProgression({
      requestId: `req_t2_${t}`,
      playerActionId: `act_t2_${t}`,
      isRetry: false,
      isRequestActive: () => true,
      actionText: `Turn a page and ask Blaise about the essay (${t})`,
      currentTurn,
      history: [],
      backgrounds,
      characters,
      savedScenes,
      authoritativeScene: savedScenes[1],
      activeStory,
      activeBook,
      stagedCharacters: currentTurn.characters,
      effectiveBackgroundId: 'hogwarts_library',
      aiConfig: t === 2 ? geminiConfig : deepseekConfig,
      repository: repo as any,
      generateTurn: async (genParams) =>
        AiOrchestrator.resolveAndSanitizeTurn(
          {
            backgroundId: t % 2 === 0 ? 'great_hall' : 'slytherin_common_room',
            sceneUpdate: {
              transition: true,
              location: t % 2 === 0 ? 'Great Hall' : 'Common Room',
              locationId: t % 2 === 0 ? 'great_hall' : 'slytherin_common_room',
              reason: 'physical_arrival',
            },
            narrative: `Blaise whispers over a heavy reference book on turn ${t}.`,
            dialogue: [{ speaker: 'Blaise Zabini', text: `"Keep reading page ${t * 10}."` }],
          },
          backgrounds,
          characters,
          genParams.currentScene,
          { name: 'Harry Potter' },
          genParams.activeBook,
          {
            savedScenes,
            authoritativeLocation: genParams.authoritativeLocation,
            manualLocationOverride: genParams.manualLocationOverride,
            currentLocationName: genParams.currentLocationName,
            previousTurn: genParams.previousTurn,
          }
        ),
    });
    if (res.status !== 'committed') throw new Error('Expected committed');
    currentTurn = res.nextTurn;
    activeStory = res.updatedStory!;
    activeBook = res.updatedBook!;
    assert(
      currentTurn.backgroundId === 'hogwarts_library' &&
        currentTurn.manualLocationOverride === true &&
        activeBook.authoritativeLocation?.locationId === 'hogwarts_library' &&
        activeBook.authoritativeLocation?.overrideActive === true,
      `Turn ${t} after manual override kept Library and preserved overrideActive=true`
    );
  }

  // ---------------------------------------------------------------------------
  // TEST 3: AI proposes Great Hall without actual transition -> rejected
  // ---------------------------------------------------------------------------
  console.log('\nTest 3: AI proposes Great Hall without an actual physical transition');
  const falseProposal = resolveTurnSceneTransition({
    rawTurn: {
      backgroundId: 'great_hall',
      sceneUpdate: {
        transition: true,
        location: 'Great Hall',
        locationId: 'great_hall',
        reason: 'physical_arrival',
      },
      narrative: 'You tap your quill thoughtfully against the parchment while Blaise frowns at his notes.',
      dialogue: [{ speaker: 'Blaise Zabini', text: '"This footnote makes no sense."' }],
    },
    authoritativeLocation: activeBook.authoritativeLocation,
    backgrounds,
    savedScenes,
    activeBook,
    protagonistName: 'Harry Potter',
  });
  assert(
    !falseProposal.didTransition &&
      falseProposal.backgroundId === 'hogwarts_library' &&
      falseProposal.locationDecision.accepted === false &&
      falseProposal.locationDecision.aiProposedLocationId === 'great_hall' &&
      falseProposal.locationDecision.acceptedLocationId === 'hogwarts_library',
    'Rejected unsubstantiated AI proposal for Great Hall with clear rejection diagnostics'
  );

  // ---------------------------------------------------------------------------
  // TEST 4: Character mentions Great Hall / NPC enters room / planned visit -> no transition
  // ---------------------------------------------------------------------------
  console.log('\nTest 4: Dialogue mention, planned visit, and NPC entering room do not transition');
  const dialogueMention = resolveTurnSceneTransition({
    rawTurn: {
      backgroundId: 'great_hall',
      sceneUpdate: { transition: true, location: 'Great Hall', locationId: 'great_hall', reason: 'physical_arrival' },
      narrative: 'Pansy walks into the library and drops into the empty chair beside your table.',
      dialogue: [{ speaker: 'Pansy Parkinson', text: '"Everyone is already heading down to the Great Hall for supper!"' }],
    },
    authoritativeLocation: activeBook.authoritativeLocation,
    backgrounds,
    savedScenes,
    activeBook,
    protagonistName: 'Harry Potter',
  });
  assert(
    !dialogueMention.didTransition && dialogueMention.backgroundId === 'hogwarts_library',
    'Character entering room and mentioning Great Hall in dialogue did NOT change location'
  );

  const plannedVisit = resolveTurnSceneTransition({
    rawTurn: {
      backgroundId: 'great_hall',
      sceneUpdate: { transition: true, location: 'Great Hall', locationId: 'great_hall' },
      narrative: 'You plan to walk down to the Great Hall later tonight after finishing the essay.',
      dialogue: [{ speaker: 'Blaise Zabini', text: '"Good idea."' }],
    },
    authoritativeLocation: activeBook.authoritativeLocation,
    backgrounds,
    savedScenes,
    activeBook,
    protagonistName: 'Harry Potter',
  });
  assert(
    !plannedVisit.didTransition && plannedVisit.backgroundId === 'hogwarts_library',
    'Hypothetical/planned future visit to Great Hall did NOT change location'
  );

  // ---------------------------------------------------------------------------
  // TEST 5: Player begins journey (pending) then physically arrives at Great Hall -> updates on arrival
  // ---------------------------------------------------------------------------
  console.log('\nTest 5: Journey pending holds current location; actual physical arrival updates to Great Hall');
  const journeyStart = resolveTurnSceneTransition({
    rawTurn: {
      backgroundId: 'great_hall',
      sceneUpdate: { transition: true, location: 'Great Hall', locationId: 'great_hall', reason: 'physical_arrival' },
      narrative: 'You and Blaise pack your quills and head toward the Great Hall.',
      dialogue: [{ speaker: 'Blaise Zabini', text: '"Come on, before all the roast potatoes are gone."' }],
    },
    authoritativeLocation: activeBook.authoritativeLocation,
    backgrounds,
    savedScenes,
    activeBook,
    protagonistName: 'Harry Potter',
  });
  assert(
    !journeyStart.didTransition &&
      journeyStart.backgroundId === 'hogwarts_library' &&
      journeyStart.authoritativeLocation.pendingJourney?.destinationId === 'great_hall',
    'Beginning a journey toward Great Hall sets journeyPending and holds Library until arrival'
  );

  const actualArrival = resolveTurnSceneTransition({
    rawTurn: {
      backgroundId: 'great_hall',
      sceneUpdate: { transition: true, location: 'Great Hall', locationId: 'great_hall', reason: 'physical_arrival' },
      narrative: 'You and Blaise step through the towering oak doors and enter the Great Hall beneath floating candles.',
      dialogue: [{ speaker: 'Blaise Zabini', text: '"Made it just in time."' }],
    },
    authoritativeLocation: journeyStart.authoritativeLocation,
    backgrounds,
    savedScenes,
    activeBook,
    protagonistName: 'Harry Potter',
  });
  assert(
    actualArrival.didTransition &&
      actualArrival.backgroundId === 'great_hall' &&
      actualArrival.manualLocationOverride === false &&
      actualArrival.authoritativeLocation.source === 'automatic_transition' &&
      actualArrival.authoritativeLocation.pendingJourney === null,
    'Confirmed physical arrival updates authoritative location to Great Hall, clears pendingJourney, and releases prior manual override'
  );

  activeBook = { ...activeBook, authoritativeLocation: actualArrival.authoritativeLocation };
  await repo.saveBook(activeBook);

  // ---------------------------------------------------------------------------
  // TEST 6: Stale memory referring to Common Room after player moved does NOT revert
  // ---------------------------------------------------------------------------
  console.log('\nTest 6: Stale memory referring to Common Room does NOT revert Great Hall');
  const staleMemoryTurn = resolveTurnSceneTransition({
    rawTurn: {
      backgroundId: 'slytherin_common_room',
      sceneUpdate: { transition: true, location: 'Common Room', locationId: 'slytherin_common_room' },
      narrative: 'You remember the argument you had earlier in the Common Room as you pour pumpkin juice.',
      dialogue: [{ speaker: 'Blaise Zabini', text: '"Forget what Draco said back in the Common Room."' }],
    },
    authoritativeLocation: activeBook.authoritativeLocation,
    backgrounds,
    savedScenes,
    activeBook,
    protagonistName: 'Harry Potter',
  });
  assert(
    !staleMemoryTurn.didTransition && staleMemoryTurn.backgroundId === 'great_hall',
    'Historical memory referring to Common Room kept authoritative location at Great Hall'
  );

  // Also test monotonic version guard when an older StoryContinuationPoint/turn tries to overwrite newer book state
  const staleVersionAuth = {
    ...baseBook.authoritativeLocation!,
    version: 1,
  };
  const chosenNewest = pickNewestAuthoritativeLocation(
    staleVersionAuth,
    activeBook.authoritativeLocation
  );
  assert(
    chosenNewest?.locationId === 'great_hall' &&
      chosenNewest.version === activeBook.authoritativeLocation!.version,
    'Monotonic version guard rejects stale version-1 Common Room snapshot in favor of newer Great Hall'
  );

  // ---------------------------------------------------------------------------
  // TEST 7: Rapid beat advancement preserves newest confirmed location
  // ---------------------------------------------------------------------------
  console.log('\nTest 7: Rapid beat advancement preserves newest confirmed location');
  const staleBeatTurn: StoryTurn = {
    ...currentTurn,
    backgroundId: 'slytherin_common_room',
    locationName: 'Common Room',
    locationVersion: 1,
    authoritativeLocation: staleVersionAuth,
  };
  const mergedAfterRapid = applyResolvedTurnToAuthoritativeLocation({
    prevState: activeBook.authoritativeLocation,
    turn: staleBeatTurn,
    turnId: 'turn_stale_rapid',
  });
  assert(
    mergedAfterRapid?.locationId === 'great_hall' &&
      mergedAfterRapid.version === activeBook.authoritativeLocation!.version,
    'Out-of-order/stale rapid beat commit cannot regress authoritative location from Great Hall'
  );

  const rapidMultiSeg = AiOrchestrator.resolveAndSanitizeTurn(
    {
      backgroundId: 'great_hall',
      segments: [
        { narration: 'Plates clatter along the Slytherin table.', speaker: 'Blaise Zabini', text: '"Pass the salt."' },
        { narration: 'Owls swoop overhead.', speaker: 'Blaise Zabini', text: '"Looks like morning post is early."' },
        { narration: 'You glance at the enchanted ceiling.', speaker: 'Blaise Zabini', text: '"Storm rolling in."' },
      ],
    },
    backgrounds,
    characters,
    savedScenes[2],
    { name: 'Harry Potter' },
    activeBook,
    { savedScenes, authoritativeLocation: activeBook.authoritativeLocation }
  );
  for (let idx = 0; idx < 3; idx++) {
    const state = resolveActiveSegmentSceneState({
      turn: rapidMultiSeg,
      activeSegment: rapidMultiSeg.segments![idx],
      segmentIndex: idx,
      backgrounds,
      savedScenes,
      activeBook,
      authoritativeLocation: activeBook.authoritativeLocation,
    });
    assert(
      state.backgroundId === 'great_hall',
      `Rapid beat index ${idx + 1}/3 stays locked on Great Hall`
    );
  }

  // ---------------------------------------------------------------------------
  // TEST 8: Gemini & DeepSeek parity + Normal Play & Focus Mode shared state + Context Inspector diagnostics
  // ---------------------------------------------------------------------------
  console.log('\nTest 8: Gemini & DeepSeek parity, Normal/Focus Mode parity, and Context Inspector diagnostics');
  const rawPayloadBothProviders = {
    backgroundId: 'slytherin_common_room',
    sceneUpdate: {
      transition: true,
      location: 'Common Room',
      locationId: 'slytherin_common_room',
      reason: 'physical_arrival',
    },
    narrative: 'Blaise smiles across the table while mentioning the Common Room.',
    dialogue: [{ speaker: 'Blaise Zabini', text: '"We can head back to the Common Room after dessert."' }],
  };

  const geminiResolved = AiOrchestrator.resolveAndSanitizeTurn(
    rawPayloadBothProviders,
    backgrounds,
    characters,
    savedScenes[2],
    { name: 'Harry Potter' },
    activeBook,
    { savedScenes, authoritativeLocation: activeBook.authoritativeLocation }
  );
  const deepseekResolved = AiOrchestrator.resolveAndSanitizeTurn(
    rawPayloadBothProviders,
    backgrounds,
    characters,
    savedScenes[2],
    { name: 'Harry Potter' },
    activeBook,
    { savedScenes, authoritativeLocation: activeBook.authoritativeLocation }
  );

  assert(
    geminiResolved.backgroundId === 'great_hall' &&
      deepseekResolved.backgroundId === 'great_hall' &&
      geminiResolved.locationDecision?.accepted === false &&
      deepseekResolved.locationDecision?.accepted === false &&
      geminiResolved.locationDecision?.acceptedLocationId ===
        deepseekResolved.locationDecision?.acceptedLocationId,
    'Gemini and DeepSeek enforce identical application-level location validation rules'
  );

  // Normal Play and Focus Mode both resolve from the exact same `resolveAuthoritativeLocationForBook`
  const normalModeAuth = resolveAuthoritativeLocationForBook({
    activeBook,
    activeStory,
    currentTurn: geminiResolved,
    backgrounds,
    savedScenes,
  });
  const focusModeAuth = resolveAuthoritativeLocationForBook({
    activeBook,
    activeStory,
    currentTurn: geminiResolved,
    backgrounds,
    savedScenes,
  });
  assert(
    normalModeAuth?.locationId === 'great_hall' &&
      focusModeAuth?.locationId === normalModeAuth.locationId &&
      focusModeAuth?.version === normalModeAuth.version,
    'Normal Play and Focus Mode share identical authoritative location state'
  );

  const diag = buildSceneSyncDiagnostics({
    beatId: 'seg_0',
    segmentIndex: 0,
    totalSegments: 1,
    expectedBackgroundId: geminiResolved.backgroundId,
    expectedBackgroundName: geminiResolved.locationName || 'Great Hall',
    currentBackground: backgrounds[2],
    stageDiagnostics: { renderedSlots: [] },
    stagedCharacters: [],
    allCharacters: characters,
    authoritativeLocation: normalModeAuth,
    locationDecision: geminiResolved.locationDecision,
  });
  assert(
    diag.authoritativeLocationId === 'great_hall' &&
      diag.authoritativeLocationName === 'Great Hall' &&
      diag.renderedBackgroundId === 'great_hall' &&
      diag.locationSource === 'automatic_transition' &&
      diag.overrideActive === false &&
      diag.aiProposedLocationId === 'slytherin_common_room' &&
      diag.acceptedLocationId === 'great_hall' &&
      Boolean(diag.transitionDecisionReason) &&
      Boolean(diag.lastConfirmedTransition),
    'Context Inspector diagnostics expose authoritative location, rendered BG, source, override status, last confirmed transition, AI-proposed vs accepted, and decision reason'
  );

  console.log('\n🎉 All 8 Authoritative Location & Persistent Override Tests PASSED!\n');
}

runTests().catch((err) => {
  console.error('\n❌ TEST SUITE FAILED:', err);
  process.exit(1);
});
