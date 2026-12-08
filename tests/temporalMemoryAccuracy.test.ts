import { AiOrchestrator } from '../src/services/aiOrchestrator';
import {
  buildAuthoritativeTimelinePromptSection,
  resolveAuthoritativeStoryTimeline,
  syncCompletedActivitiesIndex,
  validateTurnContinuityAndPerspective,
} from '../src/services/storyContinuityEngine';
import { runHistoricalMemoryBackfill } from '../src/services/storyMemoryBackfillService';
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
  ImportedStoryRecord,
  PlayerCharacterProfile,
  StoryMemoryState,
  StoryTurn,
} from '../src/types/vn';

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`❌ Assertion Failed: ${message}`);
    process.exit(1);
  }
}

const backgrounds: BackgroundAsset[] = [
  {
    id: 'entrance_hall',
    name: 'Entrance Hall',
    blobId: 'bg_entrance',
    tags: ['hogwarts'],
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/jpeg',
    fileSize: 100,
    updatedAt: 1,
  },
  {
    id: 'hogwarts_library',
    name: 'Hogwarts Library',
    blobId: 'bg_library',
    tags: ['hogwarts'],
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/jpeg',
    fileSize: 100,
    updatedAt: 1,
  },
  {
    id: 'charms_classroom',
    name: 'Charms Classroom',
    blobId: 'bg_charms',
    tags: ['hogwarts', 'class'],
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/jpeg',
    fileSize: 100,
    updatedAt: 1,
  },
];

const characters: CharacterAsset[] = [
  {
    id: 'draco_malfoy',
    name: 'Draco Malfoy',
    expressions: {
      neutral: { expression: 'neutral', label: 'neutral', blobId: 'b1', mimeType: 'image/png', updatedAt: 1 },
      amused: { expression: 'amused', label: 'amused', blobId: 'b2', mimeType: 'image/png', updatedAt: 1 },
    },
    defaultExpression: 'neutral',
    defaultScale: 1,
    defaultPosition: 'right',
    updatedAt: 1,
  },
  {
    id: 'professor_flitwick',
    name: 'Professor Flitwick',
    expressions: {
      neutral: { expression: 'neutral', label: 'neutral', blobId: 'b3', mimeType: 'image/png', updatedAt: 1 },
    },
    defaultExpression: 'neutral',
    defaultScale: 1,
    defaultPosition: 'right',
    updatedAt: 1,
  },
];

const playerProfile: PlayerCharacterProfile = {
  id: 'player_1',
  name: 'Lyra Vance',
  creationMethod: 'manual',
  attributes: {
    house: 'Ravenclaw',
    bloodStatus: 'Half-blood',
  },
  confirmedAt: 1,
} as PlayerCharacterProfile;

function makeBook(overrides?: Partial<BookRecord>): BookRecord {
  return {
    id: 'book_1',
    title: 'Hogwarts Chronicle',
    description: 'Test Chronicle',
    genre: 'Fantasy',
    universe: 'Harry Potter',
    status: 'in_progress',
    createdAt: 100,
    updatedAt: 200,
    lastPlayedAt: 200,
    activeStoryId: 'story_1',
    characterIds: ['draco_malfoy', 'professor_flitwick'],
    currentChapter: 'Chapter 1: Opening Days',
    storyTimeline: {
      enabled: true,
      appliedEvents: [],
      currentYearLabel: 'Fifth Year',
      currentStoryYear: 1995,
      currentStoryDate: 'Sep. 2, 1995',
      currentTimeOfDay: 'night',
    },
    ...overrides,
  };
}

function makeImportedStory(overrides?: Partial<ImportedStoryRecord>): ImportedStoryRecord {
  return {
    id: 'story_default',
    title: 'Test Story',
    createdAt: 100,
    updatedAt: 500,
    transcriptFileName: 'transcript.json',
    originalTranscriptJson: '[]',
    parsedMessages: [],
    hasStoryBible: false,
    originalStoryBibleText: '',
    editedStoryBibleText: '',
    editableSummary: '',
    extractedContinuityRules: [],
    extractedCharacterProfiles: [],
    detectedCharacters: [],
    potentialConflicts: [],
    continuationPoint: {
      lastSpeaker: 'Draco Malfoy',
      lastDialogue: 'Careful.',
      backgroundId: 'entrance_hall',
      characters: [],
    },
    ...overrides,
  };
}

function makeTurn(overrides?: Partial<StoryTurn>): StoryTurn {
  return {
    backgroundId: 'entrance_hall',
    locationName: 'Entrance Hall',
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
    dialogue: 'Careful on the moving steps.',
    ...overrides,
  };
}

async function runTests() {
  console.log('Running Temporal Memory Accuracy tests...');

  const ctx = {
    characters,
    playerCharacterProfile: playerProfile,
    detectedCharacters: ['Draco Malfoy', 'Professor Flitwick'],
  };

  // =========================================================================
  // TEST 1: Single historical event from yesterday remembered today retains yesterday's date
  // =========================================================================
  {
    const bookDay1 = makeBook({
      storyTimeline: {
        enabled: true,
        appliedEvents: [],
        currentYearLabel: 'Fifth Year',
        currentStoryYear: 1995,
        currentStoryDate: 'Sep. 1, 1995',
        currentTimeOfDay: 'evening',
      },
    });
    const turnYesterday = makeTurn({
      narration: 'Draco walked Lyra up the marble staircase to the third-floor landing.',
      dialogue: 'Try not to trip over the trick step.',
    });
    const res1 = mergeTurnMemoryUpdates({
      existingMemory: null,
      memoryUpdates: {
        events: [
          {
            category: 'event',
            summary: 'Draco walked Lyra up the marble staircase.',
            participants: ['Draco Malfoy', 'Lyra Vance'],
            witnessedBy: ['Draco Malfoy', 'Lyra Vance'],
            inBookDate: 'Sep. 1, 1995',
            inBookTimeOfDay: 'evening',
            temporalConfidence: 'confirmed',
            location: 'Entrance Hall',
            resolved: true,
          },
        ],
      },
      turn: turnYesterday,
      turnId: 'turn_yest_1',
      messageIds: ['m1'],
      ctx,
      activeBook: bookDay1,
      timestamp: 1000,
    });

    assert(res1.nextMemory.events.length === 1, 'Test 1: Should have 1 event from yesterday');
    assert(
      res1.nextMemory.events[0].occurredAt?.inBookDate === 'Sep. 1, 1995',
      'Test 1: occurredAt date should be Sep. 1, 1995'
    );

    const bookToday = makeBook({
      storyTimeline: {
        enabled: true,
        appliedEvents: [],
        currentYearLabel: 'Fifth Year',
        currentStoryYear: 1995,
        currentStoryDate: 'Sep. 2, 1995',
        currentTimeOfDay: 'night',
      },
    });
    const turnRecall = makeTurn({
      narration: 'Draco leaned against the corridor pillar, recalling the night before.',
      dialogue: 'I still remember walking you up the marble staircase yesterday.',
    });
    const res2 = mergeTurnMemoryUpdates({
      existingMemory: res1.nextMemory,
      memoryUpdates: {
        events: [
          {
            category: 'event',
            summary: 'Draco walked Lyra up the marble staircase.',
            participants: ['Draco Malfoy', 'Lyra Vance'],
            isRecallOnly: true,
            recalledBy: 'Draco Malfoy',
          },
        ],
      },
      turn: turnRecall,
      turnId: 'turn_today_recall',
      messageIds: ['m2'],
      ctx,
      activeBook: bookToday,
      timestamp: 2000,
    });

    assert(res2.nextMemory.events.length === 1, 'Test 1: Recall must not duplicate yesterday event');
    assert(
      res2.nextMemory.events[0].inBookDate === 'Sep. 1, 1995' &&
        res2.nextMemory.events[0].occurredAt?.inBookDate === 'Sep. 1, 1995',
      'Test 1: Original occurredAt date must stay Sep. 1, 1995'
    );
    assert(
      res2.nextMemory.events[0].temporalStatus === 'historical',
      'Test 1: Yesterday event should be marked historical on Sep. 2'
    );
    assert(
      Boolean(res2.nextMemory.events[0].recalledAt?.some((r) => r.inBookDate === 'Sep. 2, 1995')),
      'Test 1: recalledAt must record Sep. 2, 1995 recall'
    );

    const retrieval = retrieveRelevantMemoryForPrompt({
      storyMemory: res2.nextMemory,
      currentScene: {
        id: 's1',
        name: 'Entrance Hall',
        backgroundId: 'entrance_hall',
        characters: turnRecall.characters,
        createdAt: 1,
        updatedAt: 1,
      },
      playerAction: 'Ask Draco what he remembers from yesterday.',
      ctx,
      activeBook: bookToday,
    });
    assert(
      retrieval.promptSection.includes('CURRENT STORY TIME'),
      'Test 1: Prompt must include CURRENT STORY TIME section'
    );
    assert(
      retrieval.promptSection.includes('HISTORICAL EVENTS (PAST OCCURRENCES'),
      'Test 1: Prompt must separate HISTORICAL EVENTS'
    );
    assert(
      retrieval.promptSection.includes('Occurred: Sep. 1, 1995'),
      'Test 1: Prompt must attach Occurred: Sep. 1, 1995 to historical event'
    );
  }

  // =========================================================================
  // TEST 2: Repeated event twice yesterday, remembered twice today (count=2, rejects "twice tonight")
  // =========================================================================
  {
    const bookDay1Afternoon = makeBook({
      storyTimeline: {
        enabled: true,
        appliedEvents: [],
        currentYearLabel: 'Fifth Year',
        currentStoryYear: 1995,
        currentStoryDate: 'Sep. 1, 1995',
        currentTimeOfDay: 'afternoon',
      },
    });
    const bookDay1Evening = makeBook({
      storyTimeline: {
        enabled: true,
        appliedEvents: [],
        currentYearLabel: 'Fifth Year',
        currentStoryYear: 1995,
        currentStoryDate: 'Sep. 1, 1995',
        currentTimeOfDay: 'evening',
      },
    });
    const bookDay2Night = makeBook({
      storyTimeline: {
        enabled: true,
        appliedEvents: [],
        currentYearLabel: 'Fifth Year',
        currentStoryYear: 1995,
        currentStoryDate: 'Sep. 2, 1995',
        currentTimeOfDay: 'night',
      },
    });

    const m1 = mergeTurnMemoryUpdates({
      existingMemory: null,
      memoryUpdates: {
        events: [
          {
            category: 'event',
            subjectName: 'Staircase Walk',
            summary: 'Draco walked Lyra up the staircase.',
            participants: ['Draco Malfoy', 'Lyra Vance'],
            inBookDate: 'Sep. 1, 1995',
            inBookTimeOfDay: 'afternoon',
            temporalConfidence: 'confirmed',
            location: 'Entrance Hall',
            resolved: true,
          },
        ],
      },
      turn: makeTurn({ dialogue: 'First climb up the staircase.' }),
      turnId: 'walk_1',
      messageIds: ['w1'],
      ctx,
      activeBook: bookDay1Afternoon,
      timestamp: 1000,
    });

    const m2 = mergeTurnMemoryUpdates({
      existingMemory: m1.nextMemory,
      memoryUpdates: {
        events: [
          {
            category: 'event',
            subjectName: 'Staircase Walk',
            summary: 'Draco walked Lyra up the staircase.',
            participants: ['Draco Malfoy', 'Lyra Vance'],
            inBookDate: 'Sep. 1, 1995',
            inBookTimeOfDay: 'evening',
            temporalConfidence: 'confirmed',
            location: 'Entrance Hall',
            resolved: true,
          },
        ],
      },
      turn: makeTurn({ dialogue: 'Second climb up the staircase.' }),
      turnId: 'walk_2',
      messageIds: ['w2'],
      ctx,
      activeBook: bookDay1Evening,
      timestamp: 1500,
    });

    assert(
      m2.nextMemory.events.length === 2,
      `Test 2: Expected 2 separate occurrence records, got ${m2.nextMemory.events.length}`
    );
    assert(
      m2.nextMemory.events[0].occurrenceId !== m2.nextMemory.events[1].occurrenceId,
      'Test 2: Separate turns must produce distinct occurrenceIds'
    );
    assert(
      m2.nextMemory.events.every((e) => e.inBookDate === 'Sep. 1, 1995'),
      'Test 2: Both occurrences must retain Sep. 1, 1995'
    );

    const timelineToday = resolveAuthoritativeStoryTimeline({
      book: bookDay2Night,
      storyMemory: m2.nextMemory,
    });
    const wrongDraft = makeTurn({
      dialogue: 'I already walked you up the staircase twice tonight.',
    });
    const checkWrong = validateTurnContinuityAndPerspective({
      turn: wrongDraft,
      timelineSnapshot: timelineToday,
      storyMemory: m2.nextMemory,
      playerCharacterProfile: playerProfile,
    });
    assert(!checkWrong.passed, 'Test 2: Should reject "twice tonight" for yesterday events');
    assert(
      checkWrong.issues.some((i) => i.code === 'temporal_misattribution'),
      'Test 2: Issue code must be temporal_misattribution'
    );

    const rightDraft = makeTurn({
      dialogue: 'I walked you up the staircase twice yesterday, and you still nearly tripped.',
    });
    const checkRight = validateTurnContinuityAndPerspective({
      turn: rightDraft,
      timelineSnapshot: timelineToday,
      storyMemory: m2.nextMemory,
      playerCharacterProfile: playerProfile,
    });
    assert(
      !checkRight.issues.some((i) => i.code === 'temporal_misattribution'),
      'Test 2: Regenerated "twice yesterday" draft must pass temporal check'
    );
  }

  // =========================================================================
  // TEST 3: Aggregated summary / completedActivities preserves individual occurrence dates
  // =========================================================================
  {
    const mem: StoryMemoryState = {
      currentLocation: 'Charms Classroom',
      version: 1,
      agreements: [],
      facts: [],
      events: [
        {
          id: 'ch_1',
          occurrenceId: 'occ_ch_1',
          category: 'class_attendance',
          chronologicalEventType: 'class_attendance',
          subjectName: 'Charms',
          occurrenceNumber: 1,
          inBookDate: 'Sep. 2, 1995',
          inBookTimeOfDay: 'morning',
          occurredAt: { inBookDate: 'Sep. 2, 1995', inBookTimeOfDay: 'morning', temporalConfidence: 'confirmed' },
          temporalConfidence: 'confirmed',
          temporalStatus: 'historical',
          summary: 'Attended first Charms lesson with Professor Flitwick.',
          participants: ['Lyra Vance', 'Professor Flitwick'],
          witnessedBy: ['Lyra Vance', 'Professor Flitwick'],
          resolved: true,
          sourceTurnIds: ['ch_turn_1'],
          sourceMessageIds: ['cm1'],
          createdAt: 100,
          updatedAt: 100,
        },
        {
          id: 'ch_2',
          occurrenceId: 'occ_ch_2',
          category: 'class_attendance',
          chronologicalEventType: 'class_attendance',
          subjectName: 'Charms',
          occurrenceNumber: 2,
          inBookDate: 'Sep. 4, 1995',
          inBookTimeOfDay: 'afternoon',
          occurredAt: { inBookDate: 'Sep. 4, 1995', inBookTimeOfDay: 'afternoon', temporalConfidence: 'confirmed' },
          temporalConfidence: 'confirmed',
          temporalStatus: 'historical',
          summary: 'Attended second Charms lesson practicing Banishing Charms.',
          participants: ['Lyra Vance', 'Professor Flitwick'],
          witnessedBy: ['Lyra Vance', 'Professor Flitwick'],
          resolved: true,
          sourceTurnIds: ['ch_turn_2'],
          sourceMessageIds: ['cm2'],
          createdAt: 200,
          updatedAt: 200,
        },
      ],
      characterKnowledge: {},
      relationships: [],
      locationHistory: [],
      completedActivities: {},
      temporalVersion: 3,
      updatedAt: 200,
    };
    syncCompletedActivitiesIndex(mem);
    const charmsAct = mem.completedActivities?.['class_charms'];
    assert(Boolean(charmsAct), 'Test 3: Charms activity record must exist');
    assert(charmsAct?.occurrenceCount === 2, 'Test 3: Charms occurrenceCount must be 2');
    assert(
      charmsAct?.occurrences?.length === 2 &&
        charmsAct.occurrences[0].inBookDate === 'Sep. 2, 1995' &&
        charmsAct.occurrences[1].inBookDate === 'Sep. 4, 1995',
      'Test 3: completedActivities must preserve individual occurrence dates'
    );
    const timelinePrompt = buildAuthoritativeTimelinePromptSection({
      timeline: {
        currentYearLabel: 'Fifth Year',
        currentStoryYear: 1995,
        currentStoryDate: 'Sep. 6, 1995',
        currentTimeOfDay: 'morning',
        updatedAt: 300,
      },
      storyMemory: mem,
    });
    assert(
      timelinePrompt.includes('Sep. 2, 1995') && timelinePrompt.includes('Sep. 4, 1995'),
      'Test 3: Authoritative timeline prompt must surface both individual occurrence dates'
    );
  }

  // =========================================================================
  // TEST 4: Undated historical event does NOT inherit today's date
  // =========================================================================
  {
    const bookToday = makeBook({
      storyTimeline: {
        enabled: true,
        appliedEvents: [],
        currentYearLabel: 'Fifth Year',
        currentStoryYear: 1995,
        currentStoryDate: 'Sep. 10, 1995',
        currentTimeOfDay: 'evening',
      },
    });
    const undatedStory = makeImportedStory({
      id: 'story_undated',
      title: 'Undated History',
      parsedMessages: [
        {
          id: 'u1',
          turnId: 'hist_u1',
          role: 'assistant',
          speaker: 'Professor Flitwick',
          narrative: 'We completed our Charms practical together in the classroom.',
          content: 'Well done on your first Charms charmwork today.',
          timestamp: 100,
        },
        {
          id: 'u2',
          turnId: 'hist_u2',
          role: 'assistant',
          speaker: 'Draco Malfoy',
          narrative: 'Later in the Entrance Hall, Draco handed over an old parchment.',
          content: 'Take a look at these notes.',
          timestamp: 200,
        },
      ],
    });

    const backfill = await runHistoricalMemoryBackfill({
      story: undatedStory,
      activeBook: bookToday,
      ctx,
      mode: 'conservative',
    });
    const recoveredEvents = backfill.updatedStory.storyMemory?.events || [];
    const earlierCharms = recoveredEvents.find((e) =>
      e.sourceTurnIds.includes('hist_u1')
    );
    assert(Boolean(earlierCharms), 'Test 4: Earlier undated Charms turn must be recovered');
    assert(
      earlierCharms?.inBookDate === undefined &&
        earlierCharms?.occurredAt?.inBookDate === undefined,
      `Test 4: Undated historical turn must NOT inherit today's date (got ${earlierCharms?.inBookDate})`
    );
    assert(
      earlierCharms?.temporalConfidence === 'unknown' && earlierCharms?.needsReview === true,
      'Test 4: Undated historical turn must be temporalConfidence="unknown" and needsReview=true'
    );

    const retrieval = retrieveRelevantMemoryForPrompt({
      storyMemory: backfill.updatedStory.storyMemory,
      currentScene: {
        id: 's_today',
        name: 'Entrance Hall',
        backgroundId: 'entrance_hall',
        characters: [],
        createdAt: 1,
        updatedAt: 1,
      },
      ctx,
      activeBook: bookToday,
    });
    assert(
      !retrieval.promptSection.includes('Occurred: Sep. 10, 1995'),
      'Test 4: Undated historical event must not print today date as its Occurred date'
    );
    assert(
      retrieval.promptSection.includes('Date unknown'),
      'Test 4: Undated historical event must output neutral Date unknown phrasing'
    );
  }

  // =========================================================================
  // TEST 5: Recall-only discussion adds recalledAt without duplicating onto today
  // =========================================================================
  {
    const bookSep1 = makeBook({
      storyTimeline: {
        enabled: true,
        appliedEvents: [],
        currentYearLabel: 'Fifth Year',
        currentStoryYear: 1995,
        currentStoryDate: 'Sep. 1, 1995',
        currentTimeOfDay: 'afternoon',
      },
    });
    const initial = mergeTurnMemoryUpdates({
      existingMemory: null,
      memoryUpdates: {
        events: [
          {
            category: 'event',
            summary: 'Draco gave Lyra a silver pocket compass near the greenhouse.',
            participants: ['Draco Malfoy', 'Lyra Vance'],
            inBookDate: 'Sep. 1, 1995',
            inBookTimeOfDay: 'afternoon',
            temporalConfidence: 'confirmed',
            resolved: true,
          },
        ],
      },
      turn: makeTurn({ dialogue: 'Keep this silver compass safe.' }),
      turnId: 'compass_t1',
      messageIds: ['c1'],
      ctx,
      activeBook: bookSep1,
      timestamp: 100,
    });

    const bookSep5 = makeBook({
      storyTimeline: {
        enabled: true,
        appliedEvents: [],
        currentYearLabel: 'Fifth Year',
        currentStoryYear: 1995,
        currentStoryDate: 'Sep. 5, 1995',
        currentTimeOfDay: 'evening',
      },
    });
    const recallOnly = mergeTurnMemoryUpdates({
      existingMemory: initial.nextMemory,
      memoryUpdates: {
        events: [
          {
            category: 'event',
            summary: 'Draco gave Lyra a silver pocket compass near the greenhouse.',
            participants: ['Draco Malfoy', 'Lyra Vance'],
            isRecallOnly: true,
            recalledBy: 'Lyra Vance',
          },
        ],
      },
      turn: makeTurn({
        dialogue: 'Do you remember that silver pocket compass you gave me back then?',
      }),
      turnId: 'compass_recall_t2',
      messageIds: ['c2'],
      ctx,
      activeBook: bookSep5,
      timestamp: 500,
    });

    assert(recallOnly.nextMemory.events.length === 1, 'Test 5: Recall must not add duplicate event');
    assert(
      recallOnly.nextMemory.events[0].inBookDate === 'Sep. 1, 1995',
      'Test 5: Event occurrence date must stay Sep. 1, 1995'
    );
    assert(
      recallOnly.nextMemory.events[0].recalledAt?.some(
        (r) => r.inBookDate === 'Sep. 5, 1995' && r.recalledBy === 'Lyra Vance'
      ) === true,
      'Test 5: Event must record recalledAt on Sep. 5, 1995 by Lyra Vance'
    );
  }

  // =========================================================================
  // TEST 6: Historical event remembered in a new scene/location
  // =========================================================================
  {
    const bookSep1 = makeBook({
      storyTimeline: {
        enabled: true,
        appliedEvents: [],
        currentYearLabel: 'Fifth Year',
        currentStoryYear: 1995,
        currentStoryDate: 'Sep. 1, 1995',
        currentTimeOfDay: 'evening',
      },
    });
    const t1 = mergeTurnMemoryUpdates({
      existingMemory: null,
      memoryUpdates: {
        events: [
          {
            category: 'event',
            summary: 'Draco caught Lyra before she slipped on the Entrance Hall stairs.',
            participants: ['Draco Malfoy', 'Lyra Vance'],
            inBookDate: 'Sep. 1, 1995',
            inBookTimeOfDay: 'evening',
            temporalConfidence: 'confirmed',
            location: 'Entrance Hall',
            resolved: true,
          },
        ],
      },
      turn: makeTurn({ backgroundId: 'entrance_hall', locationName: 'Entrance Hall' }),
      turnId: 'loc_t1',
      messageIds: ['l1'],
      ctx,
      activeBook: bookSep1,
      timestamp: 100,
    });

    const bookSep3 = makeBook({
      storyTimeline: {
        enabled: true,
        appliedEvents: [],
        currentYearLabel: 'Fifth Year',
        currentStoryYear: 1995,
        currentStoryDate: 'Sep. 3, 1995',
        currentTimeOfDay: 'afternoon',
      },
    });
    const t2 = mergeTurnMemoryUpdates({
      existingMemory: { ...t1.nextMemory, currentLocation: 'Hogwarts Library' },
      memoryUpdates: {
        events: [
          {
            category: 'event',
            summary: 'Draco caught Lyra before she slipped on the Entrance Hall stairs.',
            participants: ['Draco Malfoy', 'Lyra Vance'],
            isRecallOnly: true,
            recalledBy: 'Draco Malfoy',
          },
        ],
      },
      turn: makeTurn({
        backgroundId: 'hogwarts_library',
        locationName: 'Hogwarts Library',
        sceneUpdate: {
          transition: false,
          location: 'Hogwarts Library',
          reason: 'memory_recall',
        },
        dialogue: 'Remember when you nearly slipped in the Entrance Hall?',
      }),
      turnId: 'loc_t2',
      messageIds: ['l2'],
      ctx,
      activeBook: bookSep3,
      timestamp: 300,
    });

    assert(
      t2.nextMemory.currentLocation === 'Hogwarts Library',
      'Test 6: Current physical location must stay Hogwarts Library on memory_recall'
    );
    assert(
      t2.nextMemory.events[0].location === 'Entrance Hall' &&
        t2.nextMemory.events[0].inBookDate === 'Sep. 1, 1995',
      'Test 6: Recalled event must keep original location (Entrance Hall) and date (Sep. 1, 1995)'
    );
  }

  // =========================================================================
  // TEST 7: New chapter keeps historical dates intact
  // =========================================================================
  {
    const mem: StoryMemoryState = {
      currentLocation: 'Great Hall',
      version: 1,
      agreements: [],
      facts: [],
      events: [
        {
          id: 'hist_ch1',
          occurrenceId: 'occ_hist_ch1',
          category: 'milestone',
          chronologicalEventType: 'first_day',
          subjectName: 'First Day at Hogwarts',
          inBookDate: 'Sep. 1, 1995',
          inBookTimeOfDay: 'evening',
          occurredAt: { inBookDate: 'Sep. 1, 1995', inBookTimeOfDay: 'evening', temporalConfidence: 'confirmed' },
          temporalConfidence: 'confirmed',
          temporalStatus: 'historical',
          summary: 'Arrived at Hogwarts for the Start-of-Term Feast.',
          participants: ['Lyra Vance'],
          witnessedBy: ['Lyra Vance'],
          resolved: true,
          sourceTurnIds: ['ch1_t1'],
          sourceMessageIds: ['m_ch1'],
          createdAt: 100,
          updatedAt: 100,
        },
      ],
      characterKnowledge: {},
      relationships: [],
      locationHistory: [],
      completedActivities: {},
      temporalVersion: 3,
      updatedAt: 100,
    };
    const chapter2Book = makeBook({
      currentChapter: 'Chapter 2: Autumn Term',
      storyTimeline: {
        enabled: true,
        appliedEvents: [],
        currentYearLabel: 'Fifth Year',
        currentStoryYear: 1995,
        currentStoryDate: 'Sep. 8, 1995',
        currentTimeOfDay: 'morning',
      },
    });
    const timelineCh2 = resolveAuthoritativeStoryTimeline({
      book: chapter2Book,
      storyMemory: mem,
    });
    const promptCh2 = buildAuthoritativeTimelinePromptSection({
      timeline: timelineCh2,
      storyMemory: mem,
    });
    assert(
      promptCh2.includes('Sep. 8, 1995') &&
        promptCh2.includes('Chapter 2: Autumn Term') &&
        mem.events[0].inBookDate === 'Sep. 1, 1995' &&
        mem.events[0].temporalStatus === 'historical',
      'Test 7: New chapter keeps Sep. 1, 1995 historical milestone untouched'
    );
  }

  // =========================================================================
  // TEST 8: Prompt parity for DeepSeek and Gemini + diagnostic metadata
  // =========================================================================
  {
    const bookToday = makeBook({
      storyTimeline: {
        enabled: true,
        appliedEvents: [],
        currentYearLabel: 'Fifth Year',
        currentStoryYear: 1995,
        currentStoryDate: 'Sep. 2, 1995',
        currentTimeOfDay: 'night',
      },
    });
    const memoryForPrompt: StoryMemoryState = {
      currentLocation: 'Entrance Hall',
      version: 1,
      agreements: [],
      facts: [],
      events: [
        {
          id: 'stair_1',
          occurrenceId: 'occ_stair_1',
          category: 'event',
          subjectName: 'Staircase Walk',
          occurrenceNumber: 1,
          inBookDate: 'Sep. 1, 1995',
          inBookTimeOfDay: 'afternoon',
          occurredAt: { inBookDate: 'Sep. 1, 1995', inBookTimeOfDay: 'afternoon', temporalConfidence: 'confirmed' },
          recordedAt: 100,
          recalledAt: [{ inBookDate: 'Sep. 2, 1995', inBookTimeOfDay: 'night', recalledBy: 'Draco Malfoy', turnId: 't_rec', recordedAt: 200 }],
          temporalConfidence: 'confirmed',
          temporalStatus: 'historical',
          summary: 'Draco walked Lyra up the staircase (first time).',
          participants: ['Draco Malfoy', 'Lyra Vance'],
          witnessedBy: ['Draco Malfoy', 'Lyra Vance'],
          resolved: true,
          sourceTurnIds: ['t_s1'],
          sourceMessageIds: ['ms1'],
          createdAt: 100,
          updatedAt: 200,
        },
        {
          id: 'stair_2',
          occurrenceId: 'occ_stair_2',
          category: 'event',
          subjectName: 'Staircase Walk',
          occurrenceNumber: 2,
          inBookDate: 'Sep. 1, 1995',
          inBookTimeOfDay: 'evening',
          occurredAt: { inBookDate: 'Sep. 1, 1995', inBookTimeOfDay: 'evening', temporalConfidence: 'confirmed' },
          recordedAt: 150,
          temporalConfidence: 'confirmed',
          temporalStatus: 'historical',
          summary: 'Draco walked Lyra up the staircase (second time).',
          participants: ['Draco Malfoy', 'Lyra Vance'],
          witnessedBy: ['Draco Malfoy', 'Lyra Vance'],
          resolved: true,
          sourceTurnIds: ['t_s2'],
          sourceMessageIds: ['ms2'],
          createdAt: 150,
          updatedAt: 150,
        },
      ],
      characterKnowledge: {},
      relationships: [],
      locationHistory: [],
      completedActivities: {},
      temporalVersion: 3,
      updatedAt: 200,
    };
    syncCompletedActivitiesIndex(memoryForPrompt);

    const mockScene = {
      id: 'scene_1',
      name: 'Entrance Hall',
      backgroundId: 'entrance_hall',
      characters: [
        { characterId: 'draco_malfoy', characterName: 'Draco Malfoy', expression: 'neutral', position: 'right' as const, isSpeaking: true },
      ],
      createdAt: 1,
      updatedAt: 1,
    };

    const deepseekCaptured: any[] = [];
    const deepseekCfg: AiProviderConfig = {
      provider: 'deepseek',
      deepseekApiKey: 'sk-test-123',
      deepseekModel: 'deepseek-chat',
    };
    const deepseekFetch: typeof fetch = async (_url, init) => {
      deepseekCaptured.push(JSON.parse(String(init?.body || '{}')));
      return new Response(
        JSON.stringify({
          backgroundId: 'entrance_hall',
          locationName: 'Entrance Hall',
          sceneUpdate: { transition: false, location: 'Entrance Hall', reason: 'scene_continuity' },
          characters: [{ characterId: 'draco_malfoy', characterName: 'Draco Malfoy', expression: 'amused', position: 'right', isSpeaking: true }],
          narrative: 'Draco glanced toward the steps.',
          dialogue: [{ speaker: 'Draco Malfoy', text: 'I walked you up those stairs twice yesterday.', expression: 'amused' }],
          choices: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const dsTurn = await AiOrchestrator.advanceStory({
      backgrounds,
      characters,
      currentScene: mockScene,
      history: [],
      playerAction: 'Mention the stairs.',
      aiConfig: deepseekCfg,
      playerCharacterProfile: playerProfile,
      activeBook: bookToday,
      storyMemory: memoryForPrompt,
      streamOverride: false,
      fetchImpl: deepseekFetch,
    });

    const dsUserMsg = deepseekCaptured[0]?.messages?.find((m: any) => m.role === 'user')?.content || '';
    const dsSysMsg = deepseekCaptured[0]?.messages?.find((m: any) => m.role === 'system')?.content || '';
    assert(
      dsUserMsg.includes('CURRENT STORY TIME') &&
        dsUserMsg.includes('HISTORICAL EVENTS') &&
        dsUserMsg.includes('Occurred: Sep. 1, 1995') &&
        dsSysMsg.includes('isRecallOnly') &&
        dsSysMsg.includes('twice tonight'),
      'Test 8a: DeepSeek prompt must contain full temporal separation and recall rules'
    );
    assert(
      Boolean(
        dsTurn.diagnostics?.retrievedMemoryItems?.some(
          (i) =>
            i.occurredAtLabel?.includes('Sep. 1, 1995') &&
            i.temporalConfidence === 'confirmed' &&
            i.retrievalScope === 'historical' &&
            Boolean(i.recordedAt) &&
            Boolean(i.recalledAtLabels?.length)
        )
      ),
      'Test 8a: DeepSeek diagnostics retrievedMemoryItems must carry rich temporal metadata'
    );

    const geminiCaptured: any[] = [];
    const geminiCfg: AiProviderConfig = {
      provider: 'gemini',
      geminiModel: 'gemini-3.1-flash-lite',
    };
    const geminiFetch: typeof fetch = async (_url, init) => {
      geminiCaptured.push(JSON.parse(String(init?.body || '{}')));
      return new Response(
        JSON.stringify({
          backgroundId: 'entrance_hall',
          locationName: 'Entrance Hall',
          sceneUpdate: { transition: false, location: 'Entrance Hall', reason: 'scene_continuity' },
          characters: [{ characterId: 'draco_malfoy', characterName: 'Draco Malfoy', expression: 'amused', position: 'right', isSpeaking: true }],
          narrative: 'Draco smirked slightly.',
          dialogue: [{ speaker: 'Draco Malfoy', text: 'Twice yesterday was more than enough.', expression: 'amused' }],
          choices: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const gemTurn = await AiOrchestrator.advanceStory({
      backgrounds,
      characters,
      currentScene: mockScene,
      history: [],
      playerAction: 'Mention the stairs.',
      aiConfig: geminiCfg,
      playerCharacterProfile: playerProfile,
      activeBook: bookToday,
      storyMemory: memoryForPrompt,
      streamOverride: false,
      fetchImpl: geminiFetch,
    });

    const gemMemPrompt = geminiCaptured[0]?.storyMemoryPrompt || '';
    assert(
      gemMemPrompt.includes('CURRENT STORY TIME') &&
        gemMemPrompt.includes('HISTORICAL EVENTS') &&
        gemMemPrompt.includes('Occurred: Sep. 1, 1995'),
      'Test 8b: Gemini storyMemoryPrompt must match DeepSeek temporal structure'
    );
    assert(
      Boolean(
        gemTurn.diagnostics?.retrievedMemoryItems?.some(
          (i) =>
            i.occurredAtLabel?.includes('Sep. 1, 1995') &&
            i.retrievalScope === 'historical' &&
            i.temporalConfidence === 'confirmed'
        )
      ),
      'Test 8b: Gemini diagnostics retrievedMemoryItems must carry rich temporal metadata'
    );
  }

  // =========================================================================
  // TEST 9: Non-destructive v2 -> v3 upgrade + reload idempotency
  // =========================================================================
  {
    const bookSep3 = makeBook({
      storyTimeline: {
        enabled: true,
        appliedEvents: [],
        currentYearLabel: 'Fifth Year',
        currentStoryYear: 1995,
        currentStoryDate: 'Sep. 3, 1995',
        currentTimeOfDay: 'night',
      },
    });

    const legacyV2Story = makeImportedStory({
      id: 'story_v2',
      title: 'Existing Playthrough',
      hasStoryBible: true,
      originalStoryBibleText: 'PRESERVED STORY BIBLE CANON',
      editedStoryBibleText: 'PRESERVED STORY BIBLE CANON',
      gameBibleText: 'PRESERVED GAME BIBLE RULES',
      continuationPoint: {
        turnId: 't3',
        lastSpeaker: 'Professor Flitwick',
        lastDialogue: 'Good evening.',
        backgroundId: 'entrance_hall',
        characters: [],
      },
      parsedMessages: [
        {
          id: 'pm_1',
          turnId: 't1',
          role: 'assistant',
          speaker: 'Draco Malfoy',
          narrative: 'On September 1, 1995 in the evening, Draco walked Lyra up the staircase.',
          content: 'Watch the fourth step.',
          timestamp: 100,
        },
        {
          id: 'pm_2',
          turnId: 't2',
          role: 'assistant',
          speaker: 'Draco Malfoy',
          narrative: 'Again, Draco escorted Lyra up the staircase without a word.',
          content: 'Keep up.',
          timestamp: 200,
        },
        {
          id: 'pm_3',
          turnId: 't3',
          role: 'assistant',
          speaker: 'Professor Flitwick',
          narrative: 'On September 3, 1995 at night, candles floated above the hall.',
          content: 'Good evening.',
          timestamp: 300,
        },
      ],
      storyMemory: {
        currentLocation: 'Entrance Hall',
      version: 1,
        chronologyVersion: 2,
        preBackfillBackup: {
          currentLocation: 'Entrance Hall',
      version: 1,
          agreements: [],
          facts: [],
          events: [],
          characterKnowledge: {},
          relationships: [],
          locationHistory: [],
          updatedAt: 50,
        },
        agreements: [],
        facts: [],
        events: [
          {
            id: 'merged_stair',
            category: 'event',
            subjectName: 'Staircase Walk',
            // Falsely stamped with today's Sep. 3 date and merged across t1 & t2!
            inBookDate: 'Sep. 3, 1995',
            inBookTimeOfDay: 'night',
            summary: 'Draco walked Lyra up the staircase.',
            participants: ['Draco Malfoy', 'Lyra Vance'],
            witnessedBy: ['Draco Malfoy', 'Lyra Vance'],
            resolved: true,
            sourceTurnIds: ['t1', 't2'],
            sourceMessageIds: ['pm_1', 'pm_2'],
            createdAt: 100,
            updatedAt: 200,
          },
          {
            id: 'manual_locked',
            category: 'milestone',
            subjectName: 'Manual Milestone',
            inBookDate: 'Sep. 1, 1995',
            summary: 'User-confirmed milestone that must never be altered.',
            participants: ['Lyra Vance'],
            witnessedBy: ['Lyra Vance'],
            resolved: true,
            manualOverride: true,
            confidence: 'confirmed',
            sourceTurnIds: ['manual_entry'],
            sourceMessageIds: [],
            createdAt: 120,
            updatedAt: 120,
          },
        ],
        characterKnowledge: {},
        relationships: [],
        locationHistory: [],
        completedActivities: {},
        updatedAt: 300,
      },
      createdAt: 50,
      updatedAt: 300,
    });

    const upgraded1 = ensureStoryMemoryInitialized(legacyV2Story, ctx, bookSep3);
    assert(upgraded1.memory.temporalVersion === 3, 'Test 9: Upgraded memory must have temporalVersion === 3');
    assert(
      Boolean(upgraded1.memory.preBackfillBackup),
      'Test 9: preBackfillBackup must be preserved intact'
    );
    assert(
      upgraded1.memory.events.some(
        (e) =>
          e.id === 'manual_locked' &&
          e.summary === 'User-confirmed milestone that must never be altered.'
      ),
      'Test 9: manualOverride record must remain untouched'
    );
    const stairAfterUpgrade = upgraded1.memory.events.filter((e) =>
      e.summary.toLowerCase().includes('staircase')
    );
    assert(
      stairAfterUpgrade.length === 2,
      `Test 9: Merged multi-turn event must split into 2 per-turn occurrences, got ${stairAfterUpgrade.length}`
    );
    assert(
      stairAfterUpgrade.every((e) => e.inBookDate !== 'Sep. 3, 1995'),
      'Test 9: Falsely today-stamped Sep. 3 date on earlier turns must be repaired'
    );
    assert(
      legacyV2Story.parsedMessages.length === 3 &&
        legacyV2Story.continuationPoint?.turnId === 't3' &&
        legacyV2Story.editedStoryBibleText === 'PRESERVED STORY BIBLE CANON' &&
        legacyV2Story.gameBibleText === 'PRESERVED GAME BIBLE RULES',
      'Test 9: Original parsedMessages, continuationPoint, and Bibles must never be modified'
    );

    // Reload idempotency check
    const reloadedStory: ImportedStoryRecord = {
      ...legacyV2Story,
      storyMemory: JSON.parse(JSON.stringify(upgraded1.memory)),
    };
    const upgraded2 = ensureStoryMemoryInitialized(reloadedStory, ctx, bookSep3);
    assert(
      upgraded2.memory.events.length === upgraded1.memory.events.length &&
        upgraded2.memory.events.map((e) => `${e.id}:${e.inBookDate || 'none'}`).join('|') ===
          upgraded1.memory.events.map((e) => `${e.id}:${e.inBookDate || 'none'}`).join('|'),
      'Test 9: Second initialization on reload must be 100% idempotent'
    );
  }

  console.log('✅ All 9 Temporal Memory Accuracy tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Test runner failed unexpectedly:', err);
  process.exit(1);
});
