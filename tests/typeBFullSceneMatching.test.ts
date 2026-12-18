import assert from 'node:assert/strict';
import {
  ActiveInteractionState,
  AiProviderConfig,
  BackgroundAsset,
  BookRecord,
  CharacterAsset,
  InteractionAsset,
  PlayerCharacterProfile,
  SceneConfig,
  StoryTurn,
} from '../src/types/vn';
import {
  buildInteractionPromptSection,
  buildInteractionRedetectPrompt,
  evaluateAssetLocationCompatibility,
  evaluateInteractionLifecycle,
  evaluateTurnInteractionLifecycle,
  evaluateTypeBVisualSituationCompatibility,
  serializeInteractionsForPrompt,
  stripDepartedLocationPhrases,
} from '../src/services/interactionDetectionService';
import {
  clearManualInteractionOverride,
  createManualAssetOverride,
  createManualSuppressionOverride,
  isStaleAsyncInteractionUpdate,
  resolveEffectiveInteractionWithOverride,
  saveManualInteractionOverride,
} from '../src/services/interactionOverrideService';
import { AiOrchestrator } from '../src/services/aiOrchestrator';
import { directStoryPlayStage } from '../src/services/storyStageDirector';

// Minimal localStorage shim for Node test runtime
const memoryStorage = new Map<string, string>();
(globalThis as any).window = {
  localStorage: {
    getItem: (k: string) => (memoryStorage.has(k) ? memoryStorage.get(k)! : null),
    setItem: (k: string, v: string) => {
      memoryStorage.set(k, String(v));
    },
    removeItem: (k: string) => {
      memoryStorage.delete(k);
    },
    clear: () => memoryStorage.clear(),
  },
};

const book: BookRecord = {
  id: 'book_type_b_regression',
  title: 'Slytherin Dungeons Chronicle',
  description: 'Regression test book for Type B full-scene matching',
  genre: 'Fantasy',
  universe: 'Hogwarts',
  status: 'in_progress',
  createdAt: 1,
  updatedAt: 1,
  lastPlayedAt: 1,
  activeStoryId: 'story_type_b_1',
  characterIds: ['char_fiona', 'char_blaise', 'char_draco', 'char_pansy'],
};

const playerProfile: PlayerCharacterProfile = {
  characterId: 'char_fiona',
  name: 'Fiona Lorenz',
  attributes: {},
  confirmedAt: 1,
};

const makeExpr = (expression: string, blobId: string) => ({
  expression,
  label: expression,
  blobId,
  mimeType: 'image/png',
  updatedAt: 1,
});

const baseCharFields = {
  defaultExpression: 'neutral',
  defaultScale: 1,
  defaultPosition: 'center' as const,
  updatedAt: 1,
  bookId: book.id,
};

const characters: CharacterAsset[] = [
  {
    ...baseCharFields,
    id: 'char_fiona',
    name: 'Fiona Lorenz',
    role: 'protagonist',
    aliases: ['Fiona', 'Protagonist', 'Player'],
    expressions: { neutral: makeExpr('neutral', 'blob_fiona_neutral') },
  },
  {
    ...baseCharFields,
    id: 'char_blaise',
    name: 'Blaise Zabini',
    aliases: ['Blaise', 'Zabini'],
    expressions: { neutral: makeExpr('neutral', 'blob_blaise_neutral') },
  },
  {
    ...baseCharFields,
    id: 'char_draco',
    name: 'Draco Malfoy',
    aliases: ['Draco', 'Malfoy'],
    expressions: { neutral: makeExpr('neutral', 'blob_draco_neutral') },
  },
  {
    ...baseCharFields,
    id: 'char_pansy',
    name: 'Pansy Parkinson',
    aliases: ['Pansy'],
    expressions: { neutral: makeExpr('neutral', 'blob_pansy_neutral') },
  },
];

const backgrounds: BackgroundAsset[] = [
  {
    id: 'slytherin_common_room',
    name: 'Slytherin Common Room',
    blobId: 'bg_cr_blob',
    tags: ['common room', 'slytherin'],
    environment: 'indoor',
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/png',
    fileSize: 64,
    isShared: true,
    updatedAt: 1,
  },
  {
    id: 'stone_passage',
    name: 'Stone Passage',
    blobId: 'bg_passage_blob',
    tags: ['passage', 'corridor', 'dungeon'],
    environment: 'indoor',
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/png',
    fileSize: 64,
    isShared: true,
    updatedAt: 1,
  },
];

const commonRoomScene: SceneConfig = {
  id: 'scene_slytherin_cr',
  name: 'Slytherin Common Room',
  backgroundId: 'slytherin_common_room',
  characters: [],
  createdAt: 1,
  updatedAt: 1,
};

const passageScene: SceneConfig = {
  id: 'scene_stone_passage',
  name: 'Stone Passage',
  backgroundId: 'stone_passage',
  characters: [],
  createdAt: 1,
  updatedAt: 1,
};

// Type B asset WITH explicit location metadata
const commonRoomSofaTypeB: InteractionAsset = {
  id: 'inter_blaise_cr_sofa_b',
  name: 'Blaise and Fiona on the Common Room Sofa',
  type: 'full_scene',
  blobId: 'blob_cr_sofa',
  participantIds: ['char_fiona', 'char_blaise'],
  description:
    'Blaise Zabini and Fiona Lorenz sitting together on the dark leather sofa in the Slytherin Common Room, talking quietly beside the hearth.',
  location: 'Slytherin Common Room',
  bookId: book.id,
  triggerTags: [],
  enabled: true,
  createdAt: 1,
  updatedAt: 1,
};

// Type B asset WITHOUT explicit `location` field (setting only in name/description)
const commonRoomSofaTypeBNoLocationField: InteractionAsset = {
  ...commonRoomSofaTypeB,
  id: 'inter_blaise_cr_sofa_noloc_b',
  location: '',
};

// Type B asset WITHOUT even mentioning "Common Room" (only seated sofa posture)
const sofaOnlyTypeB: InteractionAsset = {
  id: 'inter_blaise_sofa_only_b',
  name: 'Quiet Talk on the Sofa',
  type: 'full_scene',
  blobId: 'blob_sofa_only',
  participantIds: ['char_fiona', 'char_blaise'],
  description: 'Blaise and Fiona sitting on a sofa together talking.',
  location: '',
  bookId: book.id,
  triggerTags: [],
  enabled: true,
  createdAt: 1,
  updatedAt: 1,
};

// Type A character_sprite asset (preserves background & non-participating bystanders)
const blaiseWhisperTypeA: InteractionAsset = {
  id: 'inter_blaise_whisper_a',
  name: 'Private Talk with Blaise (Type A)',
  type: 'character_sprite',
  blobId: 'blob_blaise_whisper_a',
  participantIds: ['char_fiona', 'char_blaise'],
  description: 'Fiona and Blaise speaking quietly together.',
  bookId: book.id,
  triggerTags: [],
  enabled: true,
  createdAt: 1,
  updatedAt: 1,
};

async function runTests() {
  let passed = 0;
  const runCase = async (name: string, fn: () => void | Promise<void>) => {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  const passageNarration =
    'Fiona walks through the quiet stone passage. Blaise follows her after she leaves the room and leans against the stone wall opposite her.';
  const passageDialogue = 'You did not have to leave so quickly.';

  // =========================================================================
  // 1. Exact reported scenario: Passage + walking/following/leaning against stone wall
  //    MUST reject Slytherin Common Room sofa Type B asset in ALL variants
  // =========================================================================
  await runCase('1a. Reported scenario (deterministic): Common Room sofa Type B rejected in Passage', () => {
    assert.equal(
      stripDepartedLocationPhrases('Blaise follows her after she leaves the Slytherin common room and leans against the stone wall.')
        .toLowerCase()
        .includes('common room'),
      false,
      'Departed room phrase must be stripped from current-location analysis'
    );

    const res = evaluateInteractionLifecycle({
      rawInteractionUpdate: null,
      availableInteractions: [commonRoomSofaTypeB],
      activeBook: book,
      allCharacters: characters,
      resolvedTurnCharacters: [
        { characterId: 'char_fiona', expression: 'neutral', position: 'left', isSpeaking: false },
        { characterId: 'char_blaise', expression: 'neutral', position: 'right', isSpeaking: true },
      ],
      playerCharacterProfile: playerProfile,
      currentScene: passageScene,
      narration: passageNarration,
      dialogue: passageDialogue,
      speaker: 'Blaise Zabini',
      speakerCharacterId: 'char_blaise',
      recentContextText:
        'Earlier inside the Slytherin Common Room, Fiona and Blaise sat on the sofa beside the emerald hearth talking.',
      resolvedBackgroundId: 'stone_passage',
      resolvedLocationName: 'Passage',
    });

    assert.equal(res.activeInteraction, null, 'Common Room sofa Type B MUST NOT activate in Passage');
    assert.ok(
      !res.decision.detectedAction?.includes('cuddling'),
      'Leaning against a stone wall must NOT falsely trigger cuddle_lean'
    );
    assert.equal(
      res.decision.candidateEvaluations?.[0]?.locationMatchOk,
      false,
      'Candidate diagnostic should flag location mismatch'
    );
  });

  await runCase('1b. Reported scenario (mistaken high-confidence AI proposal + stale currentScene): rejected', () => {
    const res = evaluateInteractionLifecycle({
      rawInteractionUpdate: {
        action: 'start',
        interactionId: commonRoomSofaTypeB.id,
        activeParticipantIds: ['char_fiona', 'char_blaise'],
        sceneInterpretation: 'Fiona and Blaise are talking after leaving the common room.',
        confidence: 'high',
        reason: 'Fiona and Blaise are interacting.',
      },
      availableInteractions: [commonRoomSofaTypeB],
      activeBook: book,
      allCharacters: characters,
      resolvedTurnCharacters: [
        { characterId: 'char_fiona', expression: 'neutral', position: 'left', isSpeaking: false },
        { characterId: 'char_blaise', expression: 'neutral', position: 'right', isSpeaking: true },
      ],
      playerCharacterProfile: playerProfile,
      // Even when currentScene still holds the stale pre-transition Common Room scene!
      currentScene: commonRoomScene,
      narration:
        'Fiona walks through a passage. Blaise follows her after she leaves the Slytherin common room and leans against the stone wall opposite her.',
      dialogue: passageDialogue,
      speaker: 'Blaise Zabini',
      speakerCharacterId: 'char_blaise',
      recentContextText: 'Fiona and Blaise were sitting on the sofa in the Slytherin Common Room.',
      resolvedBackgroundId: 'stone_passage',
      resolvedLocationName: 'Passage',
    });

    assert.equal(res.activeInteraction, null, 'Mistaken AI proposal for Common Room Type B must be rejected in Passage');
    assert.equal(res.decision.aiProposalAccepted, false);
    assert.ok(res.decision.aiProposalRejectionReason, 'Rejection reason should be recorded');
  });

  await runCase('1c. Reported scenario (Type B without explicit location field, setting only in description): rejected', () => {
    const res = evaluateInteractionLifecycle({
      rawInteractionUpdate: {
        action: 'start',
        interactionId: commonRoomSofaTypeBNoLocationField.id,
        activeParticipantIds: ['char_fiona', 'char_blaise'],
        sceneInterpretation: 'Blaise follows Fiona and speaks to her.',
        confidence: 'high',
        reason: 'Both characters are talking.',
      },
      availableInteractions: [commonRoomSofaTypeBNoLocationField],
      activeBook: book,
      allCharacters: characters,
      resolvedTurnCharacters: [
        { characterId: 'char_fiona', expression: 'neutral', position: 'left', isSpeaking: false },
        { characterId: 'char_blaise', expression: 'neutral', position: 'right', isSpeaking: true },
      ],
      playerCharacterProfile: playerProfile,
      currentScene: passageScene,
      narration: passageNarration,
      dialogue: passageDialogue,
      speaker: 'Blaise Zabini',
      speakerCharacterId: 'char_blaise',
      resolvedBackgroundId: 'stone_passage',
      resolvedLocationName: 'Passage',
    });

    assert.equal(
      res.activeInteraction,
      null,
      'Type B asset describing Slytherin Common Room sofa must be rejected in Passage even when interaction.location is blank'
    );
  });

  await runCase('1d. Reported scenario (Type B describing seated sofa only, no room name): rejected by visual situation guard', () => {
    const visualCheck = evaluateTypeBVisualSituationCompatibility({
      interaction: sofaOnlyTypeB,
      narration: passageNarration,
      currentLocationName: 'Passage',
      currentBackgroundId: 'stone_passage',
    });
    assert.equal(visualCheck.compatible, false, 'Seated sofa Type B must conflict with walking through passage / leaning against stone wall');

    const res = evaluateInteractionLifecycle({
      rawInteractionUpdate: {
        action: 'start',
        interactionId: sofaOnlyTypeB.id,
        activeParticipantIds: ['char_fiona', 'char_blaise'],
        sceneInterpretation: 'Fiona and Blaise are talking in the passage.',
        confidence: 'high',
        reason: 'They are talking.',
      },
      availableInteractions: [sofaOnlyTypeB],
      activeBook: book,
      allCharacters: characters,
      resolvedTurnCharacters: [
        { characterId: 'char_fiona', expression: 'neutral', position: 'left', isSpeaking: false },
        { characterId: 'char_blaise', expression: 'neutral', position: 'right', isSpeaking: true },
      ],
      playerCharacterProfile: playerProfile,
      currentScene: passageScene,
      narration: passageNarration,
      dialogue: passageDialogue,
      speaker: 'Blaise Zabini',
      speakerCharacterId: 'char_blaise',
      resolvedBackgroundId: 'stone_passage',
      resolvedLocationName: 'Passage',
    });

    assert.equal(
      res.activeInteraction,
      null,
      'Seated sofa Type B must be rejected when beat depicts walking in passage & leaning against stone wall'
    );
  });

  // =========================================================================
  // 2. Matching Type B asset at its matching location -> Accepted & replaces scene
  // =========================================================================
  await runCase('2. Correct Type B asset activates when location, participants, and situation genuinely match', () => {
    const res = evaluateInteractionLifecycle({
      rawInteractionUpdate: null,
      availableInteractions: [commonRoomSofaTypeB],
      activeBook: book,
      allCharacters: characters,
      resolvedTurnCharacters: [
        { characterId: 'char_fiona', expression: 'neutral', position: 'left', isSpeaking: false },
        { characterId: 'char_blaise', expression: 'neutral', position: 'right', isSpeaking: true },
      ],
      playerCharacterProfile: playerProfile,
      currentScene: commonRoomScene,
      narration:
        'You and Blaise sit side by side on the dark leather sofa in the Slytherin Common Room, talking quietly beside the hearth.',
      dialogue: 'Tell me what happened with Draco.',
      speaker: 'Blaise Zabini',
      speakerCharacterId: 'char_blaise',
      resolvedBackgroundId: 'slytherin_common_room',
      resolvedLocationName: 'Slytherin Common Room',
    });

    assert.equal(res.activeInteraction?.interactionId, commonRoomSofaTypeB.id);
    assert.equal(res.activeInteraction?.interactionType, 'full_scene');
    assert.equal(res.decision.action, 'start');
  });

  // =========================================================================
  // 3. Type B asset with incorrect participants -> Rejected
  // =========================================================================
  await runCase('3. Type B asset with wrong participants (3rd active participant or mentioned-only partner) is rejected', () => {
    // 3 active participants
    const trioRes = evaluateInteractionLifecycle({
      rawInteractionUpdate: {
        action: 'start',
        interactionId: commonRoomSofaTypeB.id,
        activeParticipantIds: ['char_fiona', 'char_blaise'],
        confidence: 'high',
        reason: 'Sitting on the sofa.',
      },
      availableInteractions: [commonRoomSofaTypeB],
      activeBook: book,
      allCharacters: characters,
      resolvedTurnCharacters: [
        { characterId: 'char_fiona', expression: 'neutral', position: 'left', isSpeaking: false },
        { characterId: 'char_blaise', expression: 'neutral', position: 'right', isSpeaking: false },
        { characterId: 'char_pansy', expression: 'neutral', position: 'center', isSpeaking: true },
      ],
      playerCharacterProfile: playerProfile,
      currentScene: commonRoomScene,
      narration: 'You, Blaise, and Pansy sit together on the sofa in the Slytherin Common Room, talking over the news.',
      dialogue: 'Everyone already heard about it.',
      speaker: 'Pansy Parkinson',
      speakerCharacterId: 'char_pansy',
      resolvedBackgroundId: 'slytherin_common_room',
      resolvedLocationName: 'Slytherin Common Room',
    });
    assert.equal(trioRes.activeInteraction, null, '2-person Type B must reject when 3rd character actively participates');

    // Mentioned-only partner
    const mentionedRes = evaluateInteractionLifecycle({
      rawInteractionUpdate: null,
      availableInteractions: [commonRoomSofaTypeB],
      activeBook: book,
      allCharacters: characters,
      resolvedTurnCharacters: [
        { characterId: 'char_fiona', expression: 'neutral', position: 'left', isSpeaking: false },
        { characterId: 'char_draco', expression: 'neutral', position: 'right', isSpeaking: true },
      ],
      playerCharacterProfile: playerProfile,
      currentScene: commonRoomScene,
      narration: 'Draco sits across the Slytherin Common Room sofa from you while you discuss Blaise.',
      dialogue: 'Have you spoken with Blaise tonight?',
      speaker: 'Draco Malfoy',
      speakerCharacterId: 'char_draco',
      resolvedBackgroundId: 'slytherin_common_room',
      resolvedLocationName: 'Slytherin Common Room',
    });
    assert.equal(mentionedRes.activeInteraction, null, 'Mentioned-only Blaise must NOT activate Blaise Type B asset');
  });

  // =========================================================================
  // 4. Physical location transition: Common Room (Type B active) -> Passage
  //    MUST immediately end Common Room Type B and restore normal scene composition!
  //    (Tests both single-segment Turn transition AND multi-segment Turn transition,
  //     AND returning to the Common Room later!)
  // =========================================================================
  await runCase('4a. Transition from Common Room to Passage clears Common Room Type B and restores normal stage', () => {
    // Turn 1: Start in Common Room on sofa
    const turn1CommonRoom = AiOrchestrator.resolveAndSanitizeTurn(
      {
        backgroundId: 'slytherin_common_room',
        locationName: 'Slytherin Common Room',
        sceneUpdate: {
          transition: false,
          location: 'Slytherin Common Room',
          locationId: 'slytherin_common_room',
          reason: 'within_same_location',
        },
        characters: [
          { characterId: 'char_fiona', characterName: 'Fiona Lorenz', expression: 'neutral', position: 'left', isSpeaking: false },
          { characterId: 'char_blaise', characterName: 'Blaise Zabini', expression: 'neutral', position: 'right', isSpeaking: true },
        ],
        narration:
          'You and Blaise sit together on the dark leather sofa in the Slytherin Common Room, talking quietly beside the hearth.',
        dialogue: [{ speaker: 'Blaise Zabini', text: 'Are you alright after what Draco said?' }],
      },
      backgrounds,
      characters,
      commonRoomScene,
      playerProfile,
      book,
      { interactions: [commonRoomSofaTypeB], turnId: 'turn_cr_1' }
    );

    assert.equal(
      turn1CommonRoom.activeInteraction?.interactionId,
      commonRoomSofaTypeB.id,
      'Turn 1 in Common Room should activate Common Room sofa Type B'
    );

    // Turn 2: Leave Common Room -> Passage (even if AI mistakenly sends action: "continue"!)
    const turn2Passage = AiOrchestrator.resolveAndSanitizeTurn(
      {
        backgroundId: 'stone_passage',
        locationName: 'Stone Passage',
        sceneUpdate: {
          transition: true,
          location: 'Stone Passage',
          previousLocation: 'Slytherin Common Room',
          locationId: 'stone_passage',
          reason: 'physical_arrival',
        },
        characters: [
          { characterId: 'char_fiona', characterName: 'Fiona Lorenz', expression: 'neutral', position: 'left', isSpeaking: false },
          { characterId: 'char_blaise', characterName: 'Blaise Zabini', expression: 'neutral', position: 'right', isSpeaking: true },
        ],
        interactionUpdate: {
          action: 'continue',
          interactionId: commonRoomSofaTypeB.id,
          activeParticipantIds: ['char_fiona', 'char_blaise'],
          confidence: 'high',
          reason: 'Fiona and Blaise are still talking.',
        },
        narration: passageNarration,
        dialogue: [{ speaker: 'Blaise Zabini', text: passageDialogue }],
      },
      backgrounds,
      characters,
      commonRoomScene,
      playerProfile,
      book,
      {
        interactions: [commonRoomSofaTypeB],
        previousTurn: turn1CommonRoom,
        activeInteraction: turn1CommonRoom.activeInteraction,
        turnId: 'turn_passage_2',
      }
    );

    assert.equal(
      turn2Passage.activeInteraction,
      null,
      'Leaving Common Room into Passage MUST immediately end Common Room Type B (never retain as fallback!)'
    );
    assert.equal(
      turn2Passage.backgroundId,
      'stone_passage',
      'Passage backgroundId must NOT be overwritten by previousSceneState (Common Room)'
    );
    assert.equal(turn2Passage.interactionDecision?.action, 'end');

    // Stage director must render normal scene composition (background + individual character sprites)
    const passageStage = directStoryPlayStage({
      turn: turn2Passage,
      authoritativeScene: passageScene,
      allCharacters: characters,
      activeBook: book,
      playerCharacterProfile: playerProfile,
      isConversationStage: true,
      hasSpokenDialogue: true,
      effectiveSpeaker: 'Blaise Zabini',
      effectiveDialogue: passageDialogue,
      effectiveNarration: passageNarration,
      activeInteraction: turn2Passage.activeInteraction,
      allInteractions: [commonRoomSofaTypeB],
    });
    assert.equal(passageStage.activeInteractionRender, null, 'No Type B full scene should render in Passage');
    assert.ok(
      passageStage.renderedCharacters.some((c) => c.characterId === 'char_blaise'),
      'Normal individual character sprites must render in Passage when no Type B matches'
    );

    // Turn 3: Return to Slytherin Common Room later -> Common Room Type B can activate again cleanly!
    const turn3ReturnCR = AiOrchestrator.resolveAndSanitizeTurn(
      {
        backgroundId: 'slytherin_common_room',
        locationName: 'Slytherin Common Room',
        sceneUpdate: {
          transition: true,
          location: 'Slytherin Common Room',
          previousLocation: 'Stone Passage',
          locationId: 'slytherin_common_room',
          reason: 'physical_arrival',
        },
        characters: [
          { characterId: 'char_fiona', characterName: 'Fiona Lorenz', expression: 'neutral', position: 'left', isSpeaking: false },
          { characterId: 'char_blaise', characterName: 'Blaise Zabini', expression: 'neutral', position: 'right', isSpeaking: true },
        ],
        narration:
          'You and Blaise step back into the Slytherin Common Room and sit on the sofa by the fire, talking quietly.',
        dialogue: [{ speaker: 'Blaise Zabini', text: 'Much warmer in here.' }],
      },
      backgrounds,
      characters,
      passageScene,
      playerProfile,
      book,
      {
        interactions: [commonRoomSofaTypeB],
        previousTurn: turn2Passage,
        activeInteraction: turn2Passage.activeInteraction,
        turnId: 'turn_cr_return_3',
      }
    );
    assert.equal(
      turn3ReturnCR.activeInteraction?.interactionId,
      commonRoomSofaTypeB.id,
      'Returning to Slytherin Common Room and sitting on the sofa should allow Common Room Type B to activate again'
    );
  });

  await runCase('4b. Multi-segment turn transitioning from Common Room to Passage ends Type B on the exact Passage segment', () => {
    const prevCommonRoomActive: ActiveInteractionState = {
      interactionId: commonRoomSofaTypeB.id,
      interactionName: commonRoomSofaTypeB.name,
      interactionType: 'full_scene',
      participantIds: ['char_fiona', 'char_blaise'],
      lifecycleState: 'active',
      previousSceneState: {
        sceneId: 'scene_slytherin_cr',
        backgroundId: 'slytherin_common_room',
        locationName: 'Slytherin Common Room',
        characters: [
          { characterId: 'char_fiona', expression: 'neutral', position: 'left', isSpeaking: false },
          { characterId: 'char_blaise', expression: 'neutral', position: 'right', isSpeaking: true },
        ],
      },
    };

    const multiSegResult = evaluateTurnInteractionLifecycle({
      rawInteractionUpdate: null,
      availableInteractions: [commonRoomSofaTypeB],
      activeBook: book,
      allCharacters: characters,
      resolvedTurnCharacters: [
        { characterId: 'char_fiona', expression: 'neutral', position: 'left', isSpeaking: false },
        { characterId: 'char_blaise', expression: 'neutral', position: 'right', isSpeaking: true },
      ],
      playerCharacterProfile: playerProfile,
      currentScene: commonRoomScene,
      previousTurn: {
        sceneId: 'scene_slytherin_cr',
        backgroundId: 'slytherin_common_room',
        locationName: 'Slytherin Common Room',
        characters: [],
        speaker: 'Blaise Zabini',
        dialogue: 'Stay a moment.',
        activeInteraction: prevCommonRoomActive,
      },
      segments: [
        {
          narration: 'Blaise glances across the hearth, keeping his voice low.',
          speaker: 'Blaise Zabini',
          characterId: 'char_blaise',
          text: 'Wait before you go.',
          backgroundId: 'slytherin_common_room',
          locationName: 'Slytherin Common Room',
        },
        {
          narration: passageNarration,
          speaker: 'Blaise Zabini',
          characterId: 'char_blaise',
          text: passageDialogue,
          backgroundId: 'stone_passage',
          locationName: 'Stone Passage',
        },
        {
          narration: 'He watches her silently in the torchlit stone corridor.',
          speaker: 'Fiona Lorenz',
          characterId: 'char_fiona',
          text: 'I just needed air.',
          backgroundId: 'stone_passage',
          locationName: 'Stone Passage',
        },
      ],
      resolvedBackgroundId: 'stone_passage',
      resolvedLocationName: 'Stone Passage',
      sceneTransition: true,
      sceneTransitionReason: 'physical_arrival',
    });

    assert.equal(
      multiSegResult.segmentActiveInteractions[0]?.interactionId,
      commonRoomSofaTypeB.id,
      'Segment 0 still in Common Room may keep Common Room Type B'
    );
    assert.equal(
      multiSegResult.segmentActiveInteractions[1],
      null,
      'Segment 1 in Stone Passage MUST clear Common Room Type B immediately (not wait until last segment!)'
    );
    assert.equal(
      multiSegResult.segmentActiveInteractions[2],
      null,
      'Segment 2 in Stone Passage MUST remain cleared'
    );
    assert.equal(multiSegResult.activeInteraction, null);
  });

  // =========================================================================
  // 5. Type A vs Type B stage composition distinctions preserved
  // =========================================================================
  await runCase('5. Type A preserves background & non-participating bystanders while Type B replaces entire scene', () => {
    const passageTurn: StoryTurn = {
      sceneId: 'scene_stone_passage',
      backgroundId: 'stone_passage',
      locationName: 'Stone Passage',
      characters: [
        { characterId: 'char_fiona', expression: 'neutral', position: 'left', isSpeaking: false },
        { characterId: 'char_blaise', expression: 'neutral', position: 'right', isSpeaking: true },
        { characterId: 'char_pansy', expression: 'neutral', position: 'right', isSpeaking: false },
      ],
      speaker: 'Blaise Zabini',
      dialogue: 'Keep your voice down.',
      narration: 'You and Blaise whisper together in the passage while Pansy waits further down the corridor.',
      choices: [],
    };

    const typeAActive: ActiveInteractionState = {
      interactionId: blaiseWhisperTypeA.id,
      interactionName: blaiseWhisperTypeA.name,
      interactionType: 'character_sprite',
      participantIds: ['char_fiona', 'char_blaise'],
      lifecycleState: 'active',
    };

    const typeAStage = directStoryPlayStage({
      turn: passageTurn,
      authoritativeScene: passageScene,
      allCharacters: characters,
      activeBook: book,
      playerCharacterProfile: playerProfile,
      isConversationStage: true,
      hasSpokenDialogue: true,
      effectiveSpeaker: 'Blaise Zabini',
      effectiveDialogue: passageTurn.dialogue,
      effectiveNarration: passageTurn.narration || '',
      activeInteraction: typeAActive,
      allInteractions: [blaiseWhisperTypeA, commonRoomSofaTypeB],
    });
    assert.equal(typeAStage.activeInteractionRender?.mode, 'character_sprite');
    assert.ok(
      typeAStage.renderedCharacters.some((c) => c.characterId === 'char_pansy'),
      'Type A must preserve non-participating bystander Pansy'
    );
    assert.ok(
      typeAStage.renderedCharacters.every((c) => c.characterId !== 'char_fiona' && c.characterId !== 'char_blaise'),
      'Type A must replace participating sprites Fiona & Blaise'
    );
  });

  // =========================================================================
  // 6. Runtime override guard, manual overrides, Detect Again, & stale async protection
  // =========================================================================
  await runCase('6. Runtime guard blocks stale auto Type B across locations while respecting scene-scoped manual overrides', () => {
    memoryStorage.clear();

    const staleAutoCommonRoomTypeB: ActiveInteractionState = {
      interactionId: commonRoomSofaTypeB.id,
      interactionName: commonRoomSofaTypeB.name,
      interactionType: 'full_scene',
      participantIds: ['char_fiona', 'char_blaise'],
      lifecycleState: 'active',
    };

    // Stale automatic Type B carried onto a turn whose authoritative location is now Passage -> blocked!
    const runtimeGuarded = resolveEffectiveInteractionWithOverride({
      override: null,
      autoActiveInteraction: staleAutoCommonRoomTypeB,
      allInteractions: [commonRoomSofaTypeB],
      currentBookId: book.id,
      currentStoryId: 'story_type_b_1',
      currentTurnId: 'turn_passage_jump',
      currentSegmentIndex: 0,
      currentSceneId: 'scene_stone_passage',
      currentSceneName: 'Stone Passage',
      currentBackgroundId: 'stone_passage',
      currentLocationName: 'Passage',
      currentNarration: passageNarration,
    });
    assert.equal(
      runtimeGuarded.activeInteraction,
      null,
      'Runtime override resolver must suppress incompatible automatic Type B asset after authoritative location change'
    );
    assert.equal(runtimeGuarded.selectionSource, 'none');

    // Manual override selected in Common Room persists in Common Room, and releases on transition to Passage
    const manualOv = createManualAssetOverride({
      bookId: book.id,
      storyId: 'story_type_b_1',
      interaction: commonRoomSofaTypeB,
      sceneId: 'scene_slytherin_cr',
      backgroundId: 'slytherin_common_room',
      locationName: 'Slytherin Common Room',
      revision: 2,
    });
    saveManualInteractionOverride(manualOv);

    const sameSceneManual = resolveEffectiveInteractionWithOverride({
      override: manualOv,
      autoActiveInteraction: null,
      allInteractions: [commonRoomSofaTypeB],
      currentBookId: book.id,
      currentStoryId: 'story_type_b_1',
      currentTurnId: 'turn_cr_manual',
      currentSegmentIndex: 0,
      currentSceneId: 'scene_slytherin_cr',
      currentBackgroundId: 'slytherin_common_room',
      currentLocationName: 'Slytherin Common Room',
    });
    assert.equal(sameSceneManual.activeInteraction?.interactionId, commonRoomSofaTypeB.id);
    assert.equal(sameSceneManual.selectionSource, 'manual_override');

    const movedToPassage = resolveEffectiveInteractionWithOverride({
      override: manualOv,
      autoActiveInteraction: staleAutoCommonRoomTypeB,
      allInteractions: [commonRoomSofaTypeB],
      currentBookId: book.id,
      currentStoryId: 'story_type_b_1',
      currentTurnId: 'turn_passage_after_manual',
      currentSegmentIndex: 0,
      currentSceneId: 'scene_stone_passage',
      currentBackgroundId: 'stone_passage',
      currentLocationName: 'Passage',
      currentNarration: passageNarration,
      sceneTransition: true,
      sceneTransitionReason: 'physical_arrival',
    });
    assert.equal(movedToPassage.overrideActive, false, 'Manual override must release when leaving Common Room for Passage');
    assert.ok(movedToPassage.releasedOverride, 'Released override should be reported for cleanup');
    assert.equal(
      movedToPassage.activeInteraction,
      null,
      'After releasing manual override on Common Room -> Passage transition, stale Common Room Type B must NOT render'
    );

    // Suppression override ("No interaction asset") + Disable Override
    const suppressOv = createManualSuppressionOverride({
      bookId: book.id,
      storyId: 'story_type_b_1',
      sceneId: 'scene_slytherin_cr',
      backgroundId: 'slytherin_common_room',
      locationName: 'Slytherin Common Room',
      revision: 3,
    });
    saveManualInteractionOverride(suppressOv);
    const suppressed = resolveEffectiveInteractionWithOverride({
      override: suppressOv,
      autoActiveInteraction: staleAutoCommonRoomTypeB,
      allInteractions: [commonRoomSofaTypeB],
      currentBookId: book.id,
      currentStoryId: 'story_type_b_1',
      currentTurnId: 'turn_cr_suppress',
      currentSegmentIndex: 0,
      currentSceneId: 'scene_slytherin_cr',
      currentBackgroundId: 'slytherin_common_room',
      currentLocationName: 'Slytherin Common Room',
    });
    assert.equal(suppressed.activeInteraction, null);
    assert.equal(suppressed.selectionSource, 'manual_suppressed');

    clearManualInteractionOverride(book.id, 'story_type_b_1');

    // Stale async response protection
    const revAtStart = 5;
    const revAfterLocationChange = 6;
    assert.equal(isStaleAsyncInteractionUpdate(revAtStart, revAfterLocationChange), true);
    assert.equal(isStaleAsyncInteractionUpdate(revAfterLocationChange, revAfterLocationChange), false);
  });

  // =========================================================================
  // 7. Detect Again + Prompt Strictness (Gemini & DeepSeek)
  // =========================================================================
  await runCase('7. Detect Again rejects mistaken Common Room sofa Type B proposal in Passage (Gemini & DeepSeek)', async () => {
    const passageTurn: StoryTurn = {
      sceneId: 'scene_stone_passage',
      backgroundId: 'stone_passage',
      locationName: 'Stone Passage',
      authoritativeLocation: {
        locationId: 'stone_passage',
        locationName: 'Passage',
        physicalLocationName: 'Passage',
        backgroundId: 'stone_passage',
        source: 'automatic_transition',
        overrideActive: false,
        version: 2,
        updatedAt: 2,
      },
      characters: [
        { characterId: 'char_fiona', expression: 'neutral', position: 'left', isSpeaking: false },
        { characterId: 'char_blaise', expression: 'neutral', position: 'right', isSpeaking: true },
      ],
      speaker: 'Blaise Zabini',
      dialogue: passageDialogue,
      narration: passageNarration,
      choices: [],
    };

    const mockFetchMistakenAi: typeof fetch = (async (_url: any, init: any) => {
      const parsed = JSON.parse(String(init?.body || '{}'));
      assert.equal(parsed.currentLocationName, 'Passage', 'Detect Again must send authoritative location name');
      return new Response(
        JSON.stringify({
          provider: parsed.provider,
          model: parsed.model,
          proposal: {
            action: 'start',
            interactionId: commonRoomSofaTypeB.id,
            activeParticipantIds: ['char_fiona', 'char_blaise'],
            sceneInterpretation: 'Blaise talks with Fiona.',
            confidence: 'high',
            reason: 'Mistakenly picked Common Room sofa asset.',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as any;

    const configs: AiProviderConfig[] = [
      {
        provider: 'gemini',
        deepseekApiKey: '',
        deepseekBaseUrl: 'https://api.deepseek.com',
        deepseekModel: 'deepseek-chat',
      },
      {
        provider: 'deepseek',
        deepseekApiKey: 'sk-test',
        deepseekBaseUrl: 'https://api.deepseek.com',
        deepseekModel: 'deepseek-chat',
      },
    ];

    for (const aiConfig of configs) {
      const redetectRes = await AiOrchestrator.redetectInteractionForCurrentScene({
        aiConfig,
        interactions: [commonRoomSofaTypeB],
        characters,
        activeBook: book,
        playerCharacterProfile: playerProfile,
        currentScene: commonRoomScene, // even if stale scene passed!
        currentTurn: passageTurn,
        fetchImpl: mockFetchMistakenAi,
      });
      assert.equal(
        redetectRes.activeInteraction,
        null,
        `Detect Again (${aiConfig.provider}) must reject mistaken Common Room sofa Type B proposal in Passage`
      );
      assert.equal(redetectRes.decision.aiProposalAccepted, false);
    }

    // Verify prompt builders include Type B strictness guidance
    const serialized = serializeInteractionsForPrompt({
      interactions: [commonRoomSofaTypeB],
      characters,
      activeBook: book,
      playerCharacterProfile: playerProfile,
    });
    const genPrompt = buildInteractionPromptSection({ registeredInteractions: serialized });
    assert.ok(
      genPrompt.rulesSection.includes('TYPE B (full_scene) STRICT SCENE-WIDE MATCHING RULE'),
      'Generation prompt must enforce Type B strictness'
    );
    const redetectPrompt = buildInteractionRedetectPrompt({
      registeredInteractions: serialized,
      characters: characters.map((c) => ({ id: c.id, name: c.name, isProtagonist: c.id === 'char_fiona' })),
      currentLocationName: 'Passage',
      currentNarration: passageNarration,
      currentDialogue: passageDialogue,
    });
    assert.ok(
      redetectPrompt.systemInstruction.includes('TYPE B ("full_scene") STRICTNESS'),
      'Detect Again prompt must enforce Type B strictness'
    );

    // Direct helper check
    const directCompat = evaluateAssetLocationCompatibility({
      interaction: commonRoomSofaTypeB,
      currentLocationName: 'Passage',
      currentBackgroundId: 'stone_passage',
      currentSceneName: 'Slytherin Common Room',
      activeText: passageNarration,
    });
    assert.equal(directCompat.compatible, false);
  });

  console.log(`\n✅ ALL ${passed} TYPE B FULL-SCENE INTERACTION MATCHING REGRESSION TESTS PASSED!`);
}

runTests().catch((err) => {
  console.error('❌ TYPE B REGRESSION TEST FAILURE:', err);
  process.exit(1);
});
