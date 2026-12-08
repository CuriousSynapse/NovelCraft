import assert from 'node:assert/strict';
import {
  BackgroundAsset,
  BookRecord,
  ImportedStoryRecord,
  StoryTurn,
} from '../src/types/vn';
import {
  applyManualLocationCorrection,
  applyResolvedTurnToAuthoritativeLocation,
  applyVisualVariantChange,
  reconcileAsyncTurnWithAuthoritativeLocation,
  resolveAuthoritativeLocationForBook,
  resolveTurnSceneTransition,
} from '../src/services/sceneTransitionService';
import {
  mergeTurnMemoryUpdates,
  createEmptyStoryMemoryState,
} from '../src/services/storyMemoryService';
import { formatRegisteredLocationsForPrompt } from '../src/services/backgroundOrganizationService';

const now = Date.now();

function makeBg(
  partial: Pick<
    BackgroundAsset,
    'id' | 'name' | 'physicalLocation' | 'category' | 'visualVariant' | 'aliases' | 'description' | 'blobId'
  >
): BackgroundAsset {
  return {
    ...partial,
    tags: [],
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/png',
    fileSize: 1024,
    createdAt: now,
    updatedAt: now,
  };
}

const REGISTERED_BACKGROUNDS: BackgroundAsset[] = [
  makeBg({
    id: 'great_hall',
    name: 'Great Hall',
    physicalLocation: 'Great Hall',
    category: 'Hogwarts – Common Areas',
    visualVariant: 'Day',
    aliases: ['great hall', 'the great hall'],
    description: 'Candlelit dining hall with four long house tables.',
    blobId: 'blob_gh',
  }),
  makeBg({
    id: 'great_hall_corridor',
    name: 'Great Hall Corridor',
    physicalLocation: 'Great Hall Corridor',
    category: 'Hogwarts – Common Areas',
    visualVariant: 'Day',
    aliases: ['great hall corridor', 'entrance corridor outside great hall'],
    description: 'Stone corridor lined with suits of armor just outside the Great Hall.',
    blobId: 'blob_ghc',
  }),
  makeBg({
    id: 'forbidden_forest',
    name: 'Forbidden Forest',
    physicalLocation: 'Forbidden Forest',
    category: 'Hogwarts – Grounds',
    visualVariant: 'Day',
    aliases: ['forbidden forest', 'dark forest'],
    description: 'Dense ancient woodland bordering the Hogwarts grounds.',
    blobId: 'blob_ff',
  }),
  makeBg({
    id: 'black_lake_day',
    name: 'Black Lake – Day',
    physicalLocation: 'Black Lake',
    category: 'Hogwarts – Grounds',
    visualVariant: 'Day',
    aliases: ['black lake', 'the black lake', 'great lake'],
    description: 'Calm sunlit shore of the Black Lake beneath the castle.',
    blobId: 'blob_bl_day',
  }),
  makeBg({
    id: 'black_lake_night',
    name: 'Black Lake – Night',
    physicalLocation: 'Black Lake',
    category: 'Hogwarts – Grounds',
    visualVariant: 'Night',
    aliases: ['black lake', 'the black lake', 'great lake'],
    description: 'Moonlit shore of the Black Lake under dark starry skies.',
    blobId: 'blob_bl_night',
  }),
  makeBg({
    id: 'hogsmeade_street',
    name: 'Hogsmeade High Street',
    physicalLocation: 'Hogsmeade',
    category: 'Hogsmeade',
    visualVariant: 'Day',
    aliases: ['hogsmeade', 'hogsmeade village', 'high street'],
    description: 'Cobblestone wizarding village street lined with snow-dusted shops.',
    blobId: 'blob_hogsmeade',
  }),
  makeBg({
    id: 'potions_classroom',
    name: 'Potions Classroom',
    physicalLocation: 'Potions Classroom',
    category: 'Hogwarts – Classrooms',
    visualVariant: 'Day',
    aliases: ['potions classroom', 'potions dungeon'],
    description: 'Dim dungeon classroom lined with pickled jars and cauldrons.',
    blobId: 'blob_potions',
  }),
  makeBg({
    id: 'hogwarts_library',
    name: 'Hogwarts Library',
    physicalLocation: 'Library',
    category: 'Hogwarts – Common Areas',
    visualVariant: 'Day',
    aliases: ['library', 'hogwarts library'],
    description: 'Towering oak bookshelves filled with ancient tomes.',
    blobId: 'blob_lib',
  }),
];

function makeBaseTurn(overrides: Partial<StoryTurn>): StoryTurn {
  return {
    backgroundId: 'great_hall',
    locationName: 'Great Hall',
    characters: [],
    speaker: 'Draco',
    dialogue: '',
    narration: '',
    choices: [],
    ...overrides,
  };
}

let passed = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    passed += 1;
    console.log(`  PASS: ${name}`);
  } catch (err) {
    console.error(`  FAIL: ${name}`);
    throw err;
  }
}

console.log('Running Location Detection & Manual Management 10-Scenario Suite...');

// Scenario 1: Great Hall -> Great Hall Corridor (arrival established)
test('Scenario 1: Great Hall to Great Hall Corridor updates physical location on arrival', () => {
  const prevTurn = makeBaseTurn({ backgroundId: 'great_hall', locationName: 'Great Hall' });
  const incomingTurn = makeBaseTurn({
    backgroundId: 'great_hall_corridor',
    locationName: 'Great Hall Corridor',
    narration:
      'We pushed open the heavy oak doors, stepped out of the Great Hall, and entered the quiet stone Great Hall Corridor lined with suits of armor.',
    dialogue: 'Finally some peace and quiet out here.',
    sceneUpdate: {
      transition: true,
      location: 'Great Hall Corridor',
      locationId: 'great_hall_corridor',
      reason: 'physical_arrival',
    },
  });

  const result = resolveTurnSceneTransition({
    rawTurn: incomingTurn,
    previousTurn: prevTurn,
    backgrounds: REGISTERED_BACKGROUNDS,
    savedScenes: [],
    timeOfDay: 'afternoon',
  });

  assert.equal(result.didTransition, true);
  assert.equal(result.backgroundId, 'great_hall_corridor');
  assert.equal(result.locationDecision?.detectionStatus, 'transition_detected');
  assert.equal(result.locationDecision?.physicalLocationName, 'Great Hall Corridor');
});

// Scenario 2: Discussing Forbidden Forest while in Great Hall -> no update
test('Scenario 2: Discussing Forbidden Forest in dialogue does NOT change location', () => {
  const prevTurn = makeBaseTurn({ backgroundId: 'great_hall', locationName: 'Great Hall' });
  const incomingTurn = makeBaseTurn({
    backgroundId: 'forbidden_forest',
    locationName: 'Forbidden Forest',
    narration: 'Draco leaned across the Slytherin table in the Great Hall, lowering his voice.',
    dialogue:
      '"Did you hear about the Forbidden Forest? Hagrid says strange creatures were spotted near the Forbidden Forest last night."',
    sceneUpdate: {
      transition: true,
      location: 'Forbidden Forest',
      locationId: 'forbidden_forest',
      reason: 'dialogue_mention',
    },
  });

  const result = resolveTurnSceneTransition({
    rawTurn: incomingTurn,
    previousTurn: prevTurn,
    backgrounds: REGISTERED_BACKGROUNDS,
    savedScenes: [],
  });

  assert.equal(result.didTransition, false);
  assert.equal(result.backgroundId, 'great_hall');
  assert.equal(result.locationDecision?.detectionStatus, 'no_change');
});

// Scenario 3: Remembering being at Black Lake -> no update
test('Scenario 3: Remembering being at the Black Lake does NOT change location', () => {
  const prevTurn = makeBaseTurn({ backgroundId: 'great_hall', locationName: 'Great Hall' });
  const incomingTurn = makeBaseTurn({
    backgroundId: 'black_lake_day',
    locationName: 'Black Lake',
    narration:
      'Sitting quietly over breakfast, I remembered that afternoon last autumn at the Black Lake when the giant squid surfaced near the shore.',
    dialogue: '"I still remember how cold the wind was by the Black Lake."',
    sceneUpdate: {
      transition: true,
      location: 'Black Lake',
      locationId: 'black_lake_day',
      reason: 'memory_recall',
    },
  });

  const result = resolveTurnSceneTransition({
    rawTurn: incomingTurn,
    previousTurn: prevTurn,
    backgrounds: REGISTERED_BACKGROUNDS,
    savedScenes: [],
  });

  assert.equal(result.didTransition, false);
  assert.equal(result.backgroundId, 'great_hall');
  assert.equal(result.locationDecision?.detectionStatus, 'no_change');
});

// Scenario 4: Beginning travel to Hogsmeade without arriving -> holds current location as uncertain/in_transit
test('Scenario 4: Starting travel to Hogsmeade without arriving preserves current location and marks pending journey', () => {
  const prevTurn = makeBaseTurn({ backgroundId: 'great_hall', locationName: 'Great Hall' });
  const incomingTurn = makeBaseTurn({
    backgroundId: 'hogsmeade_street',
    locationName: 'Hogsmeade',
    narration:
      'We pulled on our winter cloaks and set off along the snowy path, heading toward Hogsmeade together.',
    dialogue: '"If we hurry, we can make it to Hogsmeade before the snow gets heavier."',
    sceneUpdate: {
      transition: false,
      location: 'Hogsmeade',
      locationId: 'hogsmeade_street',
      reason: 'in_transit',
    },
  });

  const result = resolveTurnSceneTransition({
    rawTurn: incomingTurn,
    previousTurn: prevTurn,
    backgrounds: REGISTERED_BACKGROUNDS,
    savedScenes: [],
  });

  assert.equal(result.didTransition, false);
  assert.equal(result.backgroundId, 'great_hall');
  assert.equal(result.locationDecision?.journeyPending, true);
  assert.equal(result.locationDecision?.detectionStatus, 'uncertain');
  assert.equal(result.locationDecision?.detectedDestinationName, 'Hogsmeade');
});

// Scenario 5: Arriving at Black Lake updates to Black Lake and picks time-of-day visual variant
test('Scenario 5: Arriving at Black Lake at night selects Black Lake – Night variant', () => {
  const prevTurn = makeBaseTurn({ backgroundId: 'great_hall', locationName: 'Great Hall' });
  const incomingTurn = makeBaseTurn({
    backgroundId: 'black_lake_day',
    locationName: 'Black Lake',
    narration:
      'Following the winding path down the castle grounds, we finally arrived at the moonlit shore of the Black Lake under the night sky.',
    dialogue: '"The water is completely still tonight."',
    sceneUpdate: {
      transition: true,
      location: 'Black Lake',
      locationId: 'black_lake',
      reason: 'physical_arrival',
    },
  });

  const result = resolveTurnSceneTransition({
    rawTurn: incomingTurn,
    previousTurn: prevTurn,
    backgrounds: REGISTERED_BACKGROUNDS,
    savedScenes: [],
    timeOfDay: 'night',
  });

  assert.equal(result.didTransition, true);
  assert.equal(result.backgroundId, 'black_lake_night');
  assert.equal(result.locationDecision?.physicalLocationName, 'Black Lake');
  assert.equal(result.locationDecision?.selectedVisualVariant, 'Night');
  assert.equal(result.locationDecision?.detectionStatus, 'transition_detected');
});

// Scenario 6: Moving within the same classroom -> no update
test('Scenario 6: Moving around inside Potions Classroom does NOT trigger location transition', () => {
  const prevTurn = makeBaseTurn({
    backgroundId: 'potions_classroom',
    locationName: 'Potions Classroom',
  });
  const incomingTurn = makeBaseTurn({
    backgroundId: 'potions_classroom',
    locationName: 'Potions Classroom',
    narration:
      'I walked across the Potions Classroom to the storage cupboard, gathered dried nettles, and returned to my cauldron at the back bench.',
    dialogue: '"Pass me the mortar, will you?"',
    sceneUpdate: {
      transition: false,
      location: 'Potions Classroom',
      locationId: 'potions_classroom',
      reason: 'within_same_location',
    },
  });

  const result = resolveTurnSceneTransition({
    rawTurn: incomingTurn,
    previousTurn: prevTurn,
    backgrounds: REGISTERED_BACKGROUNDS,
    savedScenes: [],
  });

  assert.equal(result.didTransition, false);
  assert.equal(result.backgroundId, 'potions_classroom');
  assert.equal(result.locationDecision?.detectionStatus, 'no_change');
});

// Scenario 7: Manually setting location to Library stays Library across non-transition beats until genuine physical transition
test('Scenario 7: Manual location override to Library holds across non-transition beats and yields only on genuine physical arrival', () => {
  const initialAuth = applyManualLocationCorrection({
    prevState: null,
    locationId: 'hogwarts_library',
    locationName: 'Library',
    backgrounds: REGISTERED_BACKGROUNDS,
    timestamp: now + 100,
  });

  assert.equal(initialAuth.overrideActive, true);
  assert.equal(initialAuth.physicalLocationName, 'Library');
  assert.equal(initialAuth.backgroundId, 'hogwarts_library');

  // Non-transition beat trying to drift back to Great Hall
  const driftTurn = makeBaseTurn({
    backgroundId: 'great_hall',
    locationName: 'Great Hall',
    narration: 'Hermione flipped through the thick grimoire, whispering about dinner in the Great Hall later.',
    dialogue: '"We should check one more shelf before supper."',
    sceneUpdate: {
      transition: false,
      location: 'Great Hall',
      locationId: 'great_hall',
      reason: 'scene_continuity',
    },
  });

  const held = resolveTurnSceneTransition({
    rawTurn: driftTurn,
    authoritativeLocation: initialAuth,
    manualLocationOverride: initialAuth.overrideActive,
    backgrounds: REGISTERED_BACKGROUNDS,
    savedScenes: [],
  });

  assert.equal(held.didTransition, false);
  assert.equal(held.backgroundId, 'hogwarts_library');
  assert.equal(held.manualLocationOverride, true);

  // Genuine subsequent physical transition to Great Hall
  const realMoveTurn = makeBaseTurn({
    backgroundId: 'great_hall',
    locationName: 'Great Hall',
    narration:
      'Closing our books, we left the Library, descended the stairs, and stepped into the warm, bustling Great Hall for dinner.',
    dialogue: '"Good, they haven’t cleared the tables yet."',
    sceneUpdate: {
      transition: true,
      location: 'Great Hall',
      locationId: 'great_hall',
      reason: 'physical_arrival',
    },
  });

  const moved = resolveTurnSceneTransition({
    rawTurn: realMoveTurn,
    authoritativeLocation: initialAuth,
    manualLocationOverride: initialAuth.overrideActive,
    backgrounds: REGISTERED_BACKGROUNDS,
    savedScenes: [],
  });

  assert.equal(moved.didTransition, true);
  assert.equal(moved.backgroundId, 'great_hall');
  assert.equal(moved.manualLocationOverride, false);
});

// Scenario 8: Delayed async AI response arriving AFTER manual location change MUST NOT overwrite manual selection
test('Scenario 8: Delayed async AI response arriving after manual location change preserves manual override', () => {
  const requestStartAuth = applyResolvedTurnToAuthoritativeLocation({
    prevState: null,
    turn: makeBaseTurn({ backgroundId: 'great_hall', locationName: 'Great Hall' }),
    timestamp: now,
  });

  const requestStartedAt = now + 50;

  // User manually switches location to Library while AI request is still in flight
  const manualDuringFlight = applyManualLocationCorrection({
    prevState: requestStartAuth,
    locationId: 'hogwarts_library',
    locationName: 'Library',
    backgrounds: REGISTERED_BACKGROUNDS,
    timestamp: now + 200,
  });

  // Old AI response finally resolves proposing Great Hall Corridor
  const delayedAiTurn = makeBaseTurn({
    backgroundId: 'great_hall_corridor',
    locationName: 'Great Hall Corridor',
    narration: 'We stepped out into the Great Hall Corridor.',
    sceneUpdate: {
      transition: true,
      location: 'Great Hall Corridor',
      locationId: 'great_hall_corridor',
      reason: 'physical_arrival',
    },
  });

  const reconciled = reconcileAsyncTurnWithAuthoritativeLocation({
    requestStartAuth,
    latestPersistedAuth: manualDuringFlight,
    resolvedTurn: delayedAiTurn,
    requestStartedAt,
    timestamp: now + 350,
  });

  assert.equal(reconciled.preservedManualOverride, true);
  assert.equal(reconciled.turn.backgroundId, 'hogwarts_library');
  assert.equal(reconciled.turn.locationName, 'Library');
  assert.equal(reconciled.turn.locationDecision?.blockedByManualOverride, true);
  assert.equal(reconciled.authoritativeLocation?.backgroundId, 'hogwarts_library');
});

// Scenario 9: Destination has no registered background -> NEVER silently select unrelated image; surface unmatchedDestination
test('Scenario 9: Unmatched destination preserves current background safely and surfaces unmatchedDestination metadata', () => {
  const prevTurn = makeBaseTurn({ backgroundId: 'great_hall', locationName: 'Great Hall' });
  const incomingTurn = makeBaseTurn({
    backgroundId: 'room_of_requirement',
    locationName: 'Room of Requirement',
    narration:
      'Pacing three times past the tapestry of Barnabas the Barmy, a gleaming brass door materialized and we stepped inside the Room of Requirement.',
    dialogue: '"It gave us everything we asked for."',
    sceneUpdate: {
      transition: true,
      location: 'Room of Requirement',
      locationId: 'room_of_requirement',
      sceneDescription: 'A vast hidden chamber filled with bookshelves and soft golden light.',
      reason: 'physical_arrival',
    },
  });

  const result = resolveTurnSceneTransition({
    rawTurn: incomingTurn,
    previousTurn: prevTurn,
    backgrounds: REGISTERED_BACKGROUNDS,
    savedScenes: [],
  });

  assert.equal(result.didTransition, false);
  // Current background is safely preserved (NOT replaced by an unrelated background)
  assert.equal(result.backgroundId, 'great_hall');
  assert.equal(result.locationDecision?.detectionStatus, 'unmatched_destination');
  assert.equal(result.locationDecision?.backgroundMatched, false);
  assert.equal(result.locationDecision?.unmatchedDestination, true);
  assert.equal(result.authoritativeLocation.backgroundId, 'great_hall');
  assert.equal(result.authoritativeLocation.unmatchedDestination?.locationName, 'Room of Requirement');
});

// Scenario 10: Switching books NEVER carries Book A's current location into Book B
test('Scenario 10: Strict book isolation prevents Book A location from leaking into Book B', () => {
  const bookA: BookRecord = {
    id: 'book_a',
    title: 'Year 5',
    description: 'Fifth year story',
    genre: 'Fantasy',
    universe: 'Hogwarts',
    status: 'in_progress',
    activeStoryId: 'story_a',
    backgroundIds: ['hogwarts_library'],
    characterIds: [],
    sceneIds: [],
    authoritativeLocation: applyManualLocationCorrection({
      prevState: null,
      locationId: 'hogwarts_library',
      locationName: 'Library',
      backgrounds: REGISTERED_BACKGROUNDS,
      timestamp: now + 9000,
    }),
    createdAt: now,
    updatedAt: now + 9000,
    lastPlayedAt: now + 9000,
  };

  const bookB: BookRecord = {
    id: 'book_b',
    title: 'Year 1',
    description: 'First year story',
    genre: 'Fantasy',
    universe: 'Hogwarts',
    status: 'in_progress',
    activeStoryId: 'story_b',
    backgroundIds: ['great_hall'],
    characterIds: [],
    sceneIds: [],
    authoritativeLocation: {
      locationId: 'great_hall',
      locationName: 'Great Hall',
      physicalLocationName: 'Great Hall',
      backgroundId: 'great_hall',
      source: 'initialization',
      overrideActive: false,
      version: 1,
      updatedAt: now + 100,
    },
    createdAt: now,
    updatedAt: now + 100,
    lastPlayedAt: now + 100,
  };

  // Even if stale story_a (belonging to book_a) is briefly passed during transition,
  // resolveAuthoritativeLocationForBook enforces strict bookId/activeStoryId matching!
  const staleStoryA: ImportedStoryRecord = {
    id: 'story_a',
    title: 'Year 5 Story',
    transcriptFileName: 'story_a.json',
    originalTranscriptJson: '[]',
    parsedMessages: [],
    hasStoryBible: false,
    originalStoryBibleText: '',
    editedStoryBibleText: '',
    extractedContinuityRules: [],
    extractedCharacterProfiles: [],
    detectedCharacters: [],
    potentialConflicts: [],
    editableSummary: '',
    continuationPoint: {
      backgroundId: 'hogwarts_library',
      locationName: 'Library',
      characters: [],
      authoritativeLocation: bookA.authoritativeLocation,
      lastSpeaker: 'Draco',
      lastDialogue: 'Quiet in the library.',
    },
    createdAt: now,
    updatedAt: now + 9000,
  };

  const resolvedForBookB = resolveAuthoritativeLocationForBook({
    activeBook: bookB,
    activeStory: staleStoryA,
    currentTurn: null,
    backgrounds: REGISTERED_BACKGROUNDS,
    savedScenes: [],
  });

  assert.equal(resolvedForBookB?.backgroundId, 'great_hall');
  assert.equal(resolvedForBookB?.physicalLocationName, 'Great Hall');
  assert.notEqual(resolvedForBookB?.backgroundId, 'hogwarts_library');
});

// Bonus verification: Visual variant switching changes ONLY visual appearance without changing physical location or logging fake travel
test('Bonus: Switching visual variant keeps physical location unchanged and avoids fake travel history', () => {
  const blackLakeDayAuth = applyManualLocationCorrection({
    prevState: null,
    locationId: 'black_lake_day',
    locationName: 'Black Lake',
    backgrounds: REGISTERED_BACKGROUNDS,
    timestamp: now + 100,
  });

  const switchedToNight = applyVisualVariantChange({
    prevState: blackLakeDayAuth,
    background: REGISTERED_BACKGROUNDS.find((b) => b.id === 'black_lake_night')!,
    timestamp: now + 200,
  });

  assert.equal(switchedToNight.physicalLocationName, 'Black Lake');
  assert.equal(switchedToNight.backgroundId, 'black_lake_night');
  assert.equal(switchedToNight.visualVariant, 'Night');
  assert.equal(switchedToNight.lastDecision?.didTransition, false);

  // Verify Story Memory does NOT append a fake physical travel entry for variant_change
  const baseMem = {
    ...createEmptyStoryMemoryState(now),
    currentLocation: 'Great Hall',
    currentLocationId: 'great_hall',
  };
  const firstArrival = mergeTurnMemoryUpdates({
    existingMemory: baseMem,
    messageIds: ['msg_1'],
    ctx: { characters: [] },
    turn: makeBaseTurn({
      backgroundId: 'black_lake_day',
      locationName: 'Black Lake',
      sceneUpdate: { transition: true, location: 'Black Lake', locationId: 'black_lake_day', reason: 'physical_arrival' },
      locationDecision: {
        timestamp: now + 100,
        aiProposedTransition: true,
        detectionStatus: 'transition_detected',
        acceptedLocationId: 'black_lake_day',
        acceptedLocationName: 'Black Lake',
        physicalLocationName: 'Black Lake',
        selectedBackgroundId: 'black_lake_day',
        selectedVisualVariant: 'Day',
        accepted: true,
        didTransition: true,
        journeyPending: false,
        locationSource: 'automatic_transition',
        overrideActive: false,
        decisionReason: 'Arrived at Black Lake',
      },
    }),
    turnId: 'turn_1',
    timestamp: now + 100,
  });
  const firstHistory = firstArrival.nextMemory.locationHistory || [];
  assert.equal(firstHistory.length, 1);
  assert.equal(firstHistory[0].source, 'automatic');
  assert.equal(firstHistory[0].visualVariant, 'Day');

  const variantOnlyTurn = mergeTurnMemoryUpdates({
    existingMemory: firstArrival.nextMemory,
    messageIds: ['msg_2'],
    ctx: { characters: [] },
    turn: makeBaseTurn({
      backgroundId: 'black_lake_night',
      locationName: 'Black Lake',
      sceneUpdate: { transition: false, location: 'Black Lake', locationId: 'black_lake_night', reason: 'variant_change' },
      locationDecision: switchedToNight.lastDecision,
    }),
    turnId: 'turn_2',
    timestamp: now + 200,
  });
  // Still 1 entry — earlier entry is intact and NO fake travel was logged!
  const secondHistory = variantOnlyTurn.nextMemory.locationHistory || [];
  assert.equal(secondHistory.length, 1);
  assert.equal(secondHistory[0].location, 'Black Lake');
});

// Bonus verification: Prompt formatting groups registered locations by category -> physical location -> variants
test('Bonus: Prompt formatter groups registered physical locations and variants clearly', () => {
  const formatted = formatRegisteredLocationsForPrompt(REGISTERED_BACKGROUNDS);
  assert.ok(formatted.includes('[Hogwarts – Grounds]'));
  assert.ok(formatted.includes('Black Lake'));
  assert.ok(formatted.includes('Day (id: black_lake_day)'));
  assert.ok(formatted.includes('Night (id: black_lake_night)'));
});

console.log(`\nAll ${passed} Location Detection & Management tests PASSED.`);
