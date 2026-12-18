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
  classifyMovementClauseSubject,
  resolveTurnSceneTransition,
} from '../src/services/sceneTransitionService';
import { AiOrchestrator } from '../src/services/aiOrchestrator';
import { DeepSeekParser } from '../src/services/deepseekParser';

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

const BOOK_ID = 'book_hogwarts_loc_test';

const BACKGROUNDS: BackgroundAsset[] = [
  makeBg('hogwarts_library', 'Hogwarts Library', {
    bookId: BOOK_ID,
    aliases: ['Library', 'the library'],
    description: 'Tall wooden bookshelves and a quiet window table overlooking the grounds.',
  }),
  makeBg('hogwarts_corridor', 'Hogwarts Corridor', {
    bookId: BOOK_ID,
    aliases: ['Corridor', 'the corridor', 'corridors'],
    description: 'Stone castle corridor lined with torches and portraits.',
  }),
  makeBg('black_lake_shore', 'The Black Lake Shore', {
    bookId: BOOK_ID,
    aliases: ['Black Lake Shore', 'Black Lake', 'Lake Shore', 'the lake'],
    description: 'Cool grey water lapping gently against dark pebbles along the lake shore.',
  }),
  makeBg('gryffindor_tower', 'Gryffindor Tower', {
    bookId: BOOK_ID,
    aliases: ['Gryffindor Common Room'],
    description: 'Warm scarlet common room in Gryffindor Tower.',
  }),
  makeBg('great_hall', 'Great Hall', {
    bookId: BOOK_ID,
    aliases: ['The Great Hall'],
    description: 'Long house tables under an enchanted ceiling.',
  }),
];

const SAVED_SCENES: SceneConfig[] = [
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
    name: 'Hogwarts Grounds',
    description: 'Castle and surrounding grounds.',
    locationType: 'region',
    visibility: 'always_visible',
    associatedSceneIds: [],
    parentLocationId: null,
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
    description: 'Shingle shore beside the Black Lake.',
    locationType: 'outdoor',
    visibility: 'always_visible',
    associatedSceneIds: ['scene_black_lake_shore'],
    parentLocationId: 'loc_hogwarts',
    visualAssetId: 'black_lake_shore',
    createdAt: 1000,
    updatedAt: 1000,
  },
];

function makeBook(playerName: string): BookRecord {
  return {
    id: BOOK_ID,
    title: 'Fifth Year Chronicles',
    description: 'Interactive Hogwarts visual novel',
    genre: 'fantasy',
    universe: 'Hogwarts',
    status: 'in_progress',
    activeStoryId: 'story_1',
    characterIds: ['char_player', 'char_harry', 'char_hermione', 'char_ron', 'char_draco'],
    backgroundIds: BACKGROUNDS.map((b) => b.id),
    playerCharacterProfile: {
      name: playerName,
      characterId: 'char_player',
      attributes: {},
      confirmedAt: 1000,
    },
    createdAt: 1000,
    updatedAt: 1000,
    lastPlayedAt: 1000,
  };
}

function makeLibraryAuth(): BookAuthoritativeLocationState {
  return {
    locationId: 'hogwarts_library',
    locationName: 'Hogwarts Library',
    physicalLocationName: 'Hogwarts Library',
    backgroundId: 'hogwarts_library',
    source: 'initialization',
    overrideActive: false,
    version: 1,
    updatedAt: 1000,
    lastConfirmedTransition: {
      toLocationId: 'hogwarts_library',
      toLocationName: 'Hogwarts Library',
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
  const activeBook = makeBook('Fiona Lorenz');
  const characters: CharacterAsset[] = [
    makeChar('char_player', 'Fiona Lorenz', ['Fiona']),
    makeChar('char_harry', 'Harry Potter', ['Harry']),
    makeChar('char_hermione', 'Hermione Granger', ['Hermione']),
    makeChar('char_ron', 'Ron Weasley', ['Ron']),
    makeChar('char_draco', 'Draco Malfoy', ['Draco']),
  ];

  // =========================================================================
  // 1. Exact reported scenario: Hogwarts Library -> The Black Lake Shore
  // =========================================================================
  await runCase('1a. Exact reported Hogwarts Library -> The Black Lake Shore transition is accepted', () => {
    const res = resolveTurnSceneTransition({
      rawTurn: {
        backgroundId: 'black_lake_shore',
        locationName: 'The Black Lake Shore',
        sceneUpdate: {
          transition: true,
          location: 'The Black Lake Shore',
          locationId: 'black_lake_shore',
          previousLocation: 'Hogwarts Library',
          reason: 'physical_arrival',
          transitionStage: 'arrival',
          evidenceSource: 'narration',
          interpretation:
            'Fiona worked another hour at the window table, told Hermione and Ron her reasoning, then walked down from the library to the lake shore where Harry said he would be sitting. She arrives and finds him there.',
          supportingEvidence:
            'You leave the window table, come down through the corridors and out onto the shingle, and Harry is sitting where he said he would be.',
          confidence: 'high',
        },
        narration:
          'You leave the window table, come down through the corridors and out onto the shingle, and Harry is sitting where he said he would be.',
        dialogue: [],
      },
      authoritativeLocation: makeLibraryAuth(),
      backgrounds: BACKGROUNDS,
      savedScenes: SAVED_SCENES,
      mapLocations: MAP_LOCATIONS,
      activeBook,
      protagonistName: 'Fiona Lorenz',
    });

    assert.equal(res.didTransition, true, 'Must accept player movement from Library to Black Lake Shore');
    assert.equal(res.backgroundId, 'black_lake_shore', 'Must resolve to black_lake_shore (not corridor or library)');
    assert.equal(res.locationDecision.accepted, true, 'Decision must be accepted');
    assert.equal(res.locationDecision.rejectionCategory, undefined, 'Must have no rejection category');
    assert.notEqual(
      res.locationDecision.validationRule,
      'semantic_other_character_movement_only',
      'Must NEVER classify explicit player movement as semantic_other_character_movement_only'
    );
  });

  await runCase('1b. Exact scenario with earlier non-movement idioms ("left", "reaches") and NPC actions in same turn', () => {
    const res = resolveTurnSceneTransition({
      rawTurn: {
        backgroundId: 'black_lake_shore',
        sceneUpdate: {
          transition: true,
          location: 'The Black Lake Shore',
          locationId: 'black_lake_shore',
          reason: 'physical_arrival',
          interpretation:
            'Fiona worked another hour at the window table, told Hermione and Ron her reasoning, then walked down from the library to the lake shore where Harry said he would be sitting. She arrives and finds him there.',
          supportingEvidence:
            'You leave the window table, come down through the corridors and out onto the shingle, and Harry is sitting where he said he would be.',
        },
        segments: [
          {
            id: 'seg_0',
            speaker: 'Narrator',
            narration:
              'Hermione reaches for her quill on her left while Ron leaves his parchment beside the inkwell. Autumn leaves drift past the tall library glass, and nothing is left unsaid.',
            text: '',
          },
          {
            id: 'seg_1',
            speaker: 'Narrator',
            narration:
              'You leave the window table, come down through the corridors and out onto the shingle, and Harry is sitting where he said he would be.',
            text: '',
          },
        ],
      },
      authoritativeLocation: makeLibraryAuth(),
      backgrounds: BACKGROUNDS,
      savedScenes: SAVED_SCENES,
      mapLocations: MAP_LOCATIONS,
      activeBook,
      protagonistName: 'Fiona Lorenz',
    });

    assert.equal(res.didTransition, true, 'Non-movement idioms ("reaches for quill", "on her left", "autumn leaves") must NOT block player transition');
    assert.equal(res.backgroundId, 'black_lake_shore');
    assert.equal(res.locationDecision.accepted, true);
    assert.equal(res.segments?.[0]?.backgroundId, 'hogwarts_library', 'Segment 0 stays in Library');
    assert.equal(res.segments?.[1]?.backgroundId, 'black_lake_shore', 'Segment 1 switches to Black Lake Shore on arrival');
  });

  await runCase('1c. Exact scenario through AiOrchestrator for both Gemini and DeepSeek', () => {
    const payload = {
      backgroundId: 'black_lake_shore',
      locationName: 'The Black Lake Shore',
      sceneUpdate: {
        transition: true,
        location: 'The Black Lake Shore',
        locationId: 'black_lake_shore',
        previousLocation: 'Hogwarts Library',
        reason: 'physical_arrival',
        transitionStage: 'arrival',
        evidenceSource: 'narration',
        interpretation:
          'Fiona worked another hour at the window table, told Hermione and Ron her reasoning, then walked down from the library to the lake shore where Harry said he would be sitting. She arrives and finds him there.',
        supportingEvidence:
          'You leave the window table, come down through the corridors and out onto the shingle, and Harry is sitting where he said he would be.',
        confidence: 'high',
      },
      characters: [
        { characterId: 'char_harry', characterName: 'Harry Potter', expression: 'neutral', position: 'right', isSpeaking: false },
      ],
      narrative:
        'You leave the window table, come down through the corridors and out onto the shingle, and Harry is sitting where he said he would be.',
      dialogue: [{ speaker: 'Harry Potter', text: '"Thought you might come down eventually."' }],
    };

    const geminiTurn = AiOrchestrator.resolveAndSanitizeTurn(
      payload,
      BACKGROUNDS,
      characters,
      SAVED_SCENES[0],
      activeBook.playerCharacterProfile,
      activeBook,
      {
        savedScenes: SAVED_SCENES,
        mapLocations: MAP_LOCATIONS,
        authoritativeLocation: makeLibraryAuth(),
      }
    );
    assert.equal(geminiTurn.backgroundId, 'black_lake_shore', 'Gemini path transitions to Black Lake Shore');
    assert.equal(geminiTurn.locationDecision?.didTransition, true);
    assert.equal(geminiTurn.locationDecision?.accepted, true);

    const parsedDs = DeepSeekParser.sanitizeLiveResponse(
      { choices: [{ message: { content: JSON.stringify(payload) } }] },
      characters,
      'Fiona Lorenz'
    );
    const deepSeekTurn = AiOrchestrator.resolveAndSanitizeTurn(
      parsedDs,
      BACKGROUNDS,
      characters,
      SAVED_SCENES[0],
      activeBook.playerCharacterProfile,
      activeBook,
      {
        savedScenes: SAVED_SCENES,
        mapLocations: MAP_LOCATIONS,
        authoritativeLocation: makeLibraryAuth(),
      }
    );
    assert.equal(deepSeekTurn.backgroundId, 'black_lake_shore', 'DeepSeek path transitions to Black Lake Shore');
    assert.equal(deepSeekTurn.locationDecision?.didTransition, true);
    assert.equal(deepSeekTurn.locationDecision?.accepted, true);
  });

  // =========================================================================
  // 2. Player follows an NPC to another location
  // =========================================================================
  await runCase('2. Player follows an NPC to another location -> accepted', () => {
    const res = resolveTurnSceneTransition({
      rawTurn: {
        backgroundId: 'black_lake_shore',
        sceneUpdate: {
          transition: true,
          location: 'The Black Lake Shore',
          locationId: 'black_lake_shore',
          reason: 'physical_arrival',
          transitionStage: 'arrival',
        },
        narration: 'You follow Harry through the corridors and out onto the Black Lake Shore.',
      },
      authoritativeLocation: makeLibraryAuth(),
      backgrounds: BACKGROUNDS,
      savedScenes: SAVED_SCENES,
      mapLocations: MAP_LOCATIONS,
      activeBook,
    });
    assert.equal(res.didTransition, true);
    assert.equal(res.backgroundId, 'black_lake_shore');
    assert.equal(res.locationDecision.accepted, true);
  });

  // =========================================================================
  // 3. Player and NPC travel together
  // =========================================================================
  await runCase('3. Player and NPC travel together -> accepted', () => {
    const togetherRes = resolveTurnSceneTransition({
      rawTurn: {
        backgroundId: 'black_lake_shore',
        sceneUpdate: {
          transition: true,
          location: 'The Black Lake Shore',
          locationId: 'black_lake_shore',
          reason: 'physical_arrival',
        },
        narration: 'You and Harry walk down from the library to the Black Lake Shore together.',
      },
      authoritativeLocation: makeLibraryAuth(),
      backgrounds: BACKGROUNDS,
      savedScenes: SAVED_SCENES,
      mapLocations: MAP_LOCATIONS,
      activeBook,
    });
    assert.equal(togetherRes.didTransition, true);
    assert.equal(togetherRes.backgroundId, 'black_lake_shore');

    const ledRes = resolveTurnSceneTransition({
      rawTurn: {
        backgroundId: 'black_lake_shore',
        sceneUpdate: {
          transition: true,
          location: 'The Black Lake Shore',
          locationId: 'black_lake_shore',
          reason: 'physical_arrival',
        },
        narration: 'Harry leads you down out of the library and onto the Black Lake Shore.',
      },
      authoritativeLocation: makeLibraryAuth(),
      backgrounds: BACKGROUNDS,
      savedScenes: SAVED_SCENES,
      mapLocations: MAP_LOCATIONS,
      activeBook,
    });
    assert.equal(ledRes.didTransition, true);
    assert.equal(ledRes.backgroundId, 'black_lake_shore');
  });

  // =========================================================================
  // 4. NPC leaves while player remains -> REJECTED
  // =========================================================================
  await runCase('4. NPC leaves or enters while player remains -> rejected as semantic_other_character_movement_only', () => {
    const harryLeaves = resolveTurnSceneTransition({
      rawTurn: {
        backgroundId: 'black_lake_shore',
        sceneUpdate: {
          transition: true,
          location: 'The Black Lake Shore',
          locationId: 'black_lake_shore',
          reason: 'physical_arrival',
        },
        narration: 'Harry leaves the library while you remain at the table.',
      },
      authoritativeLocation: makeLibraryAuth(),
      backgrounds: BACKGROUNDS,
      savedScenes: SAVED_SCENES,
      mapLocations: MAP_LOCATIONS,
      activeBook,
    });
    assert.equal(harryLeaves.didTransition, false, 'NPC leaving while player stays must NOT transition');
    assert.equal(harryLeaves.backgroundId, 'hogwarts_library');
    assert.equal(harryLeaves.locationDecision.validationRule, 'semantic_other_character_movement_only');

    const dracoEnters = resolveTurnSceneTransition({
      rawTurn: {
        backgroundId: 'great_hall',
        sceneUpdate: {
          transition: true,
          location: 'Great Hall',
          locationId: 'great_hall',
          reason: 'physical_arrival',
        },
        narration: 'Draco enters the room while you stay where you are.',
      },
      authoritativeLocation: makeLibraryAuth(),
      backgrounds: BACKGROUNDS,
      savedScenes: SAVED_SCENES,
      mapLocations: MAP_LOCATIONS,
      activeBook,
    });
    assert.equal(dracoEnters.didTransition, false, 'NPC entering while player stays must NOT transition');
    assert.equal(dracoEnters.backgroundId, 'hogwarts_library');
    assert.equal(dracoEnters.locationDecision.validationRule, 'semantic_other_character_movement_only');
  });

  // =========================================================================
  // 5. NPC arrives at a location without the player -> REJECTED
  // =========================================================================
  await runCase('5. NPC walks/arrives at a location without the player -> rejected', () => {
    const res1 = resolveTurnSceneTransition({
      rawTurn: {
        backgroundId: 'black_lake_shore',
        sceneUpdate: {
          transition: true,
          location: 'The Black Lake Shore',
          locationId: 'black_lake_shore',
          reason: 'physical_arrival',
        },
        narration: 'Hermione walks down to the lake without you.',
      },
      authoritativeLocation: makeLibraryAuth(),
      backgrounds: BACKGROUNDS,
      savedScenes: SAVED_SCENES,
      mapLocations: MAP_LOCATIONS,
      activeBook,
    });
    assert.equal(res1.didTransition, false);
    assert.equal(res1.backgroundId, 'hogwarts_library');
    assert.equal(res1.locationDecision.validationRule, 'semantic_other_character_movement_only');

    const res2 = resolveTurnSceneTransition({
      rawTurn: {
        backgroundId: 'black_lake_shore',
        sceneUpdate: {
          transition: true,
          location: 'The Black Lake Shore',
          locationId: 'black_lake_shore',
          reason: 'physical_arrival',
        },
        narration: 'Harry arrives at the Black Lake Shore without Fiona.',
      },
      authoritativeLocation: makeLibraryAuth(),
      backgrounds: BACKGROUNDS,
      savedScenes: SAVED_SCENES,
      mapLocations: MAP_LOCATIONS,
      activeBook,
    });
    assert.equal(res2.didTransition, false);
    assert.equal(res2.backgroundId, 'hogwarts_library');
    assert.equal(res2.locationDecision.validationRule, 'semantic_other_character_movement_only');
  });

  // =========================================================================
  // 6. Player moves while another NPC remains behind -> ACCEPTED
  // =========================================================================
  await runCase('6. Player moves while another NPC remains behind -> accepted', () => {
    const res = resolveTurnSceneTransition({
      rawTurn: {
        backgroundId: 'black_lake_shore',
        sceneUpdate: {
          transition: true,
          location: 'The Black Lake Shore',
          locationId: 'black_lake_shore',
          reason: 'physical_arrival',
        },
        narration: 'You leave the library and walk down to the Black Lake Shore while Hermione remains at the table.',
      },
      authoritativeLocation: makeLibraryAuth(),
      backgrounds: BACKGROUNDS,
      savedScenes: SAVED_SCENES,
      mapLocations: MAP_LOCATIONS,
      activeBook,
    });
    assert.equal(res.didTransition, true);
    assert.equal(res.backgroundId, 'black_lake_shore');
    assert.equal(res.locationDecision.accepted, true);
  });

  // =========================================================================
  // 7. Second-person & First-person narration -> ACCEPTED
  // =========================================================================
  await runCase('7. Second-person ("you leave...") and first-person ("I leave...") narration -> accepted', () => {
    const secondPerson = resolveTurnSceneTransition({
      rawTurn: {
        backgroundId: 'black_lake_shore',
        sceneUpdate: {
          transition: true,
          location: 'The Black Lake Shore',
          locationId: 'black_lake_shore',
          reason: 'physical_arrival',
        },
        narration: 'You leave the library and walk to the lake. You arrive at the Black Lake Shore and find him there.',
      },
      authoritativeLocation: makeLibraryAuth(),
      backgrounds: BACKGROUNDS,
      savedScenes: SAVED_SCENES,
      mapLocations: MAP_LOCATIONS,
      activeBook,
    });
    assert.equal(secondPerson.didTransition, true);
    assert.equal(secondPerson.backgroundId, 'black_lake_shore');

    const firstPerson = resolveTurnSceneTransition({
      rawTurn: {
        backgroundId: 'black_lake_shore',
        sceneUpdate: {
          transition: true,
          location: 'The Black Lake Shore',
          locationId: 'black_lake_shore',
          reason: 'physical_arrival',
        },
        narration: 'I leave the library, come down through the corridors, and step out onto the Black Lake Shore.',
      },
      authoritativeLocation: makeLibraryAuth(),
      backgrounds: BACKGROUNDS,
      savedScenes: SAVED_SCENES,
      mapLocations: MAP_LOCATIONS,
      activeBook,
    });
    assert.equal(firstPerson.didTransition, true);
    assert.equal(firstPerson.backgroundId, 'black_lake_shore');
  });

  // =========================================================================
  // 8. Third-person narration using active book's dynamic player character name
  // =========================================================================
  await runCase('8. Third-person narration resolves active book player character dynamically (no hardcoded names)', () => {
    // Use a completely different custom player name resolved solely from activeBook.playerCharacterProfile
    const customBook = makeBook('Elena Vance');
    const res = resolveTurnSceneTransition({
      rawTurn: {
        backgroundId: 'black_lake_shore',
        sceneUpdate: {
          transition: true,
          location: 'The Black Lake Shore',
          locationId: 'black_lake_shore',
          reason: 'physical_arrival',
        },
        narration:
          'Elena worked another hour at the window table, told Hermione and Ron her reasoning, then walked down from the library to the lake shore where Harry said he would be sitting. She arrives and finds him there.',
      },
      authoritativeLocation: makeLibraryAuth(),
      backgrounds: BACKGROUNDS,
      savedScenes: SAVED_SCENES,
      mapLocations: MAP_LOCATIONS,
      activeBook: customBook,
      // Deliberately omit protagonistName to verify resolution from activeBook.playerCharacterProfile!
    });
    assert.equal(res.didTransition, true, 'Must resolve dynamic player name Elena from activeBook');
    assert.equal(res.backgroundId, 'black_lake_shore');
    assert.equal(res.locationDecision.accepted, true);

    // Verify continuation pronoun attribution: Elena -> She = player, Hermione -> She = npc_only
    assert.equal(
      classifyMovementClauseSubject('She arrives and finds him there.', undefined, customBook, {
        prevSubjectWasProtagonist: true,
      }),
      'player'
    );
    assert.equal(
      classifyMovementClauseSubject('She walks out of the library.', undefined, customBook, {
        prevSubjectWasProtagonist: false,
      }),
      'npc_only'
    );
  });

  // =========================================================================
  // 9. Mere mentions of locations without physical movement -> REJECTED
  // =========================================================================
  await runCase('9. Mere mention of a location without physical movement -> rejected', () => {
    const res = resolveTurnSceneTransition({
      rawTurn: {
        backgroundId: 'black_lake_shore',
        sceneUpdate: {
          transition: true,
          location: 'The Black Lake Shore',
          locationId: 'black_lake_shore',
          reason: 'physical_arrival',
        },
        narration: 'You tap your quill against the parchment at the window table.',
        dialogue: [{ speaker: 'Hermione Granger', text: '"We should visit the Black Lake Shore sometime."' }],
      },
      authoritativeLocation: makeLibraryAuth(),
      backgrounds: BACKGROUNDS,
      savedScenes: SAVED_SCENES,
      mapLocations: MAP_LOCATIONS,
      activeBook,
    });
    assert.equal(res.didTransition, false);
    assert.equal(res.backgroundId, 'hogwarts_library');
    assert.equal(res.locationDecision.rejectionCategory, 'semantic_non_transition');
  });

  // =========================================================================
  // 10. Hypothetical or remembered journeys -> REJECTED
  // =========================================================================
  await runCase('10. Remembered and hypothetical journeys -> rejected', () => {
    const remembered = resolveTurnSceneTransition({
      rawTurn: {
        backgroundId: 'black_lake_shore',
        sceneUpdate: {
          transition: true,
          location: 'The Black Lake Shore',
          locationId: 'black_lake_shore',
          reason: 'physical_arrival',
        },
        narration: 'You remember walking down from the library to the Black Lake Shore yesterday afternoon.',
      },
      authoritativeLocation: makeLibraryAuth(),
      backgrounds: BACKGROUNDS,
      savedScenes: SAVED_SCENES,
      mapLocations: MAP_LOCATIONS,
      activeBook,
    });
    assert.equal(remembered.didTransition, false);
    assert.equal(remembered.backgroundId, 'hogwarts_library');
    assert.equal(remembered.locationDecision.validationRule, 'semantic_memory_or_recall_only');

    const hypothetical = resolveTurnSceneTransition({
      rawTurn: {
        backgroundId: 'black_lake_shore',
        sceneUpdate: {
          transition: true,
          location: 'The Black Lake Shore',
          locationId: 'black_lake_shore',
          reason: 'physical_arrival',
        },
        narration: 'You wonder what if you walked down to the Black Lake Shore tomorrow to find Harry.',
      },
      authoritativeLocation: makeLibraryAuth(),
      backgrounds: BACKGROUNDS,
      savedScenes: SAVED_SCENES,
      mapLocations: MAP_LOCATIONS,
      activeBook,
    });
    assert.equal(hypothetical.didTransition, false);
    assert.equal(hypothetical.backgroundId, 'hogwarts_library');
    assert.equal(hypothetical.locationDecision.rejectionCategory, 'semantic_non_transition');
  });

  // =========================================================================
  // 11. Another character's movement in the SAME paragraph as player movement
  // =========================================================================
  await runCase('11. Another character moving in the same paragraph as explicit player movement -> accepted', () => {
    const prose =
      'Ron leaves the library for Gryffindor Tower with a wave. Moments later, you leave the window table, come down through the corridors and out onto the shingle, and Harry is sitting where he said he would be.';
    const analysis = analyzeNarrativeMovementInProse({
      proseText: prose,
      backgrounds: BACKGROUNDS,
      savedScenes: SAVED_SCENES,
      activeBook,
      prevBgId: 'hogwarts_library',
      prevLocName: 'Hogwarts Library',
      protagonistName: 'Fiona Lorenz',
    });
    assert.equal(analysis.hasExplicitPlayerMovement, true, 'Player movement must be confirmed even after Ron leaves');

    const res = resolveTurnSceneTransition({
      rawTurn: {
        backgroundId: 'black_lake_shore',
        sceneUpdate: {
          transition: true,
          location: 'The Black Lake Shore',
          locationId: 'black_lake_shore',
          reason: 'physical_arrival',
          transitionStage: 'arrival',
          supportingEvidence:
            'you leave the window table, come down through the corridors and out onto the shingle',
        },
        narration: prose,
      },
      authoritativeLocation: makeLibraryAuth(),
      backgrounds: BACKGROUNDS,
      savedScenes: SAVED_SCENES,
      mapLocations: MAP_LOCATIONS,
      activeBook,
      protagonistName: 'Fiona Lorenz',
    });
    assert.equal(res.didTransition, true, 'Ron leaving earlier in the paragraph must NOT invalidate player moving to the lake shore');
    assert.equal(res.backgroundId, 'black_lake_shore');
    assert.equal(res.locationDecision.accepted, true);
  });

  // =========================================================================
  // 12. Go To Location explicit target continues to work cleanly
  // =========================================================================
  await runCase('12. Explicit Go To Location transition remains accepted', () => {
    const res = resolveTurnSceneTransition({
      rawTurn: {
        backgroundId: 'black_lake_shore',
        narration: 'You leave the library and head down to the lake.',
      },
      authoritativeLocation: makeLibraryAuth(),
      backgrounds: BACKGROUNDS,
      savedScenes: SAVED_SCENES,
      mapLocations: MAP_LOCATIONS,
      activeBook,
      locationTransitionTarget: {
        destinationId: 'black_lake_shore',
        destinationName: 'The Black Lake Shore',
        backgroundId: 'black_lake_shore',
        isInitialized: true,
        source: 'scene',
      },
    });
    assert.equal(res.didTransition, true);
    assert.equal(res.backgroundId, 'black_lake_shore');
    assert.equal(res.locationDecision.validationRule, 'player_explicit_travel_target');
  });

  console.log('\n✅ ALL 14 PLAYER MOVEMENT LOCATION VALIDATION REGRESSION TESTS PASSED!\n');
}

runAll().catch((err) => {
  console.error('\n❌ TEST FAILED:', err);
  process.exit(1);
});
