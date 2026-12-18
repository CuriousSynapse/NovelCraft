import assert from 'node:assert/strict';
import {
  BackgroundAsset,
  BookAuthoritativeLocationState,
  BookRecord,
  CharacterAsset,
  MapLocationRecord,
  SceneConfig,
} from '../src/types/vn';
import {
  analyzeNarrativeMovementInProse,
  classifyClauseTemporality,
  resolveTurnSceneTransition,
} from '../src/services/sceneTransitionService';
import { AiOrchestrator } from '../src/services/aiOrchestrator';
import { DeepSeekParser } from '../src/services/deepseekParser';

const BOOK_ID = 'book_hogwarts_temporal_test';

const makeBg = (
  id: string,
  name: string,
  opts: { aliases?: string[]; description?: string } = {}
): BackgroundAsset => ({
  id,
  name,
  aliases: opts.aliases || [],
  bookId: BOOK_ID,
  blobId: `blob_${id}`,
  description: opts.description || `Scene of ${name}`,
  tags: ['location'],
  scaleMode: 'cover',
  focalPoint: { x: 50, y: 50 },
  zoom: 1,
  mimeType: 'image/png',
  fileSize: 1024,
  updatedAt: 1000,
});

const makeChar = (id: string, name: string, aliases?: string[]): CharacterAsset => ({
  id,
  name,
  aliases: aliases || [name.split(' ')[0]],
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

const BACKGROUNDS: BackgroundAsset[] = [
  makeBg('great_hall', 'The Great Hall', {
    aliases: ['Great Hall', 'the Great Hall'],
    description: 'Long house tables beneath an enchanted starry ceiling.',
  }),
  makeBg('slytherin_common_room', 'Slytherin Common Room', {
    aliases: ['the Slytherin Common Room', 'the dungeons common room'],
    description: 'Low stone room beneath the lake lit by green lamps and a dark hearth.',
  }),
  makeBg('hogwarts_library', 'Hogwarts Library', {
    aliases: ['Library', 'the library'],
    description: 'Quiet library with tall wooden bookshelves and a window table.',
  }),
  makeBg('black_lake_shore', 'The Black Lake Shore', {
    aliases: ['Black Lake Shore', 'Lake Shore', 'the lake shore'],
    description: 'Cold grey shingle beside the dark waters of the Black Lake.',
  }),
  makeBg('hogwarts_corridor', 'Hogwarts Corridor', {
    aliases: ['Corridor', 'the corridor', 'corridors'],
    description: 'Torchlit stone castle corridor.',
  }),
];

const SAVED_SCENES: SceneConfig[] = [
  {
    id: 'scene_great_hall',
    bookId: BOOK_ID,
    name: 'The Great Hall',
    backgroundId: 'great_hall',
    characters: [],
    createdAt: 1000,
    updatedAt: 1000,
  },
  {
    id: 'scene_slytherin_common_room',
    bookId: BOOK_ID,
    name: 'Slytherin Common Room',
    backgroundId: 'slytherin_common_room',
    characters: [],
    createdAt: 1000,
    updatedAt: 1000,
  },
  {
    id: 'scene_library',
    bookId: BOOK_ID,
    name: 'Hogwarts Library',
    backgroundId: 'hogwarts_library',
    characters: [],
    createdAt: 1000,
    updatedAt: 1000,
  },
  {
    id: 'scene_black_lake_shore',
    bookId: BOOK_ID,
    name: 'The Black Lake Shore',
    backgroundId: 'black_lake_shore',
    characters: [],
    createdAt: 1000,
    updatedAt: 1000,
  },
];

const MAP_LOCATIONS: MapLocationRecord[] = [
  {
    id: 'loc_hogwarts',
    bookId: BOOK_ID,
    name: 'Hogwarts Castle',
    description: 'Castle and surrounding grounds.',
    locationType: 'region',
    visibility: 'always_visible',
    associatedSceneIds: [],
    parentLocationId: null,
    createdAt: 1000,
    updatedAt: 1000,
  },
  {
    id: 'loc_great_hall',
    bookId: BOOK_ID,
    name: 'The Great Hall',
    description: 'Main dining hall.',
    locationType: 'room',
    visibility: 'always_visible',
    associatedSceneIds: ['scene_great_hall'],
    parentLocationId: 'loc_hogwarts',
    visualAssetId: 'great_hall',
    createdAt: 1000,
    updatedAt: 1000,
  },
  {
    id: 'loc_slytherin_common_room',
    bookId: BOOK_ID,
    name: 'Slytherin Common Room',
    description: 'Slytherin dungeon common room.',
    locationType: 'room',
    visibility: 'always_visible',
    associatedSceneIds: ['scene_slytherin_common_room'],
    parentLocationId: 'loc_hogwarts',
    visualAssetId: 'slytherin_common_room',
    createdAt: 1000,
    updatedAt: 1000,
  },
  {
    id: 'loc_library',
    bookId: BOOK_ID,
    name: 'Hogwarts Library',
    description: 'Castle library.',
    locationType: 'room',
    visibility: 'always_visible',
    associatedSceneIds: ['scene_library'],
    parentLocationId: 'loc_hogwarts',
    visualAssetId: 'hogwarts_library',
    createdAt: 1000,
    updatedAt: 1000,
  },
  {
    id: 'loc_black_lake_shore',
    bookId: BOOK_ID,
    name: 'The Black Lake Shore',
    description: 'Shingle shore by the Black Lake.',
    locationType: 'outdoor',
    visibility: 'always_visible',
    associatedSceneIds: ['scene_black_lake_shore'],
    parentLocationId: 'loc_hogwarts',
    visualAssetId: 'black_lake_shore',
    createdAt: 1000,
    updatedAt: 1000,
  },
];

const ACTIVE_BOOK: BookRecord = {
  id: BOOK_ID,
  title: 'Fifth Year Chronicles',
  description: 'Interactive Hogwarts visual novel',
  genre: 'fantasy',
  universe: 'Hogwarts',
  status: 'in_progress',
  activeStoryId: 'story_1',
  characterIds: ['char_player', 'char_draco', 'char_blaise', 'char_pansy', 'char_hermione'],
  backgroundIds: BACKGROUNDS.map((b) => b.id),
  playerCharacterProfile: {
    name: 'Fiona Lorenz',
    characterId: 'char_player',
    attributes: {},
    confirmedAt: 1000,
  },
  createdAt: 1000,
  updatedAt: 1000,
  lastPlayedAt: 1000,
};

const CHARACTERS: CharacterAsset[] = [
  makeChar('char_player', 'Fiona Lorenz', ['Fiona']),
  makeChar('char_draco', 'Draco Malfoy', ['Draco']),
  makeChar('char_blaise', 'Blaise Zabini', ['Blaise']),
  makeChar('char_pansy', 'Pansy Parkinson', ['Pansy']),
  makeChar('char_hermione', 'Hermione Granger', ['Hermione']),
];

function makeGreatHallAuth(): BookAuthoritativeLocationState {
  return {
    locationId: 'great_hall',
    locationName: 'The Great Hall',
    physicalLocationName: 'The Great Hall',
    backgroundId: 'great_hall',
    source: 'initialization',
    overrideActive: false,
    version: 1,
    updatedAt: 1000,
    lastConfirmedTransition: {
      toLocationId: 'great_hall',
      toLocationName: 'The Great Hall',
      source: 'initialization',
      reason: 'Initial location',
      timestamp: 1000,
    },
    pendingJourney: null,
  };
}

async function runCase(name: string, fn: () => Promise<void> | void): Promise<void> {
  await fn();
  console.log(`PASS: ${name}`);
}

async function runAll() {
  // =========================================================================
  // 0. Clause-level temporal classifier unit checks
  // =========================================================================
  await runCase('0. classifyClauseTemporality separates present, past_memory, hypothetical, and future_planned cleanly', () => {
    assert.equal(
      classifyClauseTemporality('You leave the Great Hall and walk back to the Slytherin Common Room.'),
      'present'
    );
    assert.equal(
      classifyClauseTemporality('You return to the Slytherin Common Room after what happened last year.'),
      'present',
      'Present movement preceding subordinate past modifier must stay present'
    );
    assert.equal(
      classifyClauseTemporality('You walked back into the Slytherin Common Room where the fire still burned from last night.'),
      'present',
      'Narrative simple-past movement preceding subordinate past modifier must stay present'
    );
    assert.equal(
      classifyClauseTemporality('You slip back into the Slytherin Common Room before curfew.'),
      'present',
      'Completed present arrival with time-of-day boundary ("before curfew") must stay present'
    );
    assert.equal(
      classifyClauseTemporality('remembering the last time you were there.'),
      'past_memory'
    );
    assert.equal(
      classifyClauseTemporality('I remember when we used to sneak into the Slytherin Common Room.'),
      'past_memory'
    );
    assert.equal(
      classifyClauseTemporality('Yesterday, Draco stormed out of the Great Hall.'),
      'past_memory'
    );
    assert.equal(
      classifyClauseTemporality('You remember walking down from the library to the Black Lake Shore yesterday afternoon.'),
      'past_memory'
    );
    assert.equal(
      classifyClauseTemporality('What if we went back to the Slytherin Common Room?'),
      'hypothetical'
    );
    assert.equal(
      classifyClauseTemporality('You imagine slipping into the Slytherin Common Room.'),
      'hypothetical'
    );
    assert.equal(
      classifyClauseTemporality('We should go back to the Slytherin Common Room tomorrow.'),
      'future_planned'
    );
  });

  // =========================================================================
  // 1. Exact Great Hall -> Slytherin Common Room regression (Gemini & DeepSeek)
  // =========================================================================
  await runCase('1a. Exact Great Hall -> Slytherin Common Room failure with participial memory is ACCEPTED (not rejected as historical memory)', () => {
    const res = resolveTurnSceneTransition({
      rawTurn: {
        backgroundId: 'slytherin_common_room',
        locationName: 'Slytherin Common Room',
        sceneUpdate: {
          transition: true,
          location: 'Slytherin Common Room',
          locationId: 'slytherin_common_room',
          previousLocation: 'The Great Hall',
          reason: 'physical_arrival',
          transitionStage: 'arrival',
          evidenceSource: 'narration',
          interpretation:
            'Fiona leaves the Great Hall and heads back to the Slytherin Common Room, arriving there while thinking of the last time she was in the room.',
          supportingEvidence:
            'You leave the Great Hall and head towards the Slytherin Common Room, remembering the last time you were there.',
          confidence: 'high',
        },
        narration:
          'You leave the Great Hall and head towards the Slytherin Common Room, remembering the last time you were there.',
        dialogue: [],
      },
      authoritativeLocation: makeGreatHallAuth(),
      backgrounds: BACKGROUNDS,
      savedScenes: SAVED_SCENES,
      mapLocations: MAP_LOCATIONS,
      activeBook: ACTIVE_BOOK,
      protagonistName: 'Fiona Lorenz',
    });

    assert.equal(res.didTransition, true, 'Present player movement must be accepted even with trailing "remembering..." modifier');
    assert.equal(res.backgroundId, 'slytherin_common_room');
    assert.equal(res.locationDecision.accepted, true);
    assert.notEqual(res.locationDecision.validationRule, 'semantic_memory_or_recall_only');
  });

  await runCase('1b. Exact Great Hall -> Slytherin Common Room failure with unrelated past dialogue + "walk back to" works on BOTH Gemini and DeepSeek', () => {
    const payload = {
      backgroundId: 'slytherin_common_room',
      locationName: 'Slytherin Common Room',
      sceneUpdate: {
        transition: true,
        location: 'Slytherin Common Room',
        locationId: 'slytherin_common_room',
        previousLocation: 'The Great Hall',
        reason: 'physical_arrival',
        transitionStage: 'arrival',
        evidenceSource: 'narration',
        interpretation:
          'After Blaise recalls an argument from last term, Fiona leaves the Great Hall and walks back down to the Slytherin Common Room.',
        supportingEvidence:
          'You stand up, leave the Great Hall, and walk back down to the Slytherin Common Room.',
        confidence: 'high',
      },
      characters: [
        { characterId: 'char_blaise', characterName: 'Blaise Zabini', expression: 'neutral', position: 'right', isSpeaking: true },
      ],
      narrative:
        'You stand up, leave the Great Hall, and walk back down to the Slytherin Common Room, quieter than it was last night.',
      dialogue: [
        { speaker: 'Blaise Zabini', text: '"Do you remember how tense everyone was back in third year?"' },
      ],
    };

    const geminiTurn = AiOrchestrator.resolveAndSanitizeTurn(
      payload,
      BACKGROUNDS,
      CHARACTERS,
      SAVED_SCENES[0],
      ACTIVE_BOOK.playerCharacterProfile,
      ACTIVE_BOOK,
      {
        savedScenes: SAVED_SCENES,
        mapLocations: MAP_LOCATIONS,
        authoritativeLocation: makeGreatHallAuth(),
      }
    );
    assert.equal(geminiTurn.backgroundId, 'slytherin_common_room', 'Gemini path must transition to Slytherin Common Room');
    assert.equal(geminiTurn.locationDecision?.didTransition, true);
    assert.equal(geminiTurn.locationDecision?.accepted, true);
    assert.notEqual(geminiTurn.locationDecision?.validationRule, 'semantic_memory_or_recall_only');

    const parsedDs = DeepSeekParser.sanitizeLiveResponse(
      { choices: [{ message: { content: JSON.stringify(payload) } }] },
      CHARACTERS,
      'Fiona Lorenz'
    );
    const deepSeekTurn = AiOrchestrator.resolveAndSanitizeTurn(
      parsedDs,
      BACKGROUNDS,
      CHARACTERS,
      SAVED_SCENES[0],
      ACTIVE_BOOK.playerCharacterProfile,
      ACTIVE_BOOK,
      {
        savedScenes: SAVED_SCENES,
        mapLocations: MAP_LOCATIONS,
        authoritativeLocation: makeGreatHallAuth(),
      }
    );
    assert.equal(deepSeekTurn.backgroundId, 'slytherin_common_room', 'DeepSeek path must transition to Slytherin Common Room');
    assert.equal(deepSeekTurn.locationDecision?.didTransition, true);
    assert.equal(deepSeekTurn.locationDecision?.accepted, true);
    assert.notEqual(deepSeekTurn.locationDecision?.validationRule, 'semantic_memory_or_recall_only');
  });

  // =========================================================================
  // 2. Current movement combined with memory of destination -> ACCEPTED
  // =========================================================================
  await runCase('2. Current movement combined with memory of the destination (leading or trailing) -> ACCEPTED', () => {
    const trailingMem = resolveTurnSceneTransition({
      rawTurn: {
        backgroundId: 'slytherin_common_room',
        sceneUpdate: {
          transition: true,
          location: 'Slytherin Common Room',
          locationId: 'slytherin_common_room',
          reason: 'physical_arrival',
        },
        narration:
          'You leave the Great Hall and walk back to the Slytherin Common Room, remembering the last time you were there.',
      },
      authoritativeLocation: makeGreatHallAuth(),
      backgrounds: BACKGROUNDS,
      savedScenes: SAVED_SCENES,
      mapLocations: MAP_LOCATIONS,
      activeBook: ACTIVE_BOOK,
      protagonistName: 'Fiona Lorenz',
    });
    assert.equal(trailingMem.didTransition, true);
    assert.equal(trailingMem.backgroundId, 'slytherin_common_room');
    assert.equal(trailingMem.locationDecision.accepted, true);

    const leadingMem = resolveTurnSceneTransition({
      rawTurn: {
        backgroundId: 'slytherin_common_room',
        sceneUpdate: {
          transition: true,
          location: 'Slytherin Common Room',
          locationId: 'slytherin_common_room',
          reason: 'physical_arrival',
        },
        narration:
          'Still remembering what Draco said last night, you leave the Great Hall and step back into the Slytherin Common Room.',
      },
      authoritativeLocation: makeGreatHallAuth(),
      backgrounds: BACKGROUNDS,
      savedScenes: SAVED_SCENES,
      mapLocations: MAP_LOCATIONS,
      activeBook: ACTIVE_BOOK,
      protagonistName: 'Fiona Lorenz',
    });
    assert.equal(leadingMem.didTransition, true, 'Leading participial memory must not poison present movement');
    assert.equal(leadingMem.backgroundId, 'slytherin_common_room');
    assert.equal(leadingMem.locationDecision.accepted, true);
  });

  // =========================================================================
  // 3. Historical dialogue followed by present physical movement -> ACCEPTED
  // =========================================================================
  await runCase('3. Historical dialogue followed by present physical movement -> ACCEPTED', () => {
    const res = resolveTurnSceneTransition({
      rawTurn: {
        backgroundId: 'slytherin_common_room',
        sceneUpdate: {
          transition: true,
          location: 'Slytherin Common Room',
          locationId: 'slytherin_common_room',
          reason: 'physical_arrival',
        },
        narration:
          'She reminded you of what happened last year. You turn away and walk back to the Slytherin Common Room.',
        dialogue: [
          {
            speaker: 'Pansy Parkinson',
            text: '"Remember when we used to argue in the Slytherin Common Room every winter?"',
          },
        ],
      },
      authoritativeLocation: makeGreatHallAuth(),
      backgrounds: BACKGROUNDS,
      savedScenes: SAVED_SCENES,
      mapLocations: MAP_LOCATIONS,
      activeBook: ACTIVE_BOOK,
      protagonistName: 'Fiona Lorenz',
    });
    assert.equal(res.didTransition, true);
    assert.equal(res.backgroundId, 'slytherin_common_room');
    assert.equal(res.locationDecision.accepted, true);

    // Even when dialogue recalls the destination by name and narration uses the implicit stone-wall entry:
    const implicitEntryRes = resolveTurnSceneTransition({
      rawTurn: {
        backgroundId: 'slytherin_common_room',
        sceneUpdate: {
          transition: true,
          location: 'Slytherin Common Room',
          locationId: 'slytherin_common_room',
          reason: 'physical_arrival',
          transitionStage: 'arrival',
          supportingEvidence: 'You leave the Great Hall, descend to the dungeons, and slip back behind the stone wall inside.',
        },
        narration:
          'You leave the Great Hall, descend to the dungeons, and slip back behind the stone wall inside.',
        dialogue: [
          {
            speaker: 'Draco Malfoy',
            text: '"I still remember how quiet the Slytherin Common Room used to be last year."',
          },
        ],
      },
      authoritativeLocation: makeGreatHallAuth(),
      backgrounds: BACKGROUNDS,
      savedScenes: SAVED_SCENES,
      mapLocations: MAP_LOCATIONS,
      activeBook: ACTIVE_BOOK,
      protagonistName: 'Fiona Lorenz',
    });
    assert.equal(
      implicitEntryRes.didTransition,
      true,
      'Recall mention of destination in dialogue must NOT override confirmed present-time player arrival'
    );
    assert.equal(implicitEntryRes.backgroundId, 'slytherin_common_room');
  });

  // =========================================================================
  // 4. Genuine flashback with no current movement -> REJECTED
  // =========================================================================
  await runCase('4. Genuine flashback with no current movement -> REJECTED as semantic_memory_or_recall_only', () => {
    const res = resolveTurnSceneTransition({
      rawTurn: {
        backgroundId: 'slytherin_common_room',
        sceneUpdate: {
          transition: true,
          location: 'Slytherin Common Room',
          locationId: 'slytherin_common_room',
          reason: 'physical_arrival',
        },
        narration:
          'A sudden flashback hits you: back in third year, you walked into the Slytherin Common Room while rain hammered against the lake.',
      },
      authoritativeLocation: makeGreatHallAuth(),
      backgrounds: BACKGROUNDS,
      savedScenes: SAVED_SCENES,
      mapLocations: MAP_LOCATIONS,
      activeBook: ACTIVE_BOOK,
      protagonistName: 'Fiona Lorenz',
    });
    assert.equal(res.didTransition, false, 'Flashback must NOT change current physical location');
    assert.equal(res.backgroundId, 'great_hall');
    assert.equal(res.locationDecision.validationRule, 'semantic_memory_or_recall_only');
  });

  // =========================================================================
  // 5. Character remembering a past visit while staying put -> REJECTED
  // =========================================================================
  await runCase('5. Remembering a past visit while remaining in The Great Hall -> REJECTED as semantic_memory_or_recall_only', () => {
    const res = resolveTurnSceneTransition({
      rawTurn: {
        backgroundId: 'slytherin_common_room',
        sceneUpdate: {
          transition: true,
          location: 'Slytherin Common Room',
          locationId: 'slytherin_common_room',
          reason: 'physical_arrival',
        },
        narration: 'You stir your tea at the long table, staring at the candles.',
        dialogue: [
          {
            speaker: 'Draco Malfoy',
            text: '"I remember when we used to sneak into the Slytherin Common Room after curfew."',
          },
        ],
      },
      authoritativeLocation: makeGreatHallAuth(),
      backgrounds: BACKGROUNDS,
      savedScenes: SAVED_SCENES,
      mapLocations: MAP_LOCATIONS,
      activeBook: ACTIVE_BOOK,
      protagonistName: 'Fiona Lorenz',
    });
    assert.equal(res.didTransition, false);
    assert.equal(res.backgroundId, 'great_hall');
    assert.equal(res.locationDecision.validationRule, 'semantic_memory_or_recall_only');
  });

  // =========================================================================
  // 6. Returning to a previously visited location ("make your way back to") -> ACCEPTED
  // =========================================================================
  await runCase('6. Returning to a previously visited location ("make your way back to", "return to") -> ACCEPTED', () => {
    const makeWayBack = resolveTurnSceneTransition({
      rawTurn: {
        backgroundId: 'slytherin_common_room',
        sceneUpdate: {
          transition: true,
          location: 'Slytherin Common Room',
          locationId: 'slytherin_common_room',
          reason: 'physical_arrival',
        },
        narration: 'You make your way back to the Slytherin Common Room.',
      },
      authoritativeLocation: makeGreatHallAuth(),
      backgrounds: BACKGROUNDS,
      savedScenes: SAVED_SCENES,
      mapLocations: MAP_LOCATIONS,
      activeBook: ACTIVE_BOOK,
      protagonistName: 'Fiona Lorenz',
    });
    assert.equal(makeWayBack.didTransition, true);
    assert.equal(makeWayBack.backgroundId, 'slytherin_common_room');
    assert.equal(makeWayBack.locationDecision.accepted, true);

    const returnTo = resolveTurnSceneTransition({
      rawTurn: {
        backgroundId: 'slytherin_common_room',
        sceneUpdate: {
          transition: true,
          location: 'Slytherin Common Room',
          locationId: 'slytherin_common_room',
          reason: 'physical_arrival',
        },
        narration: 'You return to the Slytherin Common Room before curfew.',
      },
      authoritativeLocation: makeGreatHallAuth(),
      backgrounds: BACKGROUNDS,
      savedScenes: SAVED_SCENES,
      mapLocations: MAP_LOCATIONS,
      activeBook: ACTIVE_BOOK,
      protagonistName: 'Fiona Lorenz',
    });
    assert.equal(returnTo.didTransition, true);
    assert.equal(returnTo.backgroundId, 'slytherin_common_room');
    assert.equal(returnTo.locationDecision.accepted, true);
  });

  // =========================================================================
  // 7. Current player movement while NPC discusses an unrelated past event -> ACCEPTED
  // =========================================================================
  await runCase('7. Current player movement while NPC discusses an unrelated past event -> ACCEPTED', () => {
    const res = resolveTurnSceneTransition({
      rawTurn: {
        backgroundId: 'slytherin_common_room',
        sceneUpdate: {
          transition: true,
          location: 'Slytherin Common Room',
          locationId: 'slytherin_common_room',
          reason: 'physical_arrival',
        },
        narration:
          'You leave the Great Hall and descend the stone steps into the Slytherin Common Room.',
        dialogue: [
          {
            speaker: 'Blaise Zabini',
            text: '"Last summer in Italy, my mother recalled an old portrait that used to hang in the study."',
          },
        ],
      },
      authoritativeLocation: makeGreatHallAuth(),
      backgrounds: BACKGROUNDS,
      savedScenes: SAVED_SCENES,
      mapLocations: MAP_LOCATIONS,
      activeBook: ACTIVE_BOOK,
      protagonistName: 'Fiona Lorenz',
    });
    assert.equal(res.didTransition, true);
    assert.equal(res.backgroundId, 'slytherin_common_room');
    assert.equal(res.locationDecision.accepted, true);
  });

  // =========================================================================
  // 8. NPC historical movement combined with current player movement -> ACCEPTED
  // =========================================================================
  await runCase('8. NPC historical movement combined with current player movement -> ACCEPTED', () => {
    const prose =
      'Yesterday, Draco stormed out of the Great Hall after the prefect meeting. Now you leave the Great Hall and walk back to the Slytherin Common Room.';
    const analysis = analyzeNarrativeMovementInProse({
      proseText: prose,
      backgrounds: BACKGROUNDS,
      savedScenes: SAVED_SCENES,
      activeBook: ACTIVE_BOOK,
      prevBgId: 'great_hall',
      prevLocName: 'The Great Hall',
      protagonistName: 'Fiona Lorenz',
    });
    assert.equal(analysis.hasExplicitPlayerMovement, true, 'Present player movement must be detected despite earlier NPC historical movement');

    const res = resolveTurnSceneTransition({
      rawTurn: {
        backgroundId: 'slytherin_common_room',
        sceneUpdate: {
          transition: true,
          location: 'Slytherin Common Room',
          locationId: 'slytherin_common_room',
          reason: 'physical_arrival',
        },
        narration: prose,
      },
      authoritativeLocation: makeGreatHallAuth(),
      backgrounds: BACKGROUNDS,
      savedScenes: SAVED_SCENES,
      mapLocations: MAP_LOCATIONS,
      activeBook: ACTIVE_BOOK,
      protagonistName: 'Fiona Lorenz',
    });
    assert.equal(res.didTransition, true);
    assert.equal(res.backgroundId, 'slytherin_common_room');
    assert.equal(res.locationDecision.accepted, true);
  });

  // =========================================================================
  // 9. Hypothetical travel -> REJECTED
  // =========================================================================
  await runCase('9. Hypothetical travel ("What if we went back...", "You imagine slipping...") -> REJECTED', () => {
    const whatIf = resolveTurnSceneTransition({
      rawTurn: {
        backgroundId: 'slytherin_common_room',
        sceneUpdate: {
          transition: true,
          location: 'Slytherin Common Room',
          locationId: 'slytherin_common_room',
          reason: 'physical_arrival',
        },
        narration: 'You rest your chin on your hand at the Great Hall table.',
        dialogue: [
          {
            speaker: 'Blaise Zabini',
            text: '"What if we went back to the Slytherin Common Room and locked the door?"',
          },
        ],
      },
      authoritativeLocation: makeGreatHallAuth(),
      backgrounds: BACKGROUNDS,
      savedScenes: SAVED_SCENES,
      mapLocations: MAP_LOCATIONS,
      activeBook: ACTIVE_BOOK,
      protagonistName: 'Fiona Lorenz',
    });
    assert.equal(whatIf.didTransition, false);
    assert.equal(whatIf.backgroundId, 'great_hall');
    assert.equal(whatIf.locationDecision.rejectionCategory, 'semantic_non_transition');
    assert.equal(whatIf.locationDecision.validationRule, 'semantic_hypothetical_or_planned_only');

    const imagined = resolveTurnSceneTransition({
      rawTurn: {
        backgroundId: 'slytherin_common_room',
        sceneUpdate: {
          transition: true,
          location: 'Slytherin Common Room',
          locationId: 'slytherin_common_room',
          reason: 'physical_arrival',
        },
        narration: 'You imagine slipping back into the Slytherin Common Room where nobody can find you.',
      },
      authoritativeLocation: makeGreatHallAuth(),
      backgrounds: BACKGROUNDS,
      savedScenes: SAVED_SCENES,
      mapLocations: MAP_LOCATIONS,
      activeBook: ACTIVE_BOOK,
      protagonistName: 'Fiona Lorenz',
    });
    assert.equal(imagined.didTransition, false);
    assert.equal(imagined.backgroundId, 'great_hall');
    assert.equal(imagined.locationDecision.rejectionCategory, 'semantic_non_transition');
    assert.equal(imagined.locationDecision.validationRule, 'semantic_hypothetical_or_planned_only');
  });

  // =========================================================================
  // 10. Multi-segment beat: past dialogue in segment 0, arrival in segment 1
  // =========================================================================
  await runCase('10. Multi-segment beat: past dialogue in segment 0 stays in Great Hall, arrival in segment 1 switches to Slytherin Common Room', () => {
    const res = resolveTurnSceneTransition({
      rawTurn: {
        backgroundId: 'slytherin_common_room',
        sceneUpdate: {
          transition: true,
          location: 'Slytherin Common Room',
          locationId: 'slytherin_common_room',
          reason: 'physical_arrival',
          transitionStage: 'arrival',
        },
        segments: [
          {
            id: 'seg_0',
            speaker: 'Draco Malfoy',
            narration: 'Draco glances across the Great Hall, remembering the argument from last night.',
            text: '"I remember when we never used to sit apart."',
          },
          {
            id: 'seg_1',
            speaker: 'Narrator',
            narration: 'You leave the Great Hall and walk back into the Slytherin Common Room.',
            text: '',
          },
        ],
      },
      authoritativeLocation: makeGreatHallAuth(),
      backgrounds: BACKGROUNDS,
      savedScenes: SAVED_SCENES,
      mapLocations: MAP_LOCATIONS,
      activeBook: ACTIVE_BOOK,
      protagonistName: 'Fiona Lorenz',
    });
    assert.equal(res.didTransition, true);
    assert.equal(res.backgroundId, 'slytherin_common_room');
    assert.equal(res.segments?.[0]?.backgroundId, 'great_hall', 'Segment 0 stays in The Great Hall');
    assert.equal(res.segments?.[1]?.backgroundId, 'slytherin_common_room', 'Segment 1 switches on arrival');
  });

  console.log('\n✅ ALL TEMPORAL LOCATION TRANSITION VALIDATION TESTS PASSED!\n');
}

runAll().catch((err) => {
  console.error('\n❌ TEST FAILED:', err);
  process.exit(1);
});
