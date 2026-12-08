import { AiOrchestrator } from '../src/services/aiOrchestrator';
import { resolveCurrentInBookTimeline } from '../src/services/diaryTimelineService';
import {
  buildEventLedgerStats,
  commitTurnEventsToLedger,
  reconstructEventLedgerFromMemory,
  recordEventInLedger,
} from '../src/services/eventLedgerService';
import {
  deleteScheduleException,
  deleteTimetableLesson,
  ensureBookScheduleInitialized,
  getEffectiveScheduleForDate,
  getWeekdaysToDisplay,
  resolveScheduleContext,
  upsertScheduleException,
  upsertTimetableLesson,
} from '../src/services/scheduleEngineService';
import {
  buildAuthoritativeTimelinePromptSection,
  buildDialogueSuggestionGroundingSection,
  resolveAuthoritativeStoryTimeline,
  validateTurnContinuityAndPerspective,
} from '../src/services/storyContinuityEngine';
import {
  ensureStoryMemoryInitialized,
  mergeTurnMemoryUpdates,
} from '../src/services/storyMemoryService';
import {
  advanceBookDays,
  advanceBookTimeByMinutes,
  applyValidatedTurnTimeTransition,
  createInitialTimeEngineState,
  deriveWeekdayFromDate,
  ensureBookTimeEngineInitialized,
  setSameDayTimeOrPeriod,
} from '../src/services/timeEngineService';
import {
  AiProviderConfig,
  BackgroundAsset,
  BookRecord,
  CharacterAsset,
  DiaryEntry,
  ImportedStoryRecord,
  PlayerCharacterProfile,
  ScheduleExceptionRecord,
  StoryMemoryState,
  StoryTurn,
  WeeklyTimetableEntry,
} from '../src/types/vn';

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`❌ Assertion Failed: ${message}`);
    process.exit(1);
  }
}

const backgrounds: BackgroundAsset[] = [
  {
    id: 'great_hall',
    name: 'Great Hall',
    blobId: 'bg_great_hall',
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
  {
    id: 'potions_dungeon',
    name: 'Potions Dungeon',
    blobId: 'bg_potions',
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

const gryffindorYear5Profile: PlayerCharacterProfile = {
  id: 'player_gryf_5',
  name: 'Lyra Vance',
  creationMethod: 'manual',
  attributes: {
    house: 'Gryffindor',
    year: 'Fifth Year',
    bloodStatus: 'Half-blood',
  },
  confirmedAt: 1,
} as PlayerCharacterProfile;

function makeBook(overrides?: Partial<BookRecord>): BookRecord {
  return {
    id: 'book_ts_1',
    title: 'Hogwarts Chronicle',
    description: 'Time & Schedule Test Book',
    genre: 'Fantasy',
    universe: 'Harry Potter',
    status: 'in_progress',
    createdAt: 100,
    updatedAt: 200,
    lastPlayedAt: 200,
    activeStoryId: 'story_ts_1',
    characterIds: ['draco_malfoy', 'professor_flitwick'],
    currentChapter: 'Chapter 1: First Week',
    playerCharacterProfile: gryffindorYear5Profile,
    storyTimeline: {
      enabled: true,
      appliedEvents: [],
      currentYearLabel: 'Fifth Year',
      currentStoryYear: 1995,
      currentStoryDate: 'Sep. 1, 1995',
      currentTimeOfDay: 'morning',
    },
    ...overrides,
  };
}

function makeLesson(overrides: Partial<WeeklyTimetableEntry> & { id: string; subject: string }): WeeklyTimetableEntry {
  return {
    weekday: 'Monday',
    startTime: '09:00',
    endTime: '10:30',
    houses: ['Gryffindor'],
    yearGroups: [5],
    recurrence: 'weekly',
    isActive: true,
    createdAt: 100,
    updatedAt: 100,
    ...overrides,
  };
}

function makeStory(overrides?: Partial<ImportedStoryRecord>): ImportedStoryRecord {
  return {
    id: 'story_ts_1',
    title: 'Hogwarts Playthrough',
    createdAt: 100,
    updatedAt: 500,
    transcriptFileName: 'transcript.json',
    originalTranscriptJson: '[]',
    parsedMessages: [],
    hasStoryBible: true,
    originalStoryBibleText: 'CANON STORY BIBLE',
    editedStoryBibleText: 'CANON STORY BIBLE',
    gameBibleText: 'CANON GAME RULES',
    editableSummary: 'Story summary',
    extractedContinuityRules: [],
    extractedCharacterProfiles: [],
    detectedCharacters: ['Draco Malfoy', 'Professor Flitwick'],
    potentialConflicts: [],
    continuationPoint: {
      turnId: 'turn_prev',
      lastSpeaker: 'Professor Flitwick',
      lastDialogue: 'Welcome to class.',
      backgroundId: 'great_hall',
      locationName: 'Great Hall',
      characters: [],
    },
    ...overrides,
  };
}

function makeTurn(overrides?: Partial<StoryTurn>): StoryTurn {
  return {
    backgroundId: 'great_hall',
    locationName: 'Great Hall',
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
    dialogue: 'Morning.',
    ...overrides,
  };
}

async function runTests() {
  console.log('Running Time & Schedule Engine tests...');
  const ctx = {
    characters,
    playerCharacterProfile: gryffindorYear5Profile,
    detectedCharacters: ['Draco Malfoy', 'Professor Flitwick'],
  };

  // =========================================================================
  // TEST 1: Leap year calendar math (1996-02-28 -> 1996-02-29 -> 1996-03-01)
  // =========================================================================
  {
    const s0 = createInitialTimeEngineState({
      bookId: 'b1',
      currentDate: '1996-02-28',
      currentTime: '10:00',
    });
    const s1 = advanceBookDays(s0, 1, { reason: 'Next day in leap year' });
    const s2 = advanceBookDays(s1, 1, { reason: 'Day after leap day' });
    assert(s1.currentDate === '1996-02-29', `Test 1: Expected 1996-02-29, got ${s1.currentDate}`);
    assert(s1.currentWeekday === 'Thursday', `Test 1: Expected Thursday for 1996-02-29, got ${s1.currentWeekday}`);
    assert(s2.currentDate === '1996-03-01', `Test 1: Expected 1996-03-01, got ${s2.currentDate}`);
    assert(s2.currentWeekday === 'Friday', `Test 1: Expected Friday for 1996-03-01, got ${s2.currentWeekday}`);
  }

  // =========================================================================
  // TEST 2: Non-leap year calendar math (1995-02-28 -> 1995-03-01)
  // =========================================================================
  {
    const s0 = createInitialTimeEngineState({
      bookId: 'b1',
      currentDate: '1995-02-28',
      currentTime: '10:00',
    });
    const s1 = advanceBookDays(s0, 1, { reason: 'Next day in non-leap year' });
    assert(s1.currentDate === '1995-03-01', `Test 2: Expected 1995-03-01, got ${s1.currentDate}`);
    assert(s1.currentWeekday === 'Wednesday', `Test 2: Expected Wednesday, got ${s1.currentWeekday}`);
  }

  // =========================================================================
  // TEST 3: Year boundary rollover (1995-12-31 -> 1996-01-01)
  // =========================================================================
  {
    const s0 = createInitialTimeEngineState({
      bookId: 'b1',
      currentDate: '1995-12-31',
      currentTime: '22:00',
    });
    const s1 = advanceBookDays(s0, 1, { reason: 'New Year transition' });
    assert(s1.currentDate === '1996-01-01', `Test 3: Expected 1996-01-01, got ${s1.currentDate}`);
    assert(s1.currentWeekday === 'Monday', `Test 3: Expected Monday for 1996-01-01, got ${s1.currentWeekday}`);
  }

  // =========================================================================
  // TEST 4: Derived Gregorian weekday accuracy
  // =========================================================================
  {
    assert(deriveWeekdayFromDate('1995-09-01') === 'Friday', 'Test 4: 1995-09-01 must be Friday');
    assert(deriveWeekdayFromDate('1995-09-02') === 'Saturday', 'Test 4: 1995-09-02 must be Saturday');
    assert(deriveWeekdayFromDate('1995-09-04') === 'Monday', 'Test 4: 1995-09-04 must be Monday');
  }

  // =========================================================================
  // TEST 5: Minute & midnight rollover (23:30 + 60m -> next day 00:30)
  // =========================================================================
  {
    const s0 = createInitialTimeEngineState({
      bookId: 'b1',
      currentDate: '1995-09-01',
      currentTime: '23:30',
    });
    const s1 = advanceBookTimeByMinutes(s0, 60, { reason: 'Patrol past midnight' });
    assert(s1.currentDate === '1995-09-02', `Test 5: Midnight rollover date expected 1995-09-02, got ${s1.currentDate}`);
    assert(s1.currentTime === '00:30', `Test 5: Expected 00:30, got ${s1.currentTime}`);
    assert(s1.currentWeekday === 'Saturday', `Test 5: Expected Saturday, got ${s1.currentWeekday}`);
    assert(s1.timeOfDay === 'night', `Test 5: Expected night, got ${s1.timeOfDay}`);
  }

  // =========================================================================
  // TEST 6: Ordinary turn & chapter/scene change NEVER auto-advance clock
  // =========================================================================
  {
    const s0 = createInitialTimeEngineState({
      bookId: 'b1',
      currentDate: '1995-09-04',
      currentTime: '09:15',
      currentLocation: 'Great Hall',
    });
    const ordinaryTurn = makeTurn({
      backgroundId: 'charms_classroom',
      locationName: 'Charms Classroom',
      sceneUpdate: { transition: true, location: 'Charms Classroom', reason: 'physical_arrival' },
      narration: 'Chapter 2: Entering the Charms Classroom. Students took their seats.',
      dialogue: 'Good morning, everyone.',
    });
    const res = applyValidatedTurnTimeTransition({
      state: s0,
      turn: ordinaryTurn,
      playerAction: 'Walk into Chapter 2 scene in Charms Classroom.',
      turnId: 't_noop',
    });
    assert(res.transitionRecord.status === 'no_op', `Test 6: Expected no_op, got ${res.transitionRecord.status}`);
    assert(res.nextState.currentDate === '1995-09-04', 'Test 6: Date must remain 1995-09-04');
    assert(res.nextState.currentTime === '09:15', 'Test 6: Time must remain 09:15');
    assert(res.nextState.currentLocation === 'Charms Classroom', 'Test 6: Location updates without warping clock');
  }

  // =========================================================================
  // TEST 7: Vague / ambiguous cues mark 'uncertain' & preserve lastConfirmedUpdate
  // =========================================================================
  {
    const s0 = createInitialTimeEngineState({
      bookId: 'b1',
      currentDate: '1995-09-04',
      currentTime: '10:30',
    });
    const vagueProseTurn = makeTurn({
      narration: 'Some time later, shadows lengthened along the corridor wall.',
      dialogue: 'Did you hear that?',
    });
    const res1 = applyValidatedTurnTimeTransition({
      state: s0,
      turn: vagueProseTurn,
      turnId: 't_vague_1',
    });
    assert(res1.nextState.timelineStatus === 'uncertain', 'Test 7a: Vague prose cue must set timelineStatus="uncertain"');
    assert(res1.nextState.currentDate === '1995-09-04', 'Test 7a: currentDate must NOT advance on vague cue');
    assert(res1.nextState.lastConfirmedUpdate?.currentDate === '1995-09-04', 'Test 7a: lastConfirmedUpdate date preserved');
    assert(res1.nextState.lastConfirmedUpdate?.currentTime === '10:30', 'Test 7a: lastConfirmedUpdate time preserved');

    const vagueProposalTurn = makeTurn({
      narration: 'They waited in the corridor.',
      timeProposal: { action: 'uncertain', confidence: 'vague', narrativeCue: 'later' },
    });
    const res2 = applyValidatedTurnTimeTransition({
      state: s0,
      turn: vagueProposalTurn,
      turnId: 't_vague_2',
    });
    assert(res2.nextState.timelineStatus === 'uncertain', 'Test 7b: AI vague timeProposal must mark uncertain');
    assert(res2.transitionRecord.status === 'uncertain', 'Test 7b: Transition record must be uncertain');
    assert(res2.nextState.currentDate === '1995-09-04' && res2.nextState.currentTime === '10:30', 'Test 7b: Clock preserved');
  }

  // =========================================================================
  // TEST 8: Empty timetable by default (never fabricates Hogwarts classes)
  // =========================================================================
  {
    const rawBook = makeBook();
    const initSched = ensureBookScheduleInitialized({ book: rawBook, story: makeStory() });
    assert(initSched.changed === true, 'Test 8: First init creates scheduleConfig');
    assert(initSched.scheduleConfig.lessons.length === 0, 'Test 8: Default lessons must be empty array');
    assert(initSched.scheduleConfig.exceptions.length === 0, 'Test 8: Default exceptions must be empty');
    assert(initSched.scheduleConfig.protagonistHouse === 'Gryffindor', 'Test 8: Recovers house from profile');
    assert(initSched.scheduleConfig.protagonistYear === 5, 'Test 8: Recovers numeric year 5 from profile');
  }

  // =========================================================================
  // TEST 9: Schedule Resolver — current lesson in progress vs free period + minutesUntilNextLesson
  // =========================================================================
  {
    let cfg = ensureBookScheduleInitialized({ book: makeBook() }).scheduleConfig;
    cfg = upsertTimetableLesson(
      cfg,
      makeLesson({
        id: 'mon_charms',
        subject: 'Charms',
        weekday: 'Monday',
        startTime: '09:00',
        endTime: '10:30',
        classroom: 'Charms Classroom 2E',
        teacher: 'Professor Flitwick',
      })
    );
    cfg = upsertTimetableLesson(
      cfg,
      makeLesson({
        id: 'mon_dada',
        subject: 'Defense Against the Dark Arts',
        weekday: 'Monday',
        startTime: '11:30',
        endTime: '13:00',
        classroom: 'DADA Classroom 3C',
      })
    );

    const duringCharms = createInitialTimeEngineState({
      bookId: 'b1',
      currentDate: '1995-09-04', // Monday
      currentTime: '09:30',
    });
    const resDuring = resolveScheduleContext({
      timeState: duringCharms,
      scheduleConfig: cfg,
      protagonistHouse: 'Gryffindor',
      protagonistYear: 5,
    });
    assert(resDuring.currentLesson?.subject === 'Charms', 'Test 9a: 09:30 must resolve currentLesson=Charms');
    assert(resDuring.nextLessonToday?.subject === 'Defense Against the Dark Arts', 'Test 9a: nextLessonToday=DADA');
    assert(resDuring.minutesUntilNextLesson === 120, `Test 9a: Expected 120m until DADA, got ${resDuring.minutesUntilNextLesson}`);

    const freePeriod = createInitialTimeEngineState({
      bookId: 'b1',
      currentDate: '1995-09-04',
      currentTime: '11:00',
    });
    const resFree = resolveScheduleContext({
      timeState: freePeriod,
      scheduleConfig: cfg,
      protagonistHouse: 'Gryffindor',
      protagonistYear: 5,
    });
    assert(resFree.currentLesson === null, 'Test 9b: 11:00 must be a free period');
    assert(resFree.nextLessonToday?.subject === 'Defense Against the Dark Arts', 'Test 9b: Next lesson today is DADA');
    assert(resFree.minutesUntilNextLesson === 30, `Test 9b: Expected 30m until DADA, got ${resFree.minutesUntilNextLesson}`);
  }

  // =========================================================================
  // TEST 10: Friday evening after last lesson skips weekend to Monday morning
  // =========================================================================
  {
    let cfg = ensureBookScheduleInitialized({ book: makeBook() }).scheduleConfig;
    cfg = upsertTimetableLesson(
      cfg,
      makeLesson({
        id: 'fri_herb',
        subject: 'Herbology',
        weekday: 'Friday',
        startTime: '14:00',
        endTime: '15:30',
      })
    );
    cfg = upsertTimetableLesson(
      cfg,
      makeLesson({
        id: 'mon_transfig',
        subject: 'Transfiguration',
        weekday: 'Monday',
        startTime: '09:00',
        endTime: '10:30',
      })
    );
    const friEvening = createInitialTimeEngineState({
      bookId: 'b1',
      currentDate: '1995-09-01', // Friday
      currentTime: '19:30',
    });
    const res = resolveScheduleContext({
      timeState: friEvening,
      scheduleConfig: cfg,
      protagonistHouse: 'Gryffindor',
      protagonistYear: 5,
    });
    assert(res.nextLessonToday === null, 'Test 10: No remaining lessons Friday evening');
    assert(res.nextChronologicalLesson?.subject === 'Transfiguration', 'Test 10: Next chronological lesson skips weekend to Monday Transfiguration');
    assert(res.nextChronologicalLesson?.dateIso === '1995-09-04', `Test 10: Expected 1995-09-04, got ${res.nextChronologicalLesson?.dateIso}`);
  }

  // =========================================================================
  // TEST 11: House isolation (Gryffindor vs Slytherin + otherHouseLessonsToday)
  // =========================================================================
  {
    let cfg = ensureBookScheduleInitialized({ book: makeBook() }).scheduleConfig;
    cfg = upsertTimetableLesson(
      cfg,
      makeLesson({
        id: 'mon_potions_slyth',
        subject: 'Potions',
        weekday: 'Monday',
        startTime: '09:00',
        endTime: '10:30',
        houses: ['Slytherin'],
        yearGroups: [5],
        teacher: 'Professor Snape',
      })
    );
    cfg = upsertTimetableLesson(
      cfg,
      makeLesson({
        id: 'mon_charms_gryf',
        subject: 'Charms',
        weekday: 'Monday',
        startTime: '11:00',
        endTime: '12:30',
        houses: ['Gryffindor', 'Ravenclaw'],
        yearGroups: [5],
      })
    );
    const monMorning = createInitialTimeEngineState({
      bookId: 'b1',
      currentDate: '1995-09-04',
      currentTime: '09:30',
    });
    const res = resolveScheduleContext({
      timeState: monMorning,
      scheduleConfig: cfg,
      protagonistHouse: 'Gryffindor',
      protagonistYear: 5,
      targetCharacterHouse: 'Slytherin',
      targetCharacterName: 'Draco Malfoy',
    });
    assert(res.currentLesson === null, 'Test 11: Gryffindor protagonist does NOT have Slytherin Potions at 09:30');
    assert(res.todaysLessons.length === 1 && res.todaysLessons[0].subject === 'Charms', 'Test 11: Only Charms appears in Gryffindor schedule');
    assert(res.otherHouseLessonsToday.length === 1 && res.otherHouseLessonsToday[0].subject === 'Potions', 'Test 11: Potions tracked under otherHouseLessonsToday');
    assert(Boolean(res.otherCharacterScheduleNotice?.includes('Potions')), 'Test 11: Generates otherCharacterScheduleNotice');
  }

  // =========================================================================
  // TEST 12: Year group filtering (yearGroups: [5] vs [1])
  // =========================================================================
  {
    let cfg = ensureBookScheduleInitialized({ book: makeBook() }).scheduleConfig;
    cfg = upsertTimetableLesson(
      cfg,
      makeLesson({
        id: 'y1_flying',
        subject: 'Flying',
        weekday: 'Monday',
        startTime: '15:00',
        endTime: '16:00',
        houses: ['All'],
        yearGroups: [1],
      })
    );
    cfg = upsertTimetableLesson(
      cfg,
      makeLesson({
        id: 'y5_owls',
        subject: 'Ancient Runes',
        weekday: 'Monday',
        startTime: '15:00',
        endTime: '16:00',
        houses: ['All'],
        yearGroups: [5],
      })
    );
    const monAfternoon = createInitialTimeEngineState({
      bookId: 'b1',
      currentDate: '1995-09-04',
      currentTime: '15:10',
    });
    const res = resolveScheduleContext({
      timeState: monAfternoon,
      scheduleConfig: cfg,
      protagonistHouse: 'Gryffindor',
      protagonistYear: 5,
    });
    assert(res.todaysLessons.length === 1 && res.todaysLessons[0].subject === 'Ancient Runes', 'Test 12: Year 5 student excludes Year 1 Flying');
  }

  // =========================================================================
  // TEST 13: Schedule exceptions (cancelled, rescheduled, special_event) + Sunday toggle
  // =========================================================================
  {
    assert(getWeekdaysToDisplay(false).length === 6 && !getWeekdaysToDisplay(false).includes('Sunday'), 'Test 13a: Default Mon-Sat');
    assert(getWeekdaysToDisplay(true).length === 7 && getWeekdaysToDisplay(true).includes('Sunday'), 'Test 13a: Optional Sunday toggle');

    let cfg = ensureBookScheduleInitialized({ book: makeBook() }).scheduleConfig;
    cfg = upsertTimetableLesson(
      cfg,
      makeLesson({
        id: 'tue_potions',
        subject: 'Potions',
        weekday: 'Tuesday',
        startTime: '09:00',
        endTime: '10:30',
        classroom: 'Dungeon 1',
      })
    );
    cfg = upsertTimetableLesson(
      cfg,
      makeLesson({
        id: 'tue_herb',
        subject: 'Herbology',
        weekday: 'Tuesday',
        startTime: '11:00',
        endTime: '12:30',
        classroom: 'Greenhouse 3',
      })
    );
    const exCancel: ScheduleExceptionRecord = {
      id: 'ex_1',
      date: '1995-09-05',
      lessonId: 'tue_potions',
      subject: 'Potions',
      type: 'cancelled',
      reason: 'Cauldron explosion in dungeon',
      createdAt: 100,
    };
    const exResched: ScheduleExceptionRecord = {
      id: 'ex_2',
      date: '1995-09-05',
      lessonId: 'tue_herb',
      subject: 'Herbology',
      type: 'rescheduled',
      newStartTime: '14:00',
      newEndTime: '15:30',
      newClassroom: 'Greenhouse 1',
      reason: 'Frost in Greenhouse 3',
      createdAt: 100,
    };
    const exSpecial: ScheduleExceptionRecord = {
      id: 'ex_3',
      date: '1995-09-05',
      type: 'special_event',
      subject: 'Dueling Club Briefing',
      newStartTime: '19:00',
      newEndTime: '20:30',
      newLocation: 'Great Hall',
      reason: 'Mandatory assembly',
      createdAt: 100,
    };
    cfg = upsertScheduleException(cfg, exCancel);
    cfg = upsertScheduleException(cfg, exResched);
    cfg = upsertScheduleException(cfg, exSpecial);

    const tueLessons = getEffectiveScheduleForDate({
      scheduleConfig: cfg,
      dateIso: '1995-09-05',
      protagonistHouse: 'Gryffindor',
      protagonistYear: 5,
    });
    const potions = tueLessons.find((l) => l.subject === 'Potions');
    const herb = tueLessons.find((l) => l.subject === 'Herbology');
    const special = tueLessons.find((l) => l.subject === 'Dueling Club Briefing');
    assert(potions?.isCancelled === true, 'Test 13b: Potions marked cancelled');
    assert(herb?.isRescheduled === true && herb.startTime === '14:00' && herb.classroom === 'Greenhouse 1', 'Test 13b: Herbology rescheduled to 14:00 Greenhouse 1');
    assert(special?.isSpecialEvent === true && special.startTime === '19:00', 'Test 13b: Special event injected at 19:00');

    cfg = deleteScheduleException(cfg, 'ex_3');
    cfg = deleteTimetableLesson(cfg, 'tue_potions');
    assert(cfg.lessons.length === 1 && cfg.exceptions.length === 1, 'Test 13c: Deleting lesson cascades its exceptions');
  }

  // =========================================================================
  // TEST 14: Timetable presence NEVER auto-marks classes as attended
  // =========================================================================
  {
    let cfg = ensureBookScheduleInitialized({ book: makeBook() }).scheduleConfig;
    cfg = upsertTimetableLesson(
      cfg,
      makeLesson({
        id: 'mon_charms_auto',
        subject: 'Charms',
        weekday: 'Monday',
        startTime: '09:00',
        endTime: '10:30',
      })
    );
    const monAfternoon = createInitialTimeEngineState({
      bookId: 'b1',
      currentDate: '1995-09-04',
      currentTime: '16:00',
    });
    const res = resolveScheduleContext({
      timeState: monAfternoon,
      scheduleConfig: cfg,
      eventLedger: [],
      protagonistHouse: 'Gryffindor',
      protagonistYear: 5,
    });
    assert(res.todaysLessons[0].alreadyAttendedToday === false, 'Test 14: Scheduled class passed by clock must NOT auto-mark attended');
  }

  // =========================================================================
  // TEST 15: Attending a class records entry in Event Ledger & sets alreadyAttendedToday
  // =========================================================================
  {
    let cfg = ensureBookScheduleInitialized({ book: makeBook() }).scheduleConfig;
    cfg = upsertTimetableLesson(
      cfg,
      makeLesson({
        id: 'mon_charms_1',
        subject: 'Charms',
        weekday: 'Monday',
        startTime: '09:00',
        endTime: '10:30',
        classroom: 'Charms Classroom 2E',
      })
    );
    const monMorning = createInitialTimeEngineState({
      bookId: 'b1',
      currentDate: '1995-09-04',
      currentTime: '09:45',
    });
    const ledger = commitTurnEventsToLedger({
      bookId: 'b1',
      existingLedger: [],
      storyEventsFromTurn: [],
      scheduleProposals: [{ type: 'attended', subject: 'Charms', reason: 'Practiced Summoning Charm' }],
      timeState: monMorning,
      scheduleConfig: cfg,
      turnId: 'turn_charms_att',
      witnesses: ['Lyra Vance', 'Professor Flitwick'],
    });
    assert(ledger.length === 1 && ledger[0].status === 'attended' && ledger[0].occurrenceDate === '1995-09-04', 'Test 15: Event Ledger recorded attendance on 1995-09-04');
    const resAfter = resolveScheduleContext({
      timeState: monMorning,
      scheduleConfig: cfg,
      eventLedger: ledger,
      protagonistHouse: 'Gryffindor',
      protagonistYear: 5,
    });
    assert(resAfter.todaysLessons[0].alreadyAttendedToday === true, 'Test 15: Charms now reports alreadyAttendedToday=true');
    assert(resAfter.todaysRemainingLessons.length === 0, 'Test 15: Attended Charms removed from todaysRemainingLessons');
    const stats = buildEventLedgerStats(ledger);
    assert(stats.attendedCount === 1 && stats.totalEntries === 1, 'Test 15: Ledger stats reflect 1 attended entry');
  }

  // =========================================================================
  // TEST 16: Two separate sessions of same class on same day stay distinct by time slot
  // =========================================================================
  {
    let cfg = ensureBookScheduleInitialized({ book: makeBook() }).scheduleConfig;
    cfg = upsertTimetableLesson(
      cfg,
      makeLesson({
        id: 'charms_am',
        subject: 'Charms',
        weekday: 'Monday',
        startTime: '09:00',
        endTime: '10:30',
      })
    );
    cfg = upsertTimetableLesson(
      cfg,
      makeLesson({
        id: 'charms_pm',
        subject: 'Charms',
        weekday: 'Monday',
        startTime: '14:00',
        endTime: '15:30',
      })
    );
    const ledgerRes = recordEventInLedger({
      ledger: [],
      entry: {
        bookId: 'b1',
        eventType: 'class_attendance',
        subjectOrActivity: 'Charms',
        occurrenceDate: '1995-09-04',
        startTime: '09:00',
        endTime: '10:30',
        participants: ['Lyra Vance'],
        witnesses: ['Professor Flitwick'],
        sourceTurnIds: ['t_am'],
        temporalConfidence: 'confirmed',
        status: 'attended',
      },
    });
    const ledger2Res = recordEventInLedger({
      ledger: ledgerRes.nextLedger,
      entry: {
        bookId: 'b1',
        eventType: 'class_attendance',
        subjectOrActivity: 'Charms',
        occurrenceDate: '1995-09-04',
        startTime: '14:00',
        endTime: '15:30',
        participants: ['Lyra Vance'],
        witnesses: ['Professor Flitwick'],
        sourceTurnIds: ['t_pm'],
        temporalConfidence: 'confirmed',
        status: 'attended',
      },
    });
    assert(ledger2Res.nextLedger.length === 2, 'Test 16a: Two different startTimes on same day must create 2 distinct ledger entries');

    const monNoon = createInitialTimeEngineState({
      bookId: 'b1',
      currentDate: '1995-09-04',
      currentTime: '12:00',
    });
    const sc = resolveScheduleContext({
      timeState: monNoon,
      scheduleConfig: cfg,
      eventLedger: ledgerRes.nextLedger, // only morning attended
      protagonistHouse: 'Gryffindor',
      protagonistYear: 5,
    });
    assert(sc.todaysLessons[0].alreadyAttendedToday === true, 'Test 16b: 09:00 Charms marked attended');
    assert(sc.todaysLessons[1].alreadyAttendedToday === false, 'Test 16b: 14:00 Charms still NOT attended');
    assert(sc.todaysRemainingLessons.length === 1 && sc.todaysRemainingLessons[0].startTime === '14:00', 'Test 16b: 14:00 Charms remains in todaysRemainingLessons');
  }

  // =========================================================================
  // TEST 17: Historical Day 1 event recalled on Day 5 preserves Day 1 occurrenceDate
  // =========================================================================
  {
    const day1Book = makeBook({
      timeEngine: createInitialTimeEngineState({ bookId: 'b1', currentDate: '1995-09-01', currentTime: '19:00' }),
      storyTimeline: { enabled: true, appliedEvents: [], currentStoryYear: 1995, currentStoryDate: 'Sep. 1, 1995', currentTimeOfDay: 'evening' },
    });
    const m1 = mergeTurnMemoryUpdates({
      existingMemory: null,
      memoryUpdates: {
        events: [
          {
            category: 'event',
            summary: 'Draco walked Lyra up the staircase.',
            participants: ['Draco Malfoy', 'Lyra Vance'],
            inBookDate: 'Sep. 1, 1995',
            inBookTimeOfDay: 'evening',
            temporalConfidence: 'confirmed',
            resolved: true,
          },
        ],
      },
      turn: makeTurn({ dialogue: 'Watch the trick step.' }),
      turnId: 'd1_turn',
      messageIds: ['m1'],
      ctx,
      activeBook: day1Book,
      timestamp: 100,
    });

    const day5Book = makeBook({
      timeEngine: createInitialTimeEngineState({ bookId: 'b1', currentDate: '1995-09-05', currentTime: '20:00' }),
      storyTimeline: { enabled: true, appliedEvents: [], currentStoryYear: 1995, currentStoryDate: 'Sep. 5, 1995', currentTimeOfDay: 'evening' },
    });
    const m2 = mergeTurnMemoryUpdates({
      existingMemory: m1.nextMemory,
      memoryUpdates: {
        events: [
          {
            category: 'event',
            summary: 'Draco walked Lyra up the staircase.',
            participants: ['Draco Malfoy', 'Lyra Vance'],
            isRecallOnly: true,
            recalledBy: 'Draco Malfoy',
          },
        ],
      },
      turn: makeTurn({ dialogue: 'Remember when I walked you up the stairs back on September 1st?' }),
      turnId: 'd5_recall',
      messageIds: ['m2'],
      ctx,
      activeBook: day5Book,
      timestamp: 500,
    });
    assert(m2.nextMemory.events.length === 1, 'Test 17: Recall must not duplicate event');
    assert(m2.nextMemory.events[0].occurredAt?.inBookDate === 'Sep. 1, 1995', 'Test 17: Original occurrence date stays Sep. 1, 1995');
    assert(Boolean(m2.nextMemory.events[0].recalledAt?.some((r) => r.inBookDate === 'Sep. 5, 1995')), 'Test 17: Recall date recorded as Sep. 5, 1995');
  }

  // =========================================================================
  // TEST 18: Continuity validator catches schedule_contradiction
  // =========================================================================
  {
    let cfg = ensureBookScheduleInitialized({ book: makeBook() }).scheduleConfig;
    cfg = upsertTimetableLesson(
      cfg,
      makeLesson({ id: 'c1', subject: 'Charms', weekday: 'Monday', startTime: '09:00', endTime: '10:30', houses: ['Gryffindor'] })
    );
    cfg = upsertTimetableLesson(
      cfg,
      makeLesson({ id: 'p_cancel', subject: 'Potions', weekday: 'Monday', startTime: '11:00', endTime: '12:30', houses: ['Gryffindor'] })
    );
    cfg = upsertTimetableLesson(
      cfg,
      makeLesson({ id: 'herb_slyth', subject: 'Herbology', weekday: 'Monday', startTime: '13:00', endTime: '14:30', houses: ['Slytherin'] })
    );
    cfg = upsertScheduleException(cfg, {
      id: 'ex_cancel_p',
      date: '1995-09-04',
      lessonId: 'p_cancel',
      subject: 'Potions',
      type: 'cancelled',
      reason: 'Professor Snape away',
      createdAt: 100,
    });

    const ledger = [
      recordEventInLedger({
        ledger: [],
        entry: {
          bookId: 'b1',
          eventType: 'class_attendance',
          subjectOrActivity: 'Charms',
          occurrenceDate: '1995-09-04',
          startTime: '09:00',
          endTime: '10:30',
          participants: ['Lyra Vance'],
          witnesses: ['Professor Flitwick'],
          sourceTurnIds: ['t_c1'],
          temporalConfidence: 'confirmed',
          status: 'attended',
          timetableLessonId: 'c1',
        },
      }).recorded,
    ];
    const monMidday = createInitialTimeEngineState({ bookId: 'b1', currentDate: '1995-09-04', currentTime: '11:15' });
    const sc = resolveScheduleContext({
      timeState: monMidday,
      scheduleConfig: cfg,
      eventLedger: ledger,
      protagonistHouse: 'Gryffindor',
      protagonistYear: 5,
    });

    const badAttendedTurn = makeTurn({ dialogue: 'We still have Charms later today.' });
    const check1 = validateTurnContinuityAndPerspective({
      turn: badAttendedTurn,
      scheduleContext: sc,
      eventLedger: ledger,
      playerCharacterProfile: gryffindorYear5Profile,
    });
    assert(check1.issues.some((i) => i.code === 'schedule_contradiction'), 'Test 18a: Must flag already-attended Charms claimed as upcoming');

    const badCancelledTurn = makeTurn({ narration: 'Sitting in the Potions class, everyone stirred their cauldrons.' });
    const check2 = validateTurnContinuityAndPerspective({
      turn: badCancelledTurn,
      scheduleContext: sc,
      eventLedger: ledger,
      playerCharacterProfile: gryffindorYear5Profile,
    });
    assert(check2.issues.some((i) => i.code === 'schedule_contradiction'), 'Test 18b: Must flag cancelled Potions depicted as actively running');

    const badHouseTurn = makeTurn({ dialogue: 'We have Herbology right after lunch.' });
    const check3 = validateTurnContinuityAndPerspective({
      turn: badHouseTurn,
      scheduleContext: sc,
      eventLedger: ledger,
      playerCharacterProfile: gryffindorYear5Profile,
    });
    assert(check3.issues.some((i) => i.code === 'schedule_contradiction'), 'Test 18c: Must flag Slytherin-only Herbology claimed as protagonist class');
  }

  // =========================================================================
  // TEST 19: Prompt builders separate Current Time, Schedule, and Event Ledger
  // =========================================================================
  {
    const te = createInitialTimeEngineState({
      bookId: 'b1',
      currentDate: '1995-09-04',
      currentTime: '09:30',
      currentLocation: 'Charms Classroom',
    });
    let cfg = ensureBookScheduleInitialized({ book: makeBook() }).scheduleConfig;
    cfg = upsertTimetableLesson(
      cfg,
      makeLesson({ id: 'l_c', subject: 'Charms', weekday: 'Monday', startTime: '09:00', endTime: '10:30', classroom: 'Room 2E' })
    );
    cfg = upsertTimetableLesson(
      cfg,
      makeLesson({ id: 'l_s', subject: 'Potions', weekday: 'Monday', startTime: '09:00', endTime: '10:30', houses: ['Slytherin'] })
    );
    const sc = resolveScheduleContext({
      timeState: te,
      scheduleConfig: cfg,
      protagonistHouse: 'Gryffindor',
      protagonistYear: 5,
    });
    const prompt = buildAuthoritativeTimelinePromptSection({
      timeline: { currentStoryYear: 1995, currentStoryDate: 'Sep. 4, 1995', currentTime: '09:30', weekday: 'Monday', updatedAt: 1 },
      timeEngine: te,
      scheduleContext: sc,
      eventLedger: [],
    });
    assert(prompt.includes('1. CURRENT STORY TIME') && prompt.includes('Monday (authoritatively derived from calendar)'), 'Test 19a: Includes derived weekday');
    assert(prompt.includes('CURRENT LESSON IN PROGRESS: Charms (09:00–10:30)'), 'Test 19a: Includes active protagonist lesson');
    assert(prompt.includes('OTHER-HOUSE SCHEDULE ISOLATION') && prompt.includes('Potions (Slytherin, 09:00)'), 'Test 19a: Isolates Slytherin Potions');
    assert(prompt.includes('3. EVENT LEDGER (FACTUAL CHRONOLOGICAL RECORD):'), 'Test 19a: Includes Event Ledger section');

    const dg = buildDialogueSuggestionGroundingSection({
      playerCharacterProfile: gryffindorYear5Profile,
      scheduleContext: sc,
      timelineSnapshot: { currentStoryDate: 'Sep. 4, 1995', weekday: 'Monday', currentTime: '09:30', updatedAt: 1 },
      currentLocation: 'Charms Classroom',
      presentParticipants: ['Professor Flitwick'],
    });
    assert(dg.promptSection.includes('Active Protagonist Class Now: Charms'), 'Test 19b: Dialogue choice grounding knows active class');
  }

  // =========================================================================
  // TEST 20: applyValidatedTurnTimeTransition accepts valid proposals & rejects invalid jumps
  // =========================================================================
  {
    const s0 = createInitialTimeEngineState({
      bookId: 'b1',
      currentDate: '1995-09-04',
      currentTime: '11:00',
    });
    const resMin = applyValidatedTurnTimeTransition({
      state: s0,
      turn: makeTurn({ timeProposal: { action: 'advance_minutes', minutesDelta: 45, narrativeCue: 'Walked to the library', confidence: 'explicit' } }),
      turnId: 't_m1',
    });
    assert(resMin.transitionRecord.status === 'accepted' && resMin.nextState.currentTime === '11:45', 'Test 20a: Valid advance_minutes advances clock to 11:45');

    const resDayAccepted = applyValidatedTurnTimeTransition({
      state: s0,
      turn: makeTurn({
        narration: 'The next morning, sunlight streamed across the dormitory.',
        timeProposal: { action: 'advance_days', daysDelta: 1, targetTimeOfDay: 'morning', narrativeCue: 'The next morning', confidence: 'explicit' },
      }),
      turnId: 't_d_ok',
    });
    assert(resDayAccepted.transitionRecord.status === 'accepted' && resDayAccepted.nextState.currentDate === '1995-09-05', 'Test 20b: Supported day skip advances to 1995-09-05');

    const resDayRejected = applyValidatedTurnTimeTransition({
      state: s0,
      turn: makeTurn({
        narration: 'Chapter 3: In the corridor outside.',
        timeProposal: { action: 'advance_days', daysDelta: 2, narrativeCue: 'New chapter' },
      }),
      turnId: 't_d_rej',
    });
    assert(resDayRejected.transitionRecord.status === 'rejected' && resDayRejected.nextState.currentDate === '1995-09-04', 'Test 20c: Unsupported chapter day skip is REJECTED');

    const resBackwardRejected = applyValidatedTurnTimeTransition({
      state: s0,
      turn: makeTurn({
        timeProposal: { action: 'set_time', targetTime: '08:00', narrativeCue: 'Earlier that morning' },
      }),
      turnId: 't_back_rej',
    });
    assert(resBackwardRejected.transitionRecord.status === 'rejected' && resBackwardRejected.nextState.currentTime === '11:00', 'Test 20d: Backward same-day time is REJECTED');
  }

  // =========================================================================
  // TEST 21: DeepSeek & Gemini AiOrchestrator prompt parity + proposal extraction
  // =========================================================================
  {
    const te = createInitialTimeEngineState({ bookId: 'b1', currentDate: '1995-09-04', currentTime: '09:15' });
    let cfg = ensureBookScheduleInitialized({ book: makeBook() }).scheduleConfig;
    cfg = upsertTimetableLesson(cfg, makeLesson({ id: 'l1', subject: 'Charms', weekday: 'Monday', startTime: '09:00', endTime: '10:30' }));
    const book = makeBook({ timeEngine: te, scheduleConfig: cfg });
    const mockScene = {
      id: 'sc1',
      name: 'Charms Classroom',
      backgroundId: 'charms_classroom',
      characters: [{ characterId: 'professor_flitwick', characterName: 'Professor Flitwick', expression: 'neutral', position: 'right' as const, isSpeaking: true }],
      createdAt: 1,
      updatedAt: 1,
    };

    const dsCaptured: any[] = [];
    const dsTurn = await AiOrchestrator.advanceStory({
      backgrounds,
      characters,
      currentScene: mockScene,
      history: [],
      playerAction: 'Practice the Summoning Charm.',
      aiConfig: { provider: 'deepseek', deepseekApiKey: 'sk-test', deepseekModel: 'deepseek-chat' } as AiProviderConfig,
      playerCharacterProfile: gryffindorYear5Profile,
      activeBook: book,
      storyMemory: { currentLocation: 'Charms Classroom', version: 1, agreements: [], facts: [], events: [], characterKnowledge: {}, relationships: [], locationHistory: [], updatedAt: 1 },
      streamOverride: false,
      fetchImpl: async (_url, init) => {
        dsCaptured.push(JSON.parse(String(init?.body || '{}')));
        return new Response(
          JSON.stringify({
            backgroundId: 'charms_classroom',
            locationName: 'Charms Classroom',
            sceneUpdate: { transition: false, location: 'Charms Classroom', reason: 'scene_continuity' },
            characters: [{ characterId: 'professor_flitwick', characterName: 'Professor Flitwick', expression: 'neutral', position: 'right', isSpeaking: true }],
            narrative: 'Professor Flitwick nodded approvingly.',
            dialogue: [{ speaker: 'Professor Flitwick', text: 'Splendid wandwork!', expression: 'neutral' }],
            choices: [],
            timeProposal: { action: 'advance_minutes', minutesDelta: 30, narrativeCue: 'Thirty minutes of practice', confidence: 'explicit' },
            scheduleUpdates: [{ type: 'attended', subject: 'Charms', reason: 'Completed practical drill' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
    });
    const dsUser = dsCaptured[0]?.messages?.find((m: any) => m.role === 'user')?.content || '';
    assert(dsUser.includes('AUTHORITATIVE APPLICATION TIME, SCHEDULE & CHRONOLOGY ENGINE'), 'Test 21a: DeepSeek prompt receives Time & Schedule block');
    assert(dsTurn.timeProposal?.action === 'advance_minutes' && dsTurn.timeProposal?.minutesDelta === 30, 'Test 21a: DeepSeek timeProposal preserved');
    assert(dsTurn.scheduleProposals?.[0]?.type === 'attended' && dsTurn.scheduleProposals?.[0]?.subject === 'Charms', 'Test 21a: DeepSeek scheduleUpdates mapped to scheduleProposals');

    const gemCaptured: any[] = [];
    const gemTurn = await AiOrchestrator.advanceStory({
      backgrounds,
      characters,
      currentScene: mockScene,
      history: [],
      playerAction: 'Practice the Summoning Charm.',
      aiConfig: { provider: 'gemini', geminiModel: 'gemini-3.1-flash-lite' } as AiProviderConfig,
      playerCharacterProfile: gryffindorYear5Profile,
      activeBook: book,
      storyMemory: { currentLocation: 'Charms Classroom', version: 1, agreements: [], facts: [], events: [], characterKnowledge: {}, relationships: [], locationHistory: [], updatedAt: 1 },
      streamOverride: false,
      fetchImpl: async (_url, init) => {
        gemCaptured.push(JSON.parse(String(init?.body || '{}')));
        return new Response(
          JSON.stringify({
            backgroundId: 'charms_classroom',
            locationName: 'Charms Classroom',
            sceneUpdate: { transition: false, location: 'Charms Classroom', reason: 'scene_continuity' },
            characters: [{ characterId: 'professor_flitwick', characterName: 'Professor Flitwick', expression: 'neutral', position: 'right', isSpeaking: true }],
            narrative: 'Professor Flitwick smiled.',
            dialogue: [{ speaker: 'Professor Flitwick', text: 'Very good!', expression: 'neutral' }],
            choices: [],
            timeProposal: { action: 'advance_minutes', minutesDelta: 30, confidence: 'explicit' },
            scheduleUpdates: [{ type: 'attended', subject: 'Charms', reason: 'Completed practical drill' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
    });
    assert(String(gemCaptured[0]?.storyMemoryPrompt || '').includes('AUTHORITATIVE APPLICATION TIME, SCHEDULE & CHRONOLOGY ENGINE'), 'Test 21b: Gemini storyMemoryPrompt receives identical Time & Schedule block');
    assert(gemTurn.scheduleProposals?.[0]?.type === 'attended', 'Test 21b: Gemini scheduleUpdates mapped cleanly');
  }

  // =========================================================================
  // TEST 22: Diary reads authoritative book.timeEngine first & surfaces uncertain flag
  // =========================================================================
  {
    const te = {
      ...createInitialTimeEngineState({ bookId: 'b1', currentDate: '1995-09-06', currentTime: '20:15' }),
      timelineStatus: 'uncertain' as const,
    };
    const book = makeBook({ timeEngine: te });
    const resolved = resolveCurrentInBookTimeline(book, null);
    assert(resolved.source === 'time_engine', `Test 22: Expected source='time_engine', got ${resolved.source}`);
    assert(resolved.formattedTimestamp === 'Sep. 6, 1995, Wednesday, 20:15, evening', `Test 22: Unexpected formattedTimestamp: ${resolved.formattedTimestamp}`);
    assert(resolved.timelineStatus === 'uncertain', 'Test 22: Exposes uncertain timelineStatus for Diary badge');
  }

  // =========================================================================
  // TEST 23: Existing saved DiaryEntry.inBookDateTime stays immutable after clock advances
  // =========================================================================
  {
    const teSep1 = createInitialTimeEngineState({ bookId: 'b1', currentDate: '1995-09-01', currentTime: '21:00' });
    const bookSep1 = makeBook({ timeEngine: teSep1 });
    const snapSep1 = resolveCurrentInBookTimeline(bookSep1, null);
    const savedEntry: DiaryEntry = {
      id: 'diary_1',
      bookId: 'b1',
      content: 'First evening in Gryffindor Tower.',
      inBookDateTime: snapSep1.formattedTimestamp,
      createdAt: 100,
      updatedAt: 100,
    };
    const teSep10 = advanceBookDays(teSep1, 9, { targetTime: '09:00', reason: 'Week later' });
    const bookSep10 = makeBook({ timeEngine: teSep10 });
    const snapSep10 = resolveCurrentInBookTimeline(bookSep10, null);
    assert(snapSep10.formattedTimestamp.startsWith('Sep. 10, 1995'), 'Test 23: Live clock moved to Sep. 10');
    assert(Boolean(savedEntry.inBookDateTime?.startsWith('Sep. 1, 1995')), 'Test 23: Saved DiaryEntry.inBookDateTime stays frozen at Sep. 1, 1995');
  }

  // =========================================================================
  // TEST 24: Idempotent non-destructive migration preserves all legacy data
  // =========================================================================
  {
    const legacyBook = makeBook({
      timeEngine: undefined,
      scheduleConfig: undefined,
      storyTimeline: {
        enabled: true,
        appliedEvents: [{ id: 'ev_bday', label: 'Birthday', yearsDelta: 1, appliedAt: 99 }],
        currentYearLabel: 'Fifth Year',
        currentStoryYear: 1995,
        currentStoryDate: 'Sep. 4, 1995',
        currentTimeOfDay: 'afternoon',
      },
    });
    const legacyStory = makeStory({
      parsedMessages: [
        { id: 'pm1', turnId: 't1', role: 'assistant', speaker: 'Professor Flitwick', narrative: 'Class began.', content: 'Wands out.', timestamp: 100 },
      ],
      storyMemory: {
        currentLocation: 'Charms Classroom',
        version: 1,
        chronologyVersion: 3,
        temporalVersion: 3,
        agreements: [],
        facts: [],
        events: [
          {
            id: 'manual_ev',
            occurrenceId: 'occ_manual',
            category: 'milestone',
            chronologicalEventType: 'first_day',
            subjectName: 'First Day at Hogwarts',
            inBookDate: 'Sep. 1, 1995',
            inBookTimeOfDay: 'evening',
            occurredAt: { inBookDate: 'Sep. 1, 1995', inBookTimeOfDay: 'evening', temporalConfidence: 'confirmed' },
            temporalConfidence: 'confirmed',
            temporalStatus: 'historical',
            summary: 'User-confirmed arrival milestone.',
            participants: ['Lyra Vance'],
            witnessedBy: ['Lyra Vance'],
            resolved: true,
            manualOverride: true,
            sourceTurnIds: ['manual_t'],
            sourceMessageIds: [],
            createdAt: 50,
            updatedAt: 50,
          },
        ],
        characterKnowledge: {},
        relationships: [],
        locationHistory: [],
        completedActivities: {},
        updatedAt: 100,
      },
    });

    const migTime1 = ensureBookTimeEngineInitialized({ book: legacyBook, story: legacyStory });
    const migSched1 = ensureBookScheduleInitialized({ book: migTime1.book, story: legacyStory });
    const migMem1 = ensureStoryMemoryInitialized(legacyStory, ctx, migSched1.book);
    const migLedger1 = reconstructEventLedgerFromMemory({ book: migSched1.book, story: legacyStory, memory: migMem1.memory });

    assert(migTime1.timeEngine.currentDate === '1995-09-04', 'Test 24: Migrated Time Engine preserves Sep. 4, 1995');
    assert(migTime1.timeEngine.currentWeekday === 'Monday', 'Test 24: Derived Monday during migration');
    assert(Boolean(migTime1.timeEngine.preMigrationTimelineBackup?.storyTimeline), 'Test 24: Backup captured before migration');
    assert(migSched1.scheduleConfig.lessons.length === 0, 'Test 24: Migration leaves lessons empty');
    assert(migLedger1.ledger.some((e) => e.subjectOrActivity === 'First Day at Hogwarts' && e.occurrenceDate === '1995-09-01'), 'Test 24: Event Ledger backfilled from milestone');
    assert(legacyStory.parsedMessages.length === 1 && legacyStory.continuationPoint?.turnId === 'turn_prev', 'Test 24: parsedMessages & continuationPoint untouched');
    assert(legacyStory.editedStoryBibleText === 'CANON STORY BIBLE' && legacyStory.gameBibleText === 'CANON GAME RULES', 'Test 24: Bibles untouched');

    // Second pass idempotency
    const migTime2 = ensureBookTimeEngineInitialized({ book: migSched1.book, story: legacyStory });
    const migSched2 = ensureBookScheduleInitialized({ book: migTime2.book, story: legacyStory });
    const memWithLedger: StoryMemoryState = { ...migMem1.memory, eventLedger: migLedger1.ledger };
    const migLedger2 = reconstructEventLedgerFromMemory({ book: migSched2.book, story: legacyStory, memory: memWithLedger });

    assert(migTime2.changed === false, 'Test 24: Second Time Engine init is idempotent (changed=false)');
    assert(migSched2.changed === false, 'Test 24: Second Schedule init is idempotent (changed=false)');
    assert(migLedger2.changed === false && migLedger2.ledger.length === migLedger1.ledger.length, 'Test 24: Second Event Ledger backfill is idempotent');
  }

  console.log('✅ All 24 Time & Schedule Engine tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Test runner failed unexpectedly:', err);
  process.exit(1);
});
