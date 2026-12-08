import { DeepSeekParser } from '../src/services/deepseekParser';
import { AiOrchestrator } from '../src/services/aiOrchestrator';
import {
  areLocationsEquivalent,
  resolveActiveSegmentSceneState,
  resolveTurnSceneTransition,
} from '../src/services/sceneTransitionService';
import { findAuthoritativeSceneForPlay } from '../src/services/scenePersistenceService';
import {
  detectMissingAssetsForTurn,
  normalizeAssetSlug,
  resolveBackgroundAsset,
} from '../src/services/assetMatcher';
import {
  executeStoryProgression,
  restoreTurnStateFromStory,
} from '../src/services/storyProgressionController';
import {
  createEmptyStoryMemoryState,
  retrieveRelevantMemoryForPrompt,
} from '../src/services/storyMemoryService';
import {
  AiProviderConfig,
  BackgroundAsset,
  BookRecord,
  CharacterAsset,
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

class InMemoryRepo {
  public stories = new Map<string, ImportedStoryRecord>();
  public books = new Map<string, BookRecord>();

  async saveImportedStory(story: ImportedStoryRecord) {
    this.stories.set(story.id, JSON.parse(JSON.stringify(story)));
  }

  async saveBook(book: BookRecord) {
    this.books.set(book.id, JSON.parse(JSON.stringify(book)));
  }

  async getImportedStory(id: string): Promise<ImportedStoryRecord | null> {
    const s = this.stories.get(id);
    return s ? JSON.parse(JSON.stringify(s)) : null;
  }

  async getBook(id: string): Promise<BookRecord | null> {
    const b = this.books.get(id);
    return b ? JSON.parse(JSON.stringify(b)) : null;
  }
}

const makeBg = (id: string, name: string, aliases: string[] = []): BackgroundAsset => ({
  id,
  name,
  aliases,
  blobId: `blob_${id}`,
  tags: [],
  scaleMode: 'cover',
  focalPoint: { x: 50, y: 50 },
  zoom: 1,
  mimeType: 'image/png',
  fileSize: 100,
  updatedAt: 1,
});

const backgrounds: BackgroundAsset[] = [
  makeBg('hogwarts_corridor', 'Hogwarts Corridor', ['corridor', 'stone corridor']),
  makeBg('great_hall', 'Great Hall', ['the great hall']),
  makeBg('hogwarts_library', 'Hogwarts Library', ['library']),
  makeBg('hogwarts_castle', 'Hogwarts Castle'),
  makeBg('platform_9_3_4', 'Platform 9¾', ['platform nine and three quarters']),
  makeBg('kings_cross_station', "King's Cross Station"),
  makeBg('platform_9', 'Platform 9'),
];

const characters: CharacterAsset[] = [
  {
    id: 'blaise',
    name: 'Blaise Zabini',
    aliases: ['Blaise'],
    age: '15',
    currentAge: 15,
    currentAppearanceAge: 15,
    ageProgressionPolicy: 'keep_previous',
    defaultExpression: 'neutral',
    defaultScale: 1,
    defaultPosition: 'right',
    expressions: {
      neutral: {
        expression: 'neutral',
        label: 'Neutral',
        blobId: 'blob_blaise_neutral',
        mimeType: 'image/png',
        updatedAt: 1,
      },
    },
    tags: [],
    updatedAt: 1,
  },
];

const makeScene = (id: string, name: string, bgId: string, bookId: string): SceneConfig => ({
  id,
  name,
  bookId,
  backgroundId: bgId,
  lighting: 'day',
  characters: [
    {
      characterId: 'blaise',
      characterName: 'Blaise Zabini',
      expression: 'neutral',
      position: 'right',
      scale: 0.92,
    },
  ],
  characterOverrides: {},
  createdAt: 100,
  updatedAt: 100,
});

const aiConfig: AiProviderConfig = {
  provider: 'deepseek',
  deepseekApiKey: 'test-key-redacted',
  deepseekBaseUrl: 'https://api.deepseek.com',
  deepseekModel: 'deepseek-chat',
};

function makeBookAndStory(bookId: string, storyId: string, title: string): {
  book: BookRecord;
  story: ImportedStoryRecord;
} {
  const book: BookRecord = {
    id: bookId,
    title,
    description: '',
    genre: 'Fantasy',
    universe: 'Wizarding World',
    status: 'in_progress',
    activeStoryId: storyId,
    backgroundIds: backgrounds.map((b) => b.id),
    characterIds: ['blaise'],
    characterAgeStates: {
      blaise: {
        characterId: 'blaise',
        currentAge: 15,
        currentAppearanceAge: 15,
        ageStatus: 'known',
        ageProgressionPolicy: 'keep_previous',
        updatedAt: 1000,
      },
    },
    createdAt: 1000,
    updatedAt: 1000,
    lastPlayedAt: 1000,
  };

  const baseMem = createEmptyStoryMemoryState(1000);
  const story: ImportedStoryRecord = {
    id: storyId,
    title,
    transcriptFileName: 'transcript.json',
    originalTranscriptJson: '[]',
    hasStoryBible: true,
    originalStoryBibleText: 'PRESERVED STORY BIBLE: Hogwarts Fifth Year.',
    editedStoryBibleText: 'PRESERVED STORY BIBLE: Hogwarts Fifth Year.',
    hasGameBible: true,
    gameBibleText: 'PRESERVED GAME BIBLE: Natural pacing.',
    editableSummary: 'Starter corridor conversation with Blaise.',
    extractedContinuityRules: [],
    extractedCharacterProfiles: [],
    potentialConflicts: [],
    parsedMessages: [
      {
        id: 'm1',
        role: 'assistant',
        speaker: 'Blaise Zabini',
        narrative: 'Rain taps softly against the high lancet windows of the empty corridor.',
        content: '"Breakfast starts in five minutes, unless you plan to skip it."',
      },
    ],
    detectedCharacters: ['Blaise Zabini'],
    storyMemory: {
      ...baseMem,
      agreements: [
        {
          id: 'agr_1',
          summary: 'Agreed to meet Blaise before Potions.',
          participants: ['Player', 'Blaise Zabini'],
          conditions: [],
          obligations: [],
          status: 'active',
          statusHistory: [{ status: 'active', timestamp: 1000 }],
          sourceTurnIds: ['t0'],
          sourceMessageIds: ['m1'],
          createdAt: 1000,
          updatedAt: 1000,
        },
      ],
      facts: [
        {
          id: 'fact_1',
          category: 'settled_fact',
          summary: 'Player carries a silver pocket watch.',
          subjects: ['Player'],
          knownBy: ['Player'],
          sourceTurnIds: ['t0'],
          sourceMessageIds: ['m1'],
          createdAt: 1000,
          updatedAt: 1000,
        },
      ],
      currentLocation: 'Hogwarts Corridor',
      currentLocationId: 'hogwarts_corridor',
    },
    continuationPoint: {
      lastSpeaker: 'Blaise Zabini',
      lastDialogue: '"Breakfast starts in five minutes, unless you plan to skip it."',
      narration: 'Rain taps softly against the high lancet windows of the empty corridor.',
      sceneId: `scene_corridor_${bookId}`,
      backgroundId: 'hogwarts_corridor',
      locationName: 'Hogwarts Corridor',
      locationDescription: 'Torchlit stone passageway.',
      lighting: 'day',
      characters: [
        {
          characterId: 'blaise',
          characterName: 'Blaise Zabini',
          expression: 'neutral',
          position: 'right',
          scale: 0.92,
        },
      ],
    },
    createdAt: 1000,
    updatedAt: 1000,
  };

  return { book, story };
}

async function runTests() {
  console.log('Running Scene Transitions & Physical Location Sync Tests...\n');

  const repo = new InMemoryRepo();
  const { book: bookA, story: storyA } = makeBookAndStory('book_a', 'story_a', 'Fifth Year');
  const { book: bookB, story: storyB } = makeBookAndStory('book_b', 'story_b', 'Parallel Book');
  await repo.saveBook(bookA);
  await repo.saveImportedStory(storyA);
  await repo.saveBook(bookB);
  await repo.saveImportedStory(storyB);

  const savedScenesA: SceneConfig[] = [
    makeScene('scene_corridor_book_a', 'Hogwarts Corridor', 'hogwarts_corridor', 'book_a'),
    makeScene('scene_great_hall_book_a', 'Great Hall', 'great_hall', 'book_a'),
    makeScene('scene_library_book_a', 'Hogwarts Library', 'hogwarts_library', 'book_a'),
  ];

  // ---------------------------------------------------------------------------
  // TEST 1: Moving from Corridor -> Great Hall updates active scene & background
  // ---------------------------------------------------------------------------
  const initialTurn: StoryTurn = {
    sceneId: 'scene_corridor_book_a',
    backgroundId: 'hogwarts_corridor',
    locationName: 'Hogwarts Corridor',
    locationDescription: 'Torchlit stone passageway.',
    lighting: 'day',
    characters: storyA.continuationPoint.characters,
    speaker: 'Blaise Zabini',
    dialogue: '"Breakfast starts in five minutes."',
    narration: 'Rain taps softly against the high lancet windows of the empty corridor.',
  };

  const turn1Res = await executeStoryProgression({
    requestId: 'req_t1',
    playerActionId: 'act_t1',
    isRetry: false,
    isRequestActive: () => true,
    actionText: 'Walk down the stairs and enter the Great Hall with Blaise.',
    currentTurn: initialTurn,
    history: [{ speaker: 'Blaise Zabini', dialogue: initialTurn.dialogue, narration: initialTurn.narration }],
    backgrounds,
    characters,
    savedScenes: savedScenesA,
    authoritativeScene: savedScenesA[0],
    activeStory: storyA,
    activeBook: bookA,
    stagedCharacters: initialTurn.characters,
    effectiveBackgroundId: 'hogwarts_corridor',
    aiConfig,
    repository: repo as any,
    generateTurn: async () =>
      AiOrchestrator.resolveAndSanitizeTurn(
        {
          backgroundId: 'great_hall',
          locationName: 'Great Hall',
          locationDescription: 'Four long house tables under an enchanted ceiling.',
          sceneUpdate: {
            transition: true,
            location: 'Great Hall',
            previousLocation: 'Hogwarts Corridor',
            locationId: 'great_hall',
            reason: 'physical_arrival',
          },
          narrative: 'You push open the heavy oak doors and step into the vaulted Great Hall.',
          dialogue: [{ speaker: 'Blaise Zabini', text: '"Right on time. Smells like toasted kippers."' }],
          choices: [{ id: 'c1', text: 'Head toward the Library' }],
        },
        backgrounds,
        characters,
        { ...savedScenesA[0], backgroundId: 'hogwarts_corridor', name: 'Hogwarts Corridor' },
        undefined,
        bookA,
        {
          savedScenes: savedScenesA,
          currentLocationName: 'Hogwarts Corridor',
        }
      ),
  });

  if (turn1Res.status !== 'committed') {
    throw new Error(`Expected Test 1 committed status, got ${turn1Res.status}`);
  }
  assert(turn1Res.nextTurn.backgroundId === 'great_hall', 'Test 1 background updated to great_hall');
  assert(turn1Res.nextTurn.locationName === 'Great Hall', 'Test 1 locationName updated to Great Hall');
  assert(
    turn1Res.nextTurn.sceneId === 'scene_great_hall_book_a',
    'Test 1 sceneId updated to destination SceneConfig scene_great_hall_book_a'
  );
  assert(
    turn1Res.updatedStory?.continuationPoint.backgroundId === 'great_hall' &&
      turn1Res.updatedStory?.continuationPoint.locationName === 'Great Hall',
    'Test 1 continuationPoint persisted Great Hall location'
  );

  // Verify findAuthoritativeSceneForPlay does NOT cling to stale explicitSceneId when backgroundId changed
  const authAfterT1 = findAuthoritativeSceneForPlay(savedScenesA, bookA, {
    explicitSceneId: 'scene_corridor_book_a',
    backgroundId: turn1Res.nextTurn.backgroundId,
    locationName: turn1Res.nextTurn.locationName,
  });
  assert(
    authAfterT1?.id === 'scene_great_hall_book_a' && authAfterT1?.backgroundId === 'great_hall',
    'Root-cause regression guard: stale explicitSceneId must NOT pull Great Hall back to Corridor'
  );

  // ---------------------------------------------------------------------------
  // TEST 2: Moving from Great Hall -> Library + Sub-location specificity check
  // ---------------------------------------------------------------------------
  const storyAfterT1 = turn1Res.updatedStory!;
  const turn2Res = await executeStoryProgression({
    requestId: 'req_t2',
    playerActionId: 'act_t2',
    isRetry: false,
    isRequestActive: () => true,
    actionText: 'Leave breakfast and walk upstairs to the Hogwarts Library.',
    currentTurn: turn1Res.nextTurn,
    history: [{ speaker: 'Blaise Zabini', dialogue: '"Right on time."' }],
    backgrounds,
    characters,
    savedScenes: savedScenesA,
    authoritativeScene: savedScenesA[1],
    activeStory: storyAfterT1,
    activeBook: bookA,
    stagedCharacters: turn1Res.nextTurn.characters,
    effectiveBackgroundId: 'great_hall',
    aiConfig,
    repository: repo as any,
    generateTurn: async () =>
      AiOrchestrator.resolveAndSanitizeTurn(
        {
          // Deliberately keep stale top-level backgroundId to prove sceneUpdate overrides stale backgroundId!
          backgroundId: 'great_hall',
          sceneUpdate: {
            transition: true,
            location: 'Hogwarts Library',
            previousLocation: 'Great Hall',
            locationId: 'hogwarts_library',
            reason: 'physical_arrival',
          },
          narrative: 'You climb two marble staircases and slip through the quiet archway into the Hogwarts Library.',
          dialogue: [{ speaker: 'Blaise Zabini', text: '"Keep your voice down; Madam Pince has ears like a hawk."' }],
        },
        backgrounds,
        characters,
        savedScenesA[1],
        undefined,
        bookA,
        {
          savedScenes: savedScenesA,
          currentLocationName: 'Great Hall',
        }
      ),
  });

  if (turn2Res.status !== 'committed') {
    throw new Error(`Expected Test 2 committed status, got ${turn2Res.status}`);
  }
  assert(
    turn2Res.nextTurn.backgroundId === 'hogwarts_library' &&
      turn2Res.nextTurn.sceneId === 'scene_library_book_a',
    'Test 2 updated cleanly from Great Hall -> Hogwarts Library even when raw backgroundId echoed Great Hall'
  );

  // Sub-location specificity check: Castle != Corridor != Great Hall != Library, Platform 9¾ != King's Cross != Platform 9
  assert(
    !areLocationsEquivalent('Hogwarts Castle', 'Hogwarts Corridor') &&
      !areLocationsEquivalent('Hogwarts Corridor', 'Great Hall') &&
      !areLocationsEquivalent('Great Hall', 'Hogwarts Library'),
    'Distinct Hogwarts sub-locations never collapse together'
  );
  assert(
    normalizeAssetSlug('Platform 9¾') === 'platform_9_3_4' &&
      normalizeAssetSlug('Platform 9') === 'platform_9' &&
      !areLocationsEquivalent('Platform 9¾', 'Platform 9') &&
      !areLocationsEquivalent('Platform 9¾', "King's Cross Station"),
    'Platform 9¾ stays completely distinct from Platform 9 and King’s Cross Station'
  );
  const resolvedPlat = resolveBackgroundAsset(undefined, 'Platform 9¾', backgrounds);
  assert(resolvedPlat?.id === 'platform_9_3_4', 'resolveBackgroundAsset selects exact Platform 9¾ background');

  // ---------------------------------------------------------------------------
  // TEST 3: Dialogue mentioning another location MUST NOT trigger transition
  // ---------------------------------------------------------------------------
  const storyAfterT2 = turn2Res.updatedStory!;
  const locHistoryCountAfterT2 = storyAfterT2.storyMemory?.locationHistory?.length || 0;
  assert(locHistoryCountAfterT2 === 2, 'Story Memory logged exactly 2 physical transitions so far');

  const turn3Res = await executeStoryProgression({
    requestId: 'req_t3',
    playerActionId: 'act_t3',
    isRetry: false,
    isRequestActive: () => true,
    actionText: 'Ask Blaise if we need to visit Hogsmeade later.',
    currentTurn: turn2Res.nextTurn,
    history: [{ speaker: 'Blaise Zabini', dialogue: '"Keep your voice down."' }],
    backgrounds,
    characters,
    savedScenes: savedScenesA,
    authoritativeScene: savedScenesA[2],
    activeStory: storyAfterT2,
    activeBook: bookA,
    stagedCharacters: turn2Res.nextTurn.characters,
    effectiveBackgroundId: 'hogwarts_library',
    aiConfig,
    repository: repo as any,
    generateTurn: async () =>
      AiOrchestrator.resolveAndSanitizeTurn(
        {
          // Even if AI puts Hogsmeade or Great Hall as backgroundId, dialogue_mention keeps Library!
          backgroundId: 'great_hall',
          sceneUpdate: {
            transition: false,
            location: 'Hogwarts Library',
            reason: 'dialogue_mention',
          },
          narrative: 'Blaise taps an ancient leather folio without looking up.',
          dialogue: [
            {
              speaker: 'Blaise Zabini',
              text: '"We can head down to the Great Hall after lunch, and maybe Hogsmeade on Saturday."',
            },
          ],
        },
        backgrounds,
        characters,
        savedScenesA[2],
        undefined,
        bookA,
        {
          savedScenes: savedScenesA,
          currentLocationName: 'Hogwarts Library',
        }
      ),
  });

  if (turn3Res.status !== 'committed') {
    throw new Error(`Expected Test 3 committed status, got ${turn3Res.status}`);
  }
  assert(
    turn3Res.nextTurn.backgroundId === 'hogwarts_library',
    'Test 3: dialogue mention of Great Hall & Hogsmeade kept background at Hogwarts Library'
  );
  assert(
    (turn3Res.updatedStory?.storyMemory?.locationHistory?.length || 0) === locHistoryCountAfterT2,
    'Test 3: Story Memory did NOT log dialogue mention as a location transition'
  );

  // ---------------------------------------------------------------------------
  // TEST 4: Recalling a past location MUST NOT trigger transition
  // ---------------------------------------------------------------------------
  const storyAfterT3 = turn3Res.updatedStory!;
  const turn4Res = await executeStoryProgression({
    requestId: 'req_t4',
    playerActionId: 'act_t4',
    isRetry: false,
    isRequestActive: () => true,
    actionText: 'Think back to Platform 9¾ at the start of term.',
    currentTurn: turn3Res.nextTurn,
    history: [],
    backgrounds,
    characters,
    savedScenes: savedScenesA,
    authoritativeScene: savedScenesA[2],
    activeStory: storyAfterT3,
    activeBook: bookA,
    stagedCharacters: turn3Res.nextTurn.characters,
    effectiveBackgroundId: 'hogwarts_library',
    aiConfig,
    repository: repo as any,
    generateTurn: async () =>
      AiOrchestrator.resolveAndSanitizeTurn(
        {
          backgroundId: 'platform_9_3_4',
          sceneUpdate: {
            transition: true, // Even if a confused model flagged transition:true, reason 'memory_recall' blocks it!
            location: 'Platform 9¾',
            reason: 'memory_recall',
          },
          narrative: 'You briefly remember the billowing scarlet steam of the Express back at Platform 9¾ before focusing on your parchment again.',
          dialogue: [{ speaker: 'Blaise Zabini', text: '"Focus. Look at paragraph three."' }],
        },
        backgrounds,
        characters,
        savedScenesA[2],
        undefined,
        bookA,
        {
          savedScenes: savedScenesA,
          currentLocationName: 'Hogwarts Library',
        }
      ),
  });

  if (turn4Res.status !== 'committed') {
    throw new Error(`Expected Test 4 committed status, got ${turn4Res.status}`);
  }
  assert(
    turn4Res.nextTurn.backgroundId === 'hogwarts_library',
    'Test 4: memory recall of Platform 9¾ kept background at Hogwarts Library'
  );
  assert(
    (turn4Res.updatedStory?.storyMemory?.locationHistory?.length || 0) === locHistoryCountAfterT2,
    'Test 4: Story Memory did NOT log memory recall as a physical transition'
  );

  // ---------------------------------------------------------------------------
  // TEST 5: Movement within the same room MUST NOT trigger transition
  // ---------------------------------------------------------------------------
  const turn5Res = resolveTurnSceneTransition({
    rawTurn: {
      backgroundId: 'hogwarts_library',
      sceneUpdate: {
        transition: false,
        location: 'Hogwarts Library',
        reason: 'within_same_location',
      },
    },
    currentScene: savedScenesA[2],
    backgrounds,
    savedScenes: savedScenesA,
    activeBook: bookA,
    currentLocationName: 'Hogwarts Library',
  });

  assert(
    !turn5Res.didTransition && turn5Res.backgroundId === 'hogwarts_library',
    'Test 5: within_same_location movement preserves Hogwarts Library without fake transition'
  );

  // ---------------------------------------------------------------------------
  // TEST 6: Multi-segment turn transitions visually at exact arrival segment
  //         across BOTH NARRATIVE and DIALOGUE presentation stages
  // ---------------------------------------------------------------------------
  const multiSegRaw = DeepSeekParser.sanitizeLiveResponse(
    {
      backgroundId: 'great_hall',
      sceneUpdate: {
        transition: true,
        location: 'Great Hall',
        previousLocation: 'Hogwarts Corridor',
        locationId: 'great_hall',
        reason: 'physical_arrival',
      },
      segments: [
        {
          narration: 'Blaise adjusts his cuffs in the shadowy corridor.',
          speaker: 'Blaise Zabini',
          text: '"Ready to face the noisy crowd?"',
        },
        {
          narration: 'You both step through the oak doors and arrive in the Great Hall beneath floating candles.',
          speaker: 'Blaise Zabini',
          text: '"Look at that ceiling tonight."',
        },
        {
          narration: 'Students murmur along the Slytherin table.',
          speaker: 'Blaise Zabini',
          text: '"Let us grab two seats near the end."',
        },
      ],
    },
    characters,
    'Harry'
  );

  const resolvedMultiSeg = AiOrchestrator.resolveAndSanitizeTurn(
    multiSegRaw,
    backgrounds,
    characters,
    savedScenesA[0],
    undefined,
    bookA,
    {
      savedScenes: savedScenesA,
      currentLocationName: 'Hogwarts Corridor',
    }
  );

  assert(Boolean(resolvedMultiSeg.segments && resolvedMultiSeg.segments.length === 3), 'Test 6 has 3 segments');

  const seg0State = resolveActiveSegmentSceneState({
    turn: resolvedMultiSeg,
    activeSegment: resolvedMultiSeg.segments![0],
    segmentIndex: 0,
    backgrounds,
    savedScenes: savedScenesA,
    activeBook: bookA,
  });
  const seg1State = resolveActiveSegmentSceneState({
    turn: resolvedMultiSeg,
    activeSegment: resolvedMultiSeg.segments![1],
    segmentIndex: 1,
    backgrounds,
    savedScenes: savedScenesA,
    activeBook: bookA,
  });
  const seg2State = resolveActiveSegmentSceneState({
    turn: resolvedMultiSeg,
    activeSegment: resolvedMultiSeg.segments![2],
    segmentIndex: 2,
    backgrounds,
    savedScenes: savedScenesA,
    activeBook: bookA,
  });

  assert(
    seg0State.backgroundId === 'hogwarts_corridor',
    'Test 6 Beat 0 (still in corridor before arrival) renders hogwarts_corridor'
  );
  assert(
    seg1State.backgroundId === 'great_hall' && seg1State.sceneId === 'scene_great_hall_book_a',
    'Test 6 Beat 1 (physical arrival segment) switches stage to great_hall synchronously'
  );
  assert(
    seg2State.backgroundId === 'great_hall',
    'Test 6 Beat 2 inherits great_hall after arrival'
  );

  // ---------------------------------------------------------------------------
  // TEST 7: Destination without background asset preserves destination slug
  //         (NEVER falls back to unrelated background) + triggers SceneInitModal detection
  // ---------------------------------------------------------------------------
  const missingDestTurn = AiOrchestrator.resolveAndSanitizeTurn(
    {
      sceneUpdate: {
        transition: true,
        location: 'Astronomy Tower',
        previousLocation: 'Hogwarts Library',
        locationId: 'astronomy_tower',
        sceneDescription: 'Wind-swept battlements glittering with brass astrolabes.',
        reason: 'physical_arrival',
      },
      narrative: 'You climb the spiral staircase until you emerge onto the cold battlements of the Astronomy Tower.',
      dialogue: [{ speaker: 'Blaise Zabini', text: '"Freezing up here, isn’t it?"' }],
    },
    backgrounds,
    characters,
    savedScenesA[2],
    undefined,
    bookA,
    {
      savedScenes: savedScenesA,
      currentLocationName: 'Hogwarts Library',
    }
  );

  assert(
    missingDestTurn.backgroundId === 'hogwarts_library' &&
      missingDestTurn.locationDecision?.detectionStatus === 'unmatched_destination' &&
      missingDestTurn.authoritativeLocation?.unmatchedDestination?.locationId === 'astronomy_tower' &&
      missingDestTurn.authoritativeLocation?.unmatchedDestination?.locationName === 'Astronomy Tower',
    'Test 7 preserves current background safely and marks Astronomy Tower as unmatched_destination instead of selecting an unrelated image'
  );
  const missingDetection = detectMissingAssetsForTurn(
    missingDestTurn,
    backgrounds,
    characters,
    bookA,
    storyA
  );
  assert(
    Boolean(missingDetection.missingScene && missingDetection.missingScene.id === 'astronomy_tower'),
    'Test 7 flags astronomy_tower in detectMissingAssetsForTurn for SceneInitModal initialization'
  );

  // ---------------------------------------------------------------------------
  // TEST 8: Reload / turn restoration preserves transitioned location & Story Memory
  // ---------------------------------------------------------------------------
  const persistedStoryA = await repo.getImportedStory('story_a');
  const restoredA = restoreTurnStateFromStory(persistedStoryA!, backgrounds);
  assert(
    restoredA.turn.backgroundId === 'hogwarts_library' &&
      restoredA.turn.locationName === 'Hogwarts Library' &&
      restoredA.turn.sceneId === 'scene_library_book_a',
    'Test 8 restoreTurnStateFromStory restores latest transitioned scene & backgroundId cleanly'
  );
  const memPrompt = retrieveRelevantMemoryForPrompt({
    storyMemory: persistedStoryA!.storyMemory!,
    playerAction: 'Ask about our location',
    ctx: { characters },
  });
  assert(
    memPrompt.promptSection.includes('Hogwarts Corridor') &&
      memPrompt.promptSection.includes('Great Hall') &&
      memPrompt.promptSection.includes('Hogwarts Library'),
    'Test 8 Story Memory prompt includes chronological physical location timeline'
  );

  // ---------------------------------------------------------------------------
  // TEST 9: Per-book isolation (Book A transitions never affect Book B)
  // ---------------------------------------------------------------------------
  const persistedBookBStory = await repo.getImportedStory('story_b');
  const restoredB = restoreTurnStateFromStory(persistedBookBStory!, backgrounds);
  assert(
    restoredB.turn.backgroundId === 'hogwarts_corridor' &&
      restoredB.turn.locationName === 'Hogwarts Corridor' &&
      (persistedBookBStory?.storyMemory?.locationHistory?.length || 0) === 0,
    'Test 9 Book B remains untouched at Hogwarts Corridor with zero leaked transitions from Book A'
  );

  // ---------------------------------------------------------------------------
  // TEST 10: Preservation of existing data & Manual Location Override protection
  // ---------------------------------------------------------------------------
  assert(
    persistedStoryA!.originalStoryBibleText === 'PRESERVED STORY BIBLE: Hogwarts Fifth Year.' &&
      persistedStoryA!.gameBibleText === 'PRESERVED GAME BIBLE: Natural pacing.' &&
      persistedStoryA!.storyMemory!.agreements.length === 1 &&
      persistedStoryA!.storyMemory!.facts.length === 1 &&
      (await repo.getBook('book_a'))!.characterAgeStates!.blaise.currentAge === 15,
    'Test 10 preserves Bibles, agreements, facts, and book-specific character age state cleanly'
  );

  // Manual lock protects against silent AI drift when AI sends no explicit transition:true
  const manualProtectedResult = resolveTurnSceneTransition({
    rawTurn: {
      backgroundId: 'great_hall',
      narrative: 'You study the shelves quietly.',
    },
    currentScene: makeScene('scene_corridor_book_a', 'Hogwarts Library', 'hogwarts_library', 'book_a'),
    backgrounds,
    savedScenes: savedScenesA,
    activeBook: bookA,
    manualLocationOverride: true,
    currentLocationName: 'Hogwarts Library',
  });

  assert(
    manualProtectedResult.backgroundId === 'hogwarts_library' &&
      manualProtectedResult.manualLocationOverride === true,
    'Test 10 manualLocationOverride blocks silent AI background drift'
  );

  // Genuine explicit physical_arrival after a manual correction CAN transition cleanly to the new destination
  const explicitMoveAfterManual = resolveTurnSceneTransition({
    rawTurn: {
      sceneUpdate: {
        transition: true,
        location: 'Great Hall',
        locationId: 'great_hall',
        reason: 'physical_arrival',
      },
    },
    currentScene: makeScene('scene_library_book_a', 'Hogwarts Library', 'hogwarts_library', 'book_a'),
    backgrounds,
    savedScenes: savedScenesA,
    activeBook: bookA,
    manualLocationOverride: true,
    currentLocationName: 'Hogwarts Library',
  });

  assert(
    explicitMoveAfterManual.didTransition &&
      explicitMoveAfterManual.backgroundId === 'great_hall' &&
      explicitMoveAfterManual.manualLocationOverride === false,
    'Test 10 explicit physical arrival cleanly releases manual lock and moves to Great Hall'
  );

  console.log('\n🎉 All 10 Scene Transitions & Physical Location Sync Tests PASSED!');
}

runTests().catch((err) => {
  console.error('❌ Test suite threw error:', err);
  process.exit(1);
});
