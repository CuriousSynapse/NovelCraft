import {
  BackgroundAsset,
  BookAuthoritativeLocationState,
  BookRecord,
  CharacterAsset,
  MapLocationRecord,
  SceneConfig,
} from '../src/types/vn';
import {
  dismissPendingLocationConfirmation,
  resolveTurnSceneTransition,
} from '../src/services/sceneTransitionService';
import { DeepSeekParser } from '../src/services/deepseekParser';
import { AiOrchestrator } from '../src/services/aiOrchestrator';

function assert(condition: unknown, message: string): void {
  if (!condition) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
  console.log(`  ✓ ${message}`);
}

const makeBg = (
  id: string,
  name: string,
  opts: { aliases?: string[]; bookId?: string; description?: string } = {}
): BackgroundAsset => ({
  id,
  name,
  aliases: opts.aliases || [],
  ...(opts.bookId ? { bookId: opts.bookId } : {}),
  blobId: `blob_${id}`,
  description: opts.description || `Description of ${name}`,
  tags: ['location'],
  scaleMode: 'cover',
  focalPoint: { x: 50, y: 50 },
  zoom: 1,
  mimeType: 'image/png',
  fileSize: 1024,
  updatedAt: 1000,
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
      updatedAt: 1000,
    },
  },
  defaultExpression: 'neutral',
  defaultScale: 1,
  defaultPosition: 'right',
  updatedAt: 1000,
});

const ACTIVE_BOOK: BookRecord = {
  id: 'book_school',
  title: 'The Castle Chronicles',
  description: 'Interactive novel',
  genre: 'fantasy',
  universe: 'Castle',
  status: 'in_progress',
  activeStoryId: 'story_school_1',
  characterIds: ['protagonist', 'companion', 'healer'],
  backgroundIds: [
    'common_room',
    'hogwarts_hospital_wing',
    'great_hall',
    'hogwarts_library',
    'castle_corridor',
  ],
  createdAt: 1000,
  updatedAt: 1000,
  lastPlayedAt: 1000,
};

const BACKGROUNDS: BackgroundAsset[] = [
  makeBg('common_room', 'Common Room', {
    bookId: 'book_school',
    aliases: ['Slytherin Common Room', 'the common room'],
  }),
  makeBg('hogwarts_hospital_wing', 'Hogwarts Hospital Wing', {
    bookId: 'book_school',
    aliases: ['Hospital Wing', 'Infirmary'],
  }),
  makeBg('great_hall', 'Great Hall', {
    bookId: 'book_school',
    aliases: ['The Great Hall'],
  }),
  makeBg('hogwarts_library', 'Hogwarts Library', {
    bookId: 'book_school',
    aliases: ['Library'],
  }),
  makeBg('castle_corridor', 'Castle Corridor', {
    bookId: 'book_school',
    aliases: ['Corridor'],
  }),
  // Foreign book background to verify strict book-scoped existence validation
  makeBg('starship_bridge', 'Starship Bridge', {
    bookId: 'book_other_scifi',
    aliases: ['Bridge'],
  }),
];

const CHARACTERS: CharacterAsset[] = [
  makeChar('protagonist', 'Alex Rowan'),
  makeChar('companion', 'Draco Malfoy'),
  makeChar('healer', 'Madam Pomfrey'),
];

const SAVED_SCENES: SceneConfig[] = [
  {
    id: 'scene_common_room',
    bookId: 'book_school',
    name: 'Common Room',
    backgroundId: 'common_room',
    characters: [],
    createdAt: 1000,
    updatedAt: 1000,
  },
  {
    id: 'scene_hospital_wing',
    bookId: 'book_school',
    name: 'Hogwarts Hospital Wing',
    backgroundId: 'hogwarts_hospital_wing',
    characters: [],
    createdAt: 1000,
    updatedAt: 1000,
  },
];

const MAP_LOCATIONS: MapLocationRecord[] = [
  {
    id: 'loc_castle',
    bookId: 'book_school',
    name: 'Castle Grounds',
    description: 'Main castle estate',
    locationType: 'region',
    visibility: 'always_visible',
    associatedSceneIds: [],
    parentLocationId: null,
    createdAt: 1000,
    updatedAt: 1000,
  },
  {
    id: 'loc_common_room',
    bookId: 'book_school',
    name: 'Common Room',
    description: 'Student common room',
    locationType: 'room',
    visibility: 'always_visible',
    associatedSceneIds: ['scene_common_room'],
    parentLocationId: 'loc_castle',
    visualAssetId: 'common_room',
    createdAt: 1000,
    updatedAt: 1000,
  },
  {
    id: 'loc_hospital_wing',
    bookId: 'book_school',
    name: 'Hogwarts Hospital Wing',
    description: 'Castle infirmary ward',
    locationType: 'room',
    visibility: 'always_visible',
    associatedSceneIds: ['scene_hospital_wing'],
    parentLocationId: 'loc_castle',
    visualAssetId: 'hogwarts_hospital_wing',
    createdAt: 1000,
    updatedAt: 1000,
  },
];

function makeInitialAuth(
  locationId = 'common_room',
  locationName = 'Common Room',
  pendingJourney: BookAuthoritativeLocationState['pendingJourney'] = null
): BookAuthoritativeLocationState {
  return {
    locationId,
    locationName,
    physicalLocationName: locationName,
    backgroundId: locationId,
    source: 'initialization',
    overrideActive: false,
    version: 1,
    updatedAt: 1000,
    lastConfirmedTransition: {
      toLocationId: locationId,
      toLocationName: locationName,
      source: 'initialization',
      reason: 'Initial location',
      timestamp: 1000,
    },
    pendingJourney,
  };
}

async function runTests() {
  console.log('\n=== Location Proposal Evaluation & Contextual Dialogue Validation Tests ===\n');

  // ---------------------------------------------------------------------------
  // 1. Destination mentioned only in dialogue without travel -> NO change
  // ---------------------------------------------------------------------------
  console.log('1. Destination mentioned only in dialogue without travel');
  const mentionRes = resolveTurnSceneTransition({
    rawTurn: {
      backgroundId: 'hogwarts_hospital_wing',
      sceneUpdate: {
        transition: true,
        location: 'Hogwarts Hospital Wing',
        locationId: 'hogwarts_hospital_wing',
        reason: 'physical_arrival',
      },
      narrative: 'Draco leans against the stone fireplace and checks his watch.',
      dialogue: [
        { speaker: 'Draco Malfoy', text: '"We should visit the Hospital Wing sometime."' },
      ],
    },
    authoritativeLocation: makeInitialAuth(),
    backgrounds: BACKGROUNDS,
    savedScenes: SAVED_SCENES,
    mapLocations: MAP_LOCATIONS,
    activeBook: ACTIVE_BOOK,
    protagonistName: 'Alex Rowan',
  });
  assert(!mentionRes.didTransition, 'Casual mention does NOT trigger location change');
  assert(mentionRes.backgroundId === 'common_room', 'Remains in Common Room');
  assert(
    mentionRes.locationDecision.rejectionCategory === 'semantic_non_transition',
    'Classified as semantic_non_transition'
  );
  assert(
    !mentionRes.locationDecision.decisionReason.includes('only mentioned in dialogue'),
    'Does NOT emit overly simplistic "only mentioned in dialogue" rejection rule'
  );
  assert(
    Boolean(
      mentionRes.locationDecision.aiProposedLocationName &&
        mentionRes.locationDecision.aiInterpretation &&
        mentionRes.locationDecision.validationRule &&
        mentionRes.locationDecision.evidenceSource
    ),
    'Rejection diagnostics include proposed destination, interpretation, evidence source, and validation rule'
  );

  // ---------------------------------------------------------------------------
  // 2. Travel intention expressed only in dialogue -> Hold + record pendingJourney
  // ---------------------------------------------------------------------------
  console.log('\n2. Travel intention expressed only in dialogue');
  const intentRes = resolveTurnSceneTransition({
    rawTurn: {
      backgroundId: 'hogwarts_hospital_wing',
      sceneUpdate: {
        transition: true,
        location: 'Hogwarts Hospital Wing',
        locationId: 'hogwarts_hospital_wing',
        reason: 'physical_arrival',
      },
      narrative: 'Draco stands up and picks up his satchel.',
      dialogue: [
        { speaker: 'Draco Malfoy', text: '"Come on, let\'s go to the Hospital Wing."' },
      ],
    },
    authoritativeLocation: makeInitialAuth(),
    backgrounds: BACKGROUNDS,
    savedScenes: SAVED_SCENES,
    mapLocations: MAP_LOCATIONS,
    activeBook: ACTIVE_BOOK,
    protagonistName: 'Alex Rowan',
  });
  assert(!intentRes.didTransition, 'Travel intention does NOT immediately teleport location');
  assert(intentRes.backgroundId === 'common_room', 'Holds current location (Common Room)');
  assert(
    intentRes.authoritativeLocation.pendingJourney?.destinationName === 'Hogwarts Hospital Wing',
    'Records pendingJourney toward Hogwarts Hospital Wing'
  );
  assert(
    intentRes.locationDecision.transitionStage === 'travel_intention',
    'Transition stage classified as travel_intention'
  );
  assert(
    intentRes.locationDecision.evidenceSource === 'dialogue',
    'Evidence source accurately recorded as dialogue'
  );

  // ---------------------------------------------------------------------------
  // 3. Departure established through dialogue and narration -> Hold + pendingJourney
  // ---------------------------------------------------------------------------
  console.log('\n3. Departure established through dialogue and narration');
  const departureRes = resolveTurnSceneTransition({
    rawTurn: {
      backgroundId: 'hogwarts_hospital_wing',
      sceneUpdate: {
        transition: true,
        location: 'Hogwarts Hospital Wing',
        locationId: 'hogwarts_hospital_wing',
        reason: 'physical_arrival',
      },
      narrative: 'They leave the common room and head towards the Hospital Wing at a brisk pace.',
      dialogue: [
        { speaker: 'Draco Malfoy', text: '"Keep up, we\'re heading to the Hospital Wing before curfew."' },
      ],
    },
    authoritativeLocation: makeInitialAuth(),
    backgrounds: BACKGROUNDS,
    savedScenes: SAVED_SCENES,
    mapLocations: MAP_LOCATIONS,
    activeBook: ACTIVE_BOOK,
    protagonistName: 'Alex Rowan',
  });
  assert(!departureRes.didTransition, 'Departure/movement does NOT prematurely jump to destination');
  assert(departureRes.backgroundId === 'common_room', 'Holds Common Room until arrival');
  assert(
    departureRes.authoritativeLocation.pendingJourney?.destinationId === 'hogwarts_hospital_wing',
    'Tracks pendingJourney toward hogwarts_hospital_wing'
  );
  assert(
    departureRes.locationDecision.transitionStage === 'departure_or_movement',
    'Transition stage classified as departure_or_movement'
  );
  assert(
    departureRes.locationDecision.evidenceSource === 'both',
    'Combined narration + dialogue evidence source recorded as both'
  );

  // ---------------------------------------------------------------------------
  // 4. Arrival & established presence established through dialogue -> ACCEPTED!
  // ---------------------------------------------------------------------------
  console.log('\n4. Arrival & established presence established through dialogue');
  const dialoguePresenceRes = resolveTurnSceneTransition({
    rawTurn: {
      backgroundId: 'hogwarts_hospital_wing',
      sceneUpdate: {
        transition: true,
        location: 'Hogwarts Hospital Wing',
        locationId: 'hogwarts_hospital_wing',
        reason: 'physical_arrival',
        transitionStage: 'established_presence',
        evidenceSource: 'dialogue',
        supportingEvidence: "We're finally here. Madam Pomfrey is waiting.",
        interpretation: 'Dialogue confirms arrival and established presence inside the Hospital Wing.',
        confidence: 'high',
      },
      narrative: 'Draco lets out a breath and gestures ahead.',
      dialogue: [
        { speaker: 'Draco Malfoy', text: '"We\'re finally here. Madam Pomfrey is waiting."' },
      ],
    },
    authoritativeLocation: makeInitialAuth(),
    backgrounds: BACKGROUNDS,
    savedScenes: SAVED_SCENES,
    mapLocations: MAP_LOCATIONS,
    activeBook: ACTIVE_BOOK,
    protagonistName: 'Alex Rowan',
  });
  assert(dialoguePresenceRes.didTransition, 'Dialogue-supported established presence IS ACCEPTED');
  assert(
    dialoguePresenceRes.backgroundId === 'hogwarts_hospital_wing',
    'Transitioned cleanly to hogwarts_hospital_wing'
  );
  assert(
    dialoguePresenceRes.locationDecision.accepted === true &&
      dialoguePresenceRes.locationDecision.transitionStage === 'established_presence' &&
      dialoguePresenceRes.locationDecision.evidenceSource === 'dialogue',
    'Decision records accepted=true, stage=established_presence, evidenceSource=dialogue'
  );

  const dialogueExplicitArrivalRes = resolveTurnSceneTransition({
    rawTurn: {
      backgroundId: 'hogwarts_hospital_wing',
      sceneUpdate: {
        transition: true,
        location: 'Hogwarts Hospital Wing',
        locationId: 'hogwarts_hospital_wing',
        reason: 'physical_arrival',
      },
      narrative: '',
      dialogue: [
        { speaker: 'Draco Malfoy', text: '"We made it to the Hospital Wing — sit down before you collapse."' },
      ],
    },
    authoritativeLocation: makeInitialAuth(),
    backgrounds: BACKGROUNDS,
    savedScenes: SAVED_SCENES,
    mapLocations: MAP_LOCATIONS,
    activeBook: ACTIVE_BOOK,
    protagonistName: 'Alex Rowan',
  });
  assert(
    dialogueExplicitArrivalRes.didTransition &&
      dialogueExplicitArrivalRes.backgroundId === 'hogwarts_hospital_wing',
    'Explicit arrival solely in dialogue (even with empty narration) IS ACCEPTED'
  );
  assert(
    dialogueExplicitArrivalRes.locationDecision.evidenceSource === 'dialogue',
    'Evidence source is dialogue'
  );

  // ---------------------------------------------------------------------------
  // 5. Arrival established through narration -> ACCEPTED!
  // ---------------------------------------------------------------------------
  console.log('\n5. Arrival established through narration');
  const narrationArrivalRes = resolveTurnSceneTransition({
    rawTurn: {
      backgroundId: 'hogwarts_hospital_wing',
      sceneUpdate: {
        transition: true,
        location: 'Hogwarts Hospital Wing',
        locationId: 'hogwarts_hospital_wing',
        reason: 'physical_arrival',
      },
      narrative: 'They enter the Hospital Wing, where rows of neat beds line the sunlit ward.',
      dialogue: [],
    },
    authoritativeLocation: makeInitialAuth(),
    backgrounds: BACKGROUNDS,
    savedScenes: SAVED_SCENES,
    mapLocations: MAP_LOCATIONS,
    activeBook: ACTIVE_BOOK,
    protagonistName: 'Alex Rowan',
  });
  assert(
    narrationArrivalRes.didTransition &&
      narrationArrivalRes.backgroundId === 'hogwarts_hospital_wing',
    'Narration arrival ("They enter the Hospital Wing.") IS ACCEPTED'
  );
  assert(
    narrationArrivalRes.locationDecision.evidenceSource === 'narration',
    'Evidence source is narration'
  );

  // ---------------------------------------------------------------------------
  // 6. Location mentioned as a memory -> NO change (and unrelated memory doesn't poison arrival)
  // ---------------------------------------------------------------------------
  console.log('\n6. Location mentioned as a memory');
  const memoryRes = resolveTurnSceneTransition({
    rawTurn: {
      backgroundId: 'hogwarts_hospital_wing',
      sceneUpdate: {
        transition: true,
        location: 'Hogwarts Hospital Wing',
        locationId: 'hogwarts_hospital_wing',
        reason: 'physical_arrival',
      },
      narrative: 'You remember waking up in the Hospital Wing last winter after the match.',
      dialogue: [{ speaker: 'Draco Malfoy', text: '"Remember when you broke your arm in the Hospital Wing?"' }],
    },
    authoritativeLocation: makeInitialAuth(),
    backgrounds: BACKGROUNDS,
    savedScenes: SAVED_SCENES,
    mapLocations: MAP_LOCATIONS,
    activeBook: ACTIVE_BOOK,
    protagonistName: 'Alex Rowan',
  });
  assert(!memoryRes.didTransition, 'Memory recall does NOT trigger location change');
  assert(memoryRes.backgroundId === 'common_room', 'Maintains Common Room');
  assert(
    memoryRes.locationDecision.validationRule === 'semantic_memory_or_recall_only',
    'Exact rejection rule is semantic_memory_or_recall_only'
  );

  const unrelatedMemoryWithRealArrival = resolveTurnSceneTransition({
    rawTurn: {
      backgroundId: 'hogwarts_hospital_wing',
      sceneUpdate: {
        transition: true,
        location: 'Hogwarts Hospital Wing',
        locationId: 'hogwarts_hospital_wing',
        reason: 'physical_arrival',
      },
      narrative: 'Still remembering yesterday\'s argument in the Great Hall, Draco exhales.',
      dialogue: [
        { speaker: 'Draco Malfoy', text: '"We\'re finally here. Madam Pomfrey is waiting."' },
      ],
    },
    authoritativeLocation: makeInitialAuth(),
    backgrounds: BACKGROUNDS,
    savedScenes: SAVED_SCENES,
    mapLocations: MAP_LOCATIONS,
    activeBook: ACTIVE_BOOK,
    protagonistName: 'Alex Rowan',
  });
  assert(
    unrelatedMemoryWithRealArrival.didTransition &&
      unrelatedMemoryWithRealArrival.backgroundId === 'hogwarts_hospital_wing',
    'Unrelated memory clause about another room does NOT poison a valid Hospital Wing arrival'
  );

  // ---------------------------------------------------------------------------
  // 7. Hypothetical destination -> NO change
  // ---------------------------------------------------------------------------
  console.log('\n7. Hypothetical destination');
  const hypotheticalRes = resolveTurnSceneTransition({
    rawTurn: {
      backgroundId: 'hogwarts_hospital_wing',
      sceneUpdate: {
        transition: true,
        location: 'Hogwarts Hospital Wing',
        locationId: 'hogwarts_hospital_wing',
        reason: 'physical_arrival',
      },
      narrative: 'You imagine what would happen if they had to drag you to the Hospital Wing tomorrow.',
      dialogue: [{ speaker: 'Draco Malfoy', text: '"If that potion explodes, we will end up in the Hospital Wing later."' }],
    },
    authoritativeLocation: makeInitialAuth(),
    backgrounds: BACKGROUNDS,
    savedScenes: SAVED_SCENES,
    mapLocations: MAP_LOCATIONS,
    activeBook: ACTIVE_BOOK,
    protagonistName: 'Alex Rowan',
  });
  assert(!hypotheticalRes.didTransition, 'Hypothetical destination does NOT change location');
  assert(hypotheticalRes.backgroundId === 'common_room', 'Maintains Common Room');
  assert(
    hypotheticalRes.locationDecision.rejectionCategory === 'semantic_non_transition',
    'Classified as semantic_non_transition'
  );

  // ---------------------------------------------------------------------------
  // 8. Valid transition involving multiple story beats (Beat 1 intent -> Beat 2 depart -> Beat 3 dialogue presence)
  // ---------------------------------------------------------------------------
  console.log('\n8. Valid transition involving multiple story beats');
  const beat1 = intentRes.authoritativeLocation;
  const beat2 = resolveTurnSceneTransition({
    rawTurn: {
      backgroundId: 'common_room',
      sceneUpdate: {
        transition: false,
        location: 'Hogwarts Hospital Wing',
        locationId: 'hogwarts_hospital_wing',
        reason: 'in_transit',
        transitionStage: 'departure_or_movement',
      },
      narrative: 'They leave the common room and head towards the Hospital Wing along the upper landing.',
      dialogue: [{ speaker: 'Draco Malfoy', text: '"Almost at the stairs now."' }],
    },
    authoritativeLocation: beat1,
    backgrounds: BACKGROUNDS,
    savedScenes: SAVED_SCENES,
    mapLocations: MAP_LOCATIONS,
    activeBook: ACTIVE_BOOK,
    protagonistName: 'Alex Rowan',
  });
  assert(
    !beat2.didTransition &&
      beat2.authoritativeLocation.pendingJourney?.destinationId === 'hogwarts_hospital_wing',
    'Beat 2 holds origin while maintaining pendingJourney'
  );

  const beat3 = resolveTurnSceneTransition({
    rawTurn: {
      backgroundId: 'hogwarts_hospital_wing',
      sceneUpdate: {
        transition: true,
        location: 'Hogwarts Hospital Wing',
        locationId: 'hogwarts_hospital_wing',
        reason: 'physical_arrival',
        transitionStage: 'established_presence',
      },
      segments: [
        {
          id: 'seg_0',
          speaker: 'Narrator',
          narration: 'Draco nudges the tall double doors open with his shoulder.',
          text: '',
        },
        {
          id: 'seg_1',
          speaker: 'Draco Malfoy',
          narration: '',
          text: '"We\'re finally here. Madam Pomfrey is waiting."',
        },
      ],
    },
    authoritativeLocation: beat2.authoritativeLocation,
    backgrounds: BACKGROUNDS,
    savedScenes: SAVED_SCENES,
    mapLocations: MAP_LOCATIONS,
    activeBook: ACTIVE_BOOK,
    protagonistName: 'Alex Rowan',
  });
  assert(
    beat3.didTransition && beat3.backgroundId === 'hogwarts_hospital_wing',
    'Beat 3 completes multi-beat journey and transitions to Hogwarts Hospital Wing'
  );
  assert(
    beat3.authoritativeLocation.pendingJourney === null,
    'Clears pendingJourney upon arrival'
  );
  assert(
    beat3.segments?.[1]?.backgroundId === 'hogwarts_hospital_wing',
    'Multi-segment response applies Hospital Wing cleanly on the arrival segment'
  );

  // ---------------------------------------------------------------------------
  // 9. Proposal where destination does NOT exist in the current book (missing, foreign book, or broken hierarchy)
  // ---------------------------------------------------------------------------
  console.log('\n9. Proposal where destination does not exist in the current book');
  const missingDestRes = resolveTurnSceneTransition({
    rawTurn: {
      backgroundId: 'astronomy_observatory_secret',
      sceneUpdate: {
        transition: true,
        location: 'Secret Observatory',
        locationId: 'astronomy_observatory_secret',
        reason: 'physical_arrival',
      },
      narrative: 'They enter the Secret Observatory.',
      dialogue: [{ speaker: 'Draco Malfoy', text: '"We\'re finally here."' }],
    },
    authoritativeLocation: makeInitialAuth(),
    backgrounds: BACKGROUNDS,
    savedScenes: SAVED_SCENES,
    mapLocations: MAP_LOCATIONS,
    activeBook: ACTIVE_BOOK,
    protagonistName: 'Alex Rowan',
  });
  assert(!missingDestRes.didTransition, 'Missing destination in active book is rejected');
  assert(missingDestRes.backgroundId === 'common_room', 'Current scene preserved safely');
  assert(
    missingDestRes.locationDecision.rejectionCategory === 'objective_structural_error' &&
      missingDestRes.locationDecision.destinationExistsInBook === false &&
      missingDestRes.locationDecision.validationRule === 'objective_destination_not_in_book',
    'Reports objective_structural_error with destinationExistsInBook=false'
  );

  const foreignBookRes = resolveTurnSceneTransition({
    rawTurn: {
      backgroundId: 'starship_bridge',
      sceneUpdate: {
        transition: true,
        location: 'Starship Bridge',
        locationId: 'starship_bridge',
        reason: 'physical_arrival',
      },
      narrative: 'They step onto the Starship Bridge.',
      dialogue: [{ speaker: 'Draco Malfoy', text: '"We\'re finally here."' }],
    },
    authoritativeLocation: makeInitialAuth(),
    backgrounds: BACKGROUNDS,
    savedScenes: SAVED_SCENES,
    mapLocations: MAP_LOCATIONS,
    activeBook: ACTIVE_BOOK,
    protagonistName: 'Alex Rowan',
  });
  assert(!foreignBookRes.didTransition, 'Foreign-book destination is rejected');
  assert(
    foreignBookRes.locationDecision.rejectionCategory === 'objective_structural_error' &&
      foreignBookRes.locationDecision.destinationExistsInBook === false,
    'Foreign-book destination flagged as objective_structural_error'
  );

  const brokenHierarchyMaps: MapLocationRecord[] = [
    ...MAP_LOCATIONS.filter((l) => l.id !== 'loc_hospital_wing'),
    {
      id: 'loc_hospital_wing',
      bookId: 'book_school',
      name: 'Hogwarts Hospital Wing',
      description: 'Castle infirmary ward',
      locationType: 'room',
      visibility: 'always_visible',
      associatedSceneIds: ['scene_hospital_wing'],
      parentLocationId: 'nonexistent_parent_from_other_world',
      visualAssetId: 'hogwarts_hospital_wing',
      createdAt: 1000,
      updatedAt: 1000,
    },
  ];
  const brokenHierarchyRes = resolveTurnSceneTransition({
    rawTurn: {
      backgroundId: 'hogwarts_hospital_wing',
      sceneUpdate: {
        transition: true,
        location: 'Hogwarts Hospital Wing',
        locationId: 'hogwarts_hospital_wing',
        reason: 'physical_arrival',
      },
      narrative: 'They enter the Hospital Wing.',
      dialogue: [],
    },
    authoritativeLocation: makeInitialAuth(),
    backgrounds: BACKGROUNDS,
    savedScenes: SAVED_SCENES,
    mapLocations: brokenHierarchyMaps,
    activeBook: ACTIVE_BOOK,
    protagonistName: 'Alex Rowan',
  });
  assert(!brokenHierarchyRes.didTransition, 'Broken location hierarchy is rejected objectively');
  assert(
    brokenHierarchyRes.locationDecision.rejectionCategory === 'objective_structural_error' &&
      brokenHierarchyRes.locationDecision.hierarchyConsistent === false &&
      brokenHierarchyRes.locationDecision.validationRule === 'objective_hierarchy_inconsistent',
    'Reports objective_hierarchy_inconsistent'
  );

  // ---------------------------------------------------------------------------
  // 10. Genuinely uncertain valid proposal -> Requests user confirmation (and can be dismissed)
  // ---------------------------------------------------------------------------
  console.log('\n10. Genuinely uncertain valid AI proposal requests user confirmation');
  const uncertainRes = resolveTurnSceneTransition({
    rawTurn: {
      backgroundId: 'hogwarts_hospital_wing',
      sceneUpdate: {
        transition: true,
        location: 'Hogwarts Hospital Wing',
        locationId: 'hogwarts_hospital_wing',
        reason: 'physical_arrival',
        transitionStage: 'uncertain',
        evidenceSource: 'dialogue',
        supportingEvidence: 'Madam Pomfrey might already be expecting us down the hall.',
        interpretation: 'Dialogue suggests proximity to the Hospital Wing, but arrival is ambiguous.',
        confidence: 'low',
      },
      narrative: 'The corridor ahead smells faintly of antiseptic.',
      dialogue: [
        { speaker: 'Draco Malfoy', text: '"Madam Pomfrey might already be expecting us down the hall."' },
      ],
    },
    authoritativeLocation: makeInitialAuth(),
    backgrounds: BACKGROUNDS,
    savedScenes: SAVED_SCENES,
    mapLocations: MAP_LOCATIONS,
    activeBook: ACTIVE_BOOK,
    protagonistName: 'Alex Rowan',
  });
  assert(!uncertainRes.didTransition, 'Uncertain proposal holds current location until confirmed');
  assert(
    uncertainRes.locationDecision.requiresUserConfirmation === true &&
      uncertainRes.locationDecision.rejectionCategory === 'uncertainty_requires_confirmation' &&
      uncertainRes.authoritativeLocation.pendingConfirmation?.locationId === 'hogwarts_hospital_wing',
    'Populates pendingConfirmation and uncertainty_requires_confirmation diagnostics'
  );

  const dismissedAuth = dismissPendingLocationConfirmation(uncertainRes.authoritativeLocation, 2000);
  assert(
    dismissedAuth?.pendingConfirmation === null && dismissedAuth?.locationId === 'common_room',
    'dismissPendingLocationConfirmation clears pendingConfirmation and preserves current location'
  );

  // ---------------------------------------------------------------------------
  // 11. Gemini & DeepSeek parity (both preserve semantic fields and accept dialogue arrival)
  // ---------------------------------------------------------------------------
  console.log('\n11. Gemini & DeepSeek parity');
  const deepSeekRawJson = JSON.stringify({
    backgroundId: 'hogwarts_hospital_wing',
    locationName: 'Hogwarts Hospital Wing',
    sceneUpdate: {
      transition: true,
      location: 'Hogwarts Hospital Wing',
      locationId: 'hogwarts_hospital_wing',
      reason: 'physical_arrival',
      transitionStage: 'established_presence',
      evidenceSource: 'dialogue',
      supportingEvidence: "We're finally here. Madam Pomfrey is waiting.",
      interpretation: 'Dialogue establishes arrival inside the Hospital Wing.',
      confidence: 'high',
    },
    characters: [
      {
        characterId: 'companion',
        characterName: 'Draco Malfoy',
        emotion: 'relieved',
        expression: 'neutral',
        position: 'right',
        isSpeaking: true,
      },
    ],
    narrative: 'Draco lets the ward door swing gently closed.',
    dialogue: [
      {
        speaker: 'Draco Malfoy',
        text: '"We\'re finally here. Madam Pomfrey is waiting."',
        emotion: 'relieved',
        expression: 'neutral',
      },
    ],
  });

  const parsedDeepSeek = DeepSeekParser.sanitizeLiveResponse(
    { choices: [{ message: { content: deepSeekRawJson } }] },
    CHARACTERS,
    'Alex Rowan'
  );
  assert(
    parsedDeepSeek.sceneUpdate?.transitionStage === 'established_presence' &&
      parsedDeepSeek.sceneUpdate?.evidenceSource === 'dialogue' &&
      parsedDeepSeek.sceneUpdate?.confidence === 'high',
    'DeepSeekParser.sanitizeLiveResponse preserves semantic sceneUpdate fields'
  );

  const deepSeekTurn = AiOrchestrator.resolveAndSanitizeTurn(
    parsedDeepSeek,
    BACKGROUNDS,
    CHARACTERS,
    SAVED_SCENES[0],
    { name: 'Alex Rowan' },
    ACTIVE_BOOK,
    {
      savedScenes: SAVED_SCENES,
      mapLocations: MAP_LOCATIONS,
      authoritativeLocation: makeInitialAuth(),
    }
  );
  assert(
    deepSeekTurn.backgroundId === 'hogwarts_hospital_wing' &&
      deepSeekTurn.locationDecision?.didTransition === true &&
      deepSeekTurn.locationDecision?.accepted === true,
    'DeepSeek path accepts dialogue-supported arrival through AiOrchestrator'
  );

  const geminiTurn = AiOrchestrator.resolveAndSanitizeTurn(
    JSON.parse(deepSeekRawJson),
    BACKGROUNDS,
    CHARACTERS,
    SAVED_SCENES[0],
    { name: 'Alex Rowan' },
    ACTIVE_BOOK,
    {
      savedScenes: SAVED_SCENES,
      mapLocations: MAP_LOCATIONS,
      authoritativeLocation: makeInitialAuth(),
    }
  );
  assert(
    geminiTurn.backgroundId === 'hogwarts_hospital_wing' &&
      geminiTurn.locationDecision?.didTransition === true &&
      geminiTurn.locationDecision?.accepted === true,
    'Gemini path accepts identical dialogue-supported arrival through AiOrchestrator'
  );

  console.log('\n✅ ALL LOCATION PROPOSAL EVALUATION REGRESSION TESTS PASSED!\n');
}

runTests().catch((err) => {
  console.error('\n❌ TEST FAILED:', err);
  process.exit(1);
});
