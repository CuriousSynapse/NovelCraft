import assert from 'node:assert/strict';
import {
  ActiveInteractionState,
  AiProviderConfig,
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
  evaluateInteractionLifecycle,
  evaluateTurnInteractionLifecycle,
  extractInteractionParticipantsForBeat,
  serializeInteractionsForPrompt,
} from '../src/services/interactionDetectionService';
import {
  clearManualInteractionOverride,
  createManualAssetOverride,
  createManualSuppressionOverride,
  isStaleAsyncInteractionUpdate,
  loadManualInteractionOverride,
  resolveEffectiveInteractionWithOverride,
  saveManualInteractionOverride,
  shouldReleaseManualOverrideForScene,
} from '../src/services/interactionOverrideService';
import { directStoryPlayStage } from '../src/services/storyStageDirector';
import { AiOrchestrator } from '../src/services/aiOrchestrator';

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
  id: 'book_hogwarts',
  title: 'Hogwarts Chronicles',
  description: 'A Hogwarts interactive novel',
  genre: 'Fantasy',
  universe: 'Hogwarts',
  status: 'in_progress',
  createdAt: 1,
  updatedAt: 1,
  lastPlayedAt: 1,
  activeStoryId: 'story_1',
  characterIds: ['char_fiona', 'char_draco', 'char_blaise', 'char_pansy', 'char_theo', 'char_snape'],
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
  bookId: 'book_hogwarts',
};

const characters: CharacterAsset[] = [
  {
    ...baseCharFields,
    id: 'char_fiona',
    name: 'Fiona Lorenz',
    role: 'protagonist',
    aliases: ['Fiona', 'Protagonist', 'Player'],
    expressions: {
      neutral: makeExpr('neutral', 'blob_fiona_neutral'),
      happy: makeExpr('happy', 'blob_fiona_happy'),
    },
  },
  {
    ...baseCharFields,
    id: 'char_draco',
    name: 'Draco Malfoy',
    aliases: ['Draco', 'Malfoy'],
    expressions: {
      neutral: makeExpr('neutral', 'blob_draco_neutral'),
      soft: makeExpr('soft', 'blob_draco_soft'),
    },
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
    id: 'char_pansy',
    name: 'Pansy Parkinson',
    aliases: ['Pansy'],
    expressions: { neutral: makeExpr('neutral', 'blob_pansy_neutral') },
  },
  {
    ...baseCharFields,
    id: 'char_theo',
    name: 'Theodore Nott',
    aliases: ['Theo', 'Theodore'],
    expressions: { neutral: makeExpr('neutral', 'blob_theo_neutral') },
  },
  {
    ...baseCharFields,
    id: 'char_snape',
    name: 'Severus Snape',
    aliases: ['Snape', 'Professor Snape'],
    expressions: { neutral: makeExpr('neutral', 'blob_snape_neutral') },
  },
];

const dracoLakeAsset: InteractionAsset = {
  id: 'inter_draco_lake',
  name: 'Draco and Fiona at the Black Lake',
  type: 'full_scene',
  blobId: 'blob_inter_draco_lake',
  participantIds: ['char_fiona', 'char_draco'],
  description: 'Draco Malfoy and Fiona Lorenz spending quiet time together beside the Black Lake.',
  location: 'Black Lake',
  bookId: 'book_hogwarts',
  triggerTags: [],
  enabled: true,
  createdAt: 1,
  updatedAt: 1,
};

const blaiseTalkAsset: InteractionAsset = {
  id: 'inter_blaise_talk',
  name: 'Conversation with Blaise',
  type: 'character_sprite',
  blobId: 'blob_inter_blaise_talk',
  participantIds: ['char_fiona', 'char_blaise'],
  description: 'Fiona Lorenz and Blaise Zabini having a private conversation together.',
  bookId: 'book_hogwarts',
  triggerTags: [],
  enabled: true,
  createdAt: 1,
  updatedAt: 1,
};

const trioStudyAsset: InteractionAsset = {
  id: 'inter_trio_study',
  name: 'Library Study Trio',
  type: 'character_sprite',
  blobId: 'blob_inter_trio_study',
  participantIds: ['char_fiona', 'char_draco', 'char_pansy'],
  description: 'Fiona, Draco, and Pansy huddled together studying notes at a table.',
  location: 'Hogwarts Library',
  bookId: 'book_hogwarts',
  triggerTags: [],
  enabled: true,
  createdAt: 1,
  updatedAt: 1,
};

const quartetTableAsset: InteractionAsset = {
  id: 'inter_quartet_toast',
  name: 'Slytherin Quartet Toast',
  type: 'character_sprite',
  blobId: 'blob_inter_quartet_toast',
  participantIds: ['char_fiona', 'char_draco', 'char_pansy', 'char_theo'],
  description: 'Fiona, Draco, Pansy, and Theo raising goblets together in celebration.',
  location: 'Slytherin Common Room',
  bookId: 'book_hogwarts',
  triggerTags: [],
  enabled: true,
  createdAt: 1,
  updatedAt: 1,
};

const libraryScene: SceneConfig = {
  id: 'scene_library',
  name: 'Hogwarts Library',
  backgroundId: 'bg_library',
  characters: [],
  createdAt: 1,
  updatedAt: 1,
};

const blackLakeScene: SceneConfig = {
  id: 'scene_black_lake',
  name: 'Black Lake',
  backgroundId: 'bg_black_lake',
  characters: [],
  createdAt: 1,
  updatedAt: 1,
};

const commonRoomScene: SceneConfig = {
  id: 'scene_common_room',
  name: 'Slytherin Common Room',
  backgroundId: 'bg_common_room',
  characters: [],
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

  // =========================================================================
  // 1. Test A (Reported Problem 1): "Me and Draco at the Black Lake."
  //    AI Direction establishes the scene; narrative uses natural wording
  //    without repeating exact AI Direction text.
  // =========================================================================
  await runCase('Test A1: Draco at Black Lake with holistic AI proposal + natural shoreline prose', () => {
    const res = evaluateInteractionLifecycle({
      rawInteractionUpdate: {
        action: 'start',
        interactionId: 'inter_draco_lake',
        participants: ['char_fiona', 'char_draco'],
        activeParticipantIds: ['char_fiona', 'char_draco'],
        sceneInterpretation: 'Fiona and Draco are sitting together by the water at the Black Lake.',
        locationAssessment: 'Black Lake shoreline',
        confidence: 'high',
        reason: 'Current beat establishes Fiona and Draco together beside the water.',
      },
      availableInteractions: [dracoLakeAsset, blaiseTalkAsset],
      activeBook: book,
      allCharacters: characters,
      resolvedTurnCharacters: [
        { characterId: 'char_fiona', expression: 'neutral', position: 'left', isSpeaking: false },
        { characterId: 'char_draco', expression: 'soft', position: 'right', isSpeaking: true },
      ],
      playerCharacterProfile: playerProfile,
      currentScene: blackLakeScene,
      narration:
        'A cool breeze ripples across the dark water as Draco slows his pace beside you along the mossy shore, glancing out over the surface.',
      dialogue: 'You always come down to the water when you want to think, Lorenz.',
      speaker: 'Draco Malfoy',
      speakerCharacterId: 'char_draco',
      aiDirectionText: 'Me and Draco at the Black Lake.',
      resolvedBackgroundId: 'bg_black_lake',
      resolvedLocationName: 'Black Lake',
    });

    assert.ok(res.activeInteraction, 'Expected Draco & Black Lake interaction to activate');
    assert.equal(res.activeInteraction?.interactionId, 'inter_draco_lake');
    assert.equal(res.decision.action, 'start');
    assert.equal(res.decision.aiConfidence, 'high');
    assert.ok(res.decision.aiDirectionConsidered?.includes('Black Lake'));
  });

  await runCase('Test A2: Draco at Black Lake activates even when AI omits interactionUpdate (contextual holistic match)', () => {
    const res = evaluateInteractionLifecycle({
      rawInteractionUpdate: null,
      availableInteractions: [dracoLakeAsset, blaiseTalkAsset],
      activeBook: book,
      allCharacters: characters,
      resolvedTurnCharacters: [
        { characterId: 'char_fiona', expression: 'neutral', position: 'left', isSpeaking: false },
        { characterId: 'char_draco', expression: 'neutral', position: 'right', isSpeaking: true },
      ],
      playerCharacterProfile: playerProfile,
      currentScene: blackLakeScene,
      narration:
        'You and Draco sit side by side along the quiet bank, watching mist drift over the dark water while talking quietly.',
      dialogue: 'At least nobody bothers us out here by the shore.',
      speaker: 'Draco Malfoy',
      speakerCharacterId: 'char_draco',
      aiDirectionText: 'Me and Draco at the Black Lake.',
      resolvedBackgroundId: 'bg_black_lake',
      resolvedLocationName: 'Black Lake',
    });

    assert.ok(res.activeInteraction, 'Expected holistic fallback to activate Draco & Black Lake');
    assert.equal(res.activeInteraction?.interactionId, 'inter_draco_lake');
  });

  // =========================================================================
  // 2. Test B (Reported Problem 2): Mentioning an earlier conversation with
  //    Blaise while only Draco & Fiona are physically present MUST NOT
  //    activate the Blaise interaction.
  // =========================================================================
  await runCase('Test B1: Mentioned-only Blaise conversation does NOT activate Blaise asset (automatic)', () => {
    const extraction = extractInteractionParticipantsForBeat({
      narration:
        'Draco leans against the stone wall beside you. You recall your earlier conversation with Blaise about the prefect meeting.',
      dialogue: 'What did Blaise tell you yesterday when you spoke with him?',
      speaker: 'Draco Malfoy',
      speakerCharacterId: 'char_draco',
      allCharacters: characters,
      resolvedTurnCharacters: [
        { characterId: 'char_fiona', expression: 'neutral', position: 'left', isSpeaking: false },
        { characterId: 'char_draco', expression: 'neutral', position: 'right', isSpeaking: true },
      ],
      protagonistChar: characters[0],
      playerProfile,
    });

    assert.ok(extraction.activeParticipantKeys.has('char_draco'), 'Draco should be active');
    assert.ok(!extraction.activeParticipantKeys.has('char_blaise'), 'Blaise must NOT be an active participant');
    assert.ok(
      extraction.mentionedOnlyKeys.has('char_blaise'),
      'Blaise should be classified as mentioned-only'
    );

    const res = evaluateInteractionLifecycle({
      rawInteractionUpdate: null,
      availableInteractions: [blaiseTalkAsset],
      activeBook: book,
      allCharacters: characters,
      resolvedTurnCharacters: [
        { characterId: 'char_fiona', expression: 'neutral', position: 'left', isSpeaking: false },
        { characterId: 'char_draco', expression: 'neutral', position: 'right', isSpeaking: true },
      ],
      playerCharacterProfile: playerProfile,
      currentScene: commonRoomScene,
      narration:
        'Draco leans against the stone wall beside you. You think back to the earlier conversation between you and Blaise.',
      dialogue: 'Did Blaise actually say that to you yesterday?',
      speaker: 'Draco Malfoy',
      speakerCharacterId: 'char_draco',
      resolvedBackgroundId: 'bg_common_room',
      resolvedLocationName: 'Slytherin Common Room',
    });

    assert.equal(res.activeInteraction, null, 'Blaise asset must NOT activate when Blaise is only mentioned');
    assert.ok(res.decision.mentionedCharacterIds?.includes('char_blaise'));
  });

  await runCase('Test B2: Even a mistaken AI proposal for mentioned-only Blaise is rejected by validation', () => {
    const res = evaluateInteractionLifecycle({
      rawInteractionUpdate: {
        action: 'start',
        interactionId: 'inter_blaise_talk',
        participants: ['char_fiona', 'char_blaise'],
        mentionedOnlyCharacterIds: ['char_blaise'],
        confidence: 'medium',
        reason: 'Blaise was mentioned in dialogue.',
      },
      availableInteractions: [blaiseTalkAsset],
      activeBook: book,
      allCharacters: characters,
      resolvedTurnCharacters: [
        { characterId: 'char_fiona', expression: 'neutral', position: 'left', isSpeaking: false },
        { characterId: 'char_draco', expression: 'neutral', position: 'right', isSpeaking: true },
      ],
      playerCharacterProfile: playerProfile,
      currentScene: commonRoomScene,
      narration:
        'Draco arches a brow as you recount the conversation with Blaise from earlier that afternoon.',
      dialogue: 'And Blaise really thought nobody would notice?',
      speaker: 'Draco Malfoy',
      speakerCharacterId: 'char_draco',
      resolvedBackgroundId: 'bg_common_room',
      resolvedLocationName: 'Slytherin Common Room',
    });

    assert.equal(res.activeInteraction, null, 'App validation must reject Blaise asset when Blaise is absent/mentioned-only');
    assert.ok(res.decision.aiProposalRejectionReason, 'Rejection reason should be recorded in diagnostics');
  });

  // =========================================================================
  // 3. Same interaction with paraphrased/natural wording
  // =========================================================================
  await runCase('Test 3: Paraphrased natural wording activates matching asset via AI understanding', () => {
    const res = evaluateInteractionLifecycle({
      rawInteractionUpdate: {
        action: 'start',
        interactionId: 'inter_draco_lake',
        activeParticipantIds: ['char_fiona', 'char_draco'],
        sceneInterpretation: 'Fiona and Draco are relaxing together near the loch bank.',
        confidence: 'high',
        reason: 'Both are spending quiet time by the lakeside.',
      },
      availableInteractions: [dracoLakeAsset, blaiseTalkAsset],
      activeBook: book,
      allCharacters: characters,
      resolvedTurnCharacters: [
        { characterId: 'char_fiona', expression: 'neutral', position: 'left', isSpeaking: false },
        { characterId: 'char_draco', expression: 'neutral', position: 'right', isSpeaking: true },
      ],
      playerCharacterProfile: playerProfile,
      currentScene: blackLakeScene,
      narration: 'Silver ripples catch the dusk light along the quiet water as he settles beside you on the grass.',
      dialogue: 'Stay a little longer before dinner.',
      speaker: 'Draco Malfoy',
      speakerCharacterId: 'char_draco',
      resolvedBackgroundId: 'bg_black_lake',
      resolvedLocationName: 'Black Lake',
    });

    assert.equal(res.activeInteraction?.interactionId, 'inter_draco_lake');
  });

  // =========================================================================
  // 4. Absent character mentioned in dialogue
  // =========================================================================
  await runCase('Test 4: Absent character mentioned in dialogue never triggers their interaction', () => {
    const res = evaluateInteractionLifecycle({
      rawInteractionUpdate: null,
      availableInteractions: [blaiseTalkAsset],
      activeBook: book,
      allCharacters: characters,
      resolvedTurnCharacters: [
        { characterId: 'char_fiona', expression: 'neutral', position: 'left', isSpeaking: true },
        { characterId: 'char_pansy', expression: 'neutral', position: 'right', isSpeaking: false },
      ],
      playerCharacterProfile: playerProfile,
      currentScene: commonRoomScene,
      narration: 'Pansy adjusts her ribbon while you chat near the hearth.',
      dialogue: 'I still need to catch up with Blaise about the Potions essay later.',
      speaker: 'Fiona Lorenz',
      speakerCharacterId: 'char_fiona',
      resolvedBackgroundId: 'bg_common_room',
      resolvedLocationName: 'Slytherin Common Room',
    });

    assert.equal(res.activeInteraction, null);
  });

  // =========================================================================
  // 5. Physically present passive observer does not block active match
  // =========================================================================
  await runCase('Test 5: Physically present passive observer does not block active interaction match', () => {
    const res = evaluateInteractionLifecycle({
      rawInteractionUpdate: {
        action: 'start',
        interactionId: 'inter_draco_lake',
        activeParticipantIds: ['char_fiona', 'char_draco'],
        observerCharacterIds: ['char_snape'],
        confidence: 'high',
        reason: 'Fiona and Draco are interacting by the lake while Snape observes from a distance.',
      },
      availableInteractions: [dracoLakeAsset],
      activeBook: book,
      allCharacters: characters,
      resolvedTurnCharacters: [
        { characterId: 'char_fiona', expression: 'neutral', position: 'left', isSpeaking: false },
        { characterId: 'char_draco', expression: 'neutral', position: 'right', isSpeaking: true },
        { characterId: 'char_snape', expression: 'neutral', position: 'center', isSpeaking: false },
      ],
      playerCharacterProfile: playerProfile,
      currentScene: blackLakeScene,
      narration:
        'You and Draco walk quietly along the lake shore together while Professor Snape watches from the distant courtyard steps.',
      dialogue: 'Ignore him, just look at the water.',
      speaker: 'Draco Malfoy',
      speakerCharacterId: 'char_draco',
      resolvedBackgroundId: 'bg_black_lake',
      resolvedLocationName: 'Black Lake',
    });

    assert.equal(res.activeInteraction?.interactionId, 'inter_draco_lake');
    assert.ok(res.decision.passiveParticipantIds?.includes('char_snape'));
  });

  // =========================================================================
  // 6. Future/planned interaction before it begins must NOT activate early
  // =========================================================================
  await runCase('Test 6: Future/planned interaction does NOT activate prematurely', () => {
    const res = evaluateInteractionLifecycle({
      rawInteractionUpdate: {
        action: 'start',
        interactionId: 'inter_draco_lake',
        activeParticipantIds: ['char_fiona', 'char_draco'],
        confidence: 'high',
        reason: 'Planning to visit Black Lake later.',
      },
      availableInteractions: [dracoLakeAsset],
      activeBook: book,
      allCharacters: characters,
      resolvedTurnCharacters: [
        { characterId: 'char_fiona', expression: 'neutral', position: 'left', isSpeaking: false },
        { characterId: 'char_draco', expression: 'neutral', position: 'right', isSpeaking: true },
      ],
      playerCharacterProfile: playerProfile,
      currentScene: commonRoomScene,
      narration: 'Draco folds his parchment across the common room table.',
      dialogue: "We should go down to the Black Lake later after dinner.",
      speaker: 'Draco Malfoy',
      speakerCharacterId: 'char_draco',
      resolvedBackgroundId: 'bg_common_room',
      resolvedLocationName: 'Slytherin Common Room',
    });

    assert.equal(res.activeInteraction, null, 'Future/planned beat in another location must NOT activate Black Lake asset');
  });

  // =========================================================================
  // 7. Multi-beat continuation across dialogue beats in same turn
  // =========================================================================
  await runCase('Test 7: Multi-beat continuation persists across dialogue beats within the same scene', () => {
    const multiBeatResult = evaluateTurnInteractionLifecycle({
      rawInteractionUpdate: {
        action: 'start',
        interactionId: 'inter_draco_lake',
        activeParticipantIds: ['char_fiona', 'char_draco'],
        confidence: 'high',
        reason: 'Fiona and Draco are together at the Black Lake.',
      },
      availableInteractions: [dracoLakeAsset],
      activeBook: book,
      allCharacters: characters,
      resolvedTurnCharacters: [
        { characterId: 'char_fiona', expression: 'neutral', position: 'left', isSpeaking: false },
        { characterId: 'char_draco', expression: 'soft', position: 'right', isSpeaking: true },
      ],
      playerCharacterProfile: playerProfile,
      currentScene: blackLakeScene,
      narration: 'Draco sits beside you at the edge of the Black Lake.',
      dialogue: 'Quiet down here, isn’t it?',
      speaker: 'Draco Malfoy',
      aiDirectionText: 'Me and Draco at the Black Lake.',
      segments: [
        {
          narration: 'Draco sits beside you at the edge of the Black Lake.',
          speaker: 'Draco Malfoy',
          characterId: 'char_draco',
          text: 'Quiet down here, isn’t it?',
        },
        {
          narration: 'He tosses a flat stone across the water.',
          speaker: 'Fiona Lorenz',
          characterId: 'char_fiona',
          text: 'It is my favourite place on the grounds.',
        },
        {
          narration: 'Draco glances over with a rare half-smile.',
          speaker: 'Draco Malfoy',
          characterId: 'char_draco',
          text: 'Mine too, lately.',
        },
      ],
      resolvedBackgroundId: 'bg_black_lake',
      resolvedLocationName: 'Black Lake',
    });

    assert.equal(multiBeatResult.segmentActiveInteractions.length, 3);
    assert.equal(multiBeatResult.segmentActiveInteractions[0]?.interactionId, 'inter_draco_lake');
    assert.equal(multiBeatResult.segmentActiveInteractions[1]?.interactionId, 'inter_draco_lake');
    assert.equal(multiBeatResult.segmentActiveInteractions[2]?.interactionId, 'inter_draco_lake');
    assert.equal(multiBeatResult.activeInteraction?.interactionId, 'inter_draco_lake');
  });

  // =========================================================================
  // 8, 9, 10, 12. Manual override persistence, suppression, disable, and
  //    release on genuine scene change with previous scene snapshot restoration
  // =========================================================================
  await runCase('Tests 8-10 & 12: Manual asset override & "No interaction asset" persistence, disable, and scene-change release', () => {
    memoryStorage.clear();

    const preInteractionSnapshot = {
      sceneId: 'scene_black_lake',
      backgroundId: 'bg_black_lake',
      locationName: 'Black Lake',
      characters: [
        { characterId: 'char_fiona', expression: 'neutral', position: 'left' as const, isSpeaking: false },
        { characterId: 'char_draco', expression: 'neutral', position: 'right' as const, isSpeaking: true },
      ],
    };

    // 9. Manual asset override saved & persisted across beats/turns in same scene
    const manualAssetOv = createManualAssetOverride({
      bookId: book.id,
      storyId: 'story_1',
      interaction: dracoLakeAsset,
      sceneId: 'scene_black_lake',
      backgroundId: 'bg_black_lake',
      locationName: 'Black Lake',
      previousSceneState: preInteractionSnapshot,
      revision: 2,
    });
    saveManualInteractionOverride(manualAssetOv);

    const reloaded = loadManualInteractionOverride(book.id, 'story_1');
    assert.equal(reloaded?.interactionId, 'inter_draco_lake');
    assert.equal(reloaded?.mode, 'asset');

    // Beat 1 & Beat 2 in same scene (even if automatic detection returns null or Blaise!)
    const autoWrong: ActiveInteractionState = {
      interactionId: 'inter_blaise_talk',
      interactionName: blaiseTalkAsset.name,
      interactionType: 'character_sprite',
      participantIds: ['char_fiona', 'char_blaise'],
      lifecycleState: 'active',
    };
    const beat1Resolved = resolveEffectiveInteractionWithOverride({
      override: reloaded,
      autoActiveInteraction: autoWrong,
      allInteractions: [dracoLakeAsset, blaiseTalkAsset],
      currentBookId: book.id,
      currentStoryId: 'story_1',
      currentTurnId: 'turn_1',
      currentSegmentIndex: 0,
      currentSceneId: 'scene_black_lake',
      currentBackgroundId: 'bg_black_lake',
      currentLocationName: 'Black Lake',
    });
    assert.equal(beat1Resolved.activeInteraction?.interactionId, 'inter_draco_lake');
    assert.equal(beat1Resolved.selectionSource, 'manual_override');
    assert.equal(beat1Resolved.overrideActive, true);
    assert.deepEqual(beat1Resolved.activeInteraction?.previousSceneState, preInteractionSnapshot);

    const beat2Resolved = resolveEffectiveInteractionWithOverride({
      override: reloaded,
      autoActiveInteraction: null,
      allInteractions: [dracoLakeAsset, blaiseTalkAsset],
      currentBookId: book.id,
      currentStoryId: 'story_1',
      currentTurnId: 'turn_2',
      currentSegmentIndex: 2,
      currentSceneId: 'scene_black_lake',
      currentBackgroundId: 'bg_black_lake',
      currentLocationName: 'Black Lake',
    });
    assert.equal(beat2Resolved.activeInteraction?.interactionId, 'inter_draco_lake');
    assert.equal(beat2Resolved.releasedOverride, null);

    // 10. Manual "No interaction asset" suppression blocks automatic activation until scene change
    const suppressOv = createManualSuppressionOverride({
      bookId: book.id,
      storyId: 'story_1',
      sceneId: 'scene_black_lake',
      backgroundId: 'bg_black_lake',
      locationName: 'Black Lake',
      previousSceneState: preInteractionSnapshot,
      revision: 3,
    });
    saveManualInteractionOverride(suppressOv);

    const suppressedResolved = resolveEffectiveInteractionWithOverride({
      override: suppressOv,
      autoActiveInteraction: autoWrong,
      allInteractions: [dracoLakeAsset, blaiseTalkAsset],
      currentBookId: book.id,
      currentStoryId: 'story_1',
      currentTurnId: 'turn_2',
      currentSegmentIndex: 3,
      currentSceneId: 'scene_black_lake',
      currentBackgroundId: 'bg_black_lake',
      currentLocationName: 'Black Lake',
    });
    assert.equal(suppressedResolved.activeInteraction, null);
    assert.equal(suppressedResolved.selectionSource, 'manual_suppressed');
    assert.equal(suppressedResolved.overrideActive, true);
    assert.equal(suppressedResolved.overrideMode, 'none');

    // 8. Genuine scene change releases manual override and exposes releasedOverride with snapshot
    const sceneChangeCheck = shouldReleaseManualOverrideForScene({
      override: manualAssetOv,
      currentBookId: book.id,
      currentStoryId: 'story_1',
      currentSceneId: 'scene_library',
      currentBackgroundId: 'bg_library',
      currentLocationName: 'Hogwarts Library',
      sceneTransition: true,
      sceneTransitionReason: 'physical_arrival',
    });
    assert.equal(sceneChangeCheck.release, true);

    const afterSceneChange = resolveEffectiveInteractionWithOverride({
      override: manualAssetOv,
      autoActiveInteraction: null,
      allInteractions: [dracoLakeAsset, blaiseTalkAsset],
      currentBookId: book.id,
      currentStoryId: 'story_1',
      currentTurnId: 'turn_3',
      currentSegmentIndex: 0,
      currentSceneId: 'scene_library',
      currentBackgroundId: 'bg_library',
      currentLocationName: 'Hogwarts Library',
      sceneTransition: true,
      sceneTransitionReason: 'physical_arrival',
    });
    assert.equal(afterSceneChange.overrideActive, false);
    assert.equal(afterSceneChange.activeInteraction, null);
    assert.deepEqual(afterSceneChange.releasedOverride?.previousSceneState, preInteractionSnapshot);

    // 12. Disabling manual override resumes automatic detection immediately
    clearManualInteractionOverride(book.id, 'story_1');
    assert.equal(loadManualInteractionOverride(book.id, 'story_1'), null);
    const autoResumed = resolveEffectiveInteractionWithOverride({
      override: null,
      autoActiveInteraction: autoWrong,
      allInteractions: [dracoLakeAsset, blaiseTalkAsset],
      currentBookId: book.id,
      currentStoryId: 'story_1',
      currentTurnId: 'turn_2',
      currentSegmentIndex: 3,
      currentSceneId: 'scene_black_lake',
      currentBackgroundId: 'bg_black_lake',
      currentLocationName: 'Black Lake',
    });
    assert.equal(autoResumed.activeInteraction?.interactionId, 'inter_blaise_talk');
    assert.equal(autoResumed.selectionSource, 'automatic');
  });

  // =========================================================================
  // 11 & 16. "Detect again" replaces incorrect automatic selection without
  //    advancing story/turn/location, supporting BOTH Gemini & DeepSeek
  // =========================================================================
  await runCase('Tests 11 & 16: Detect Again works identically for Gemini & DeepSeek without advancing story', async () => {
    const sampleTurn: StoryTurn = {
      sceneId: 'scene_black_lake',
      backgroundId: 'bg_black_lake',
      locationName: 'Black Lake',
      characters: [
        { characterId: 'char_fiona', expression: 'neutral', position: 'left', isSpeaking: false },
        { characterId: 'char_draco', expression: 'soft', position: 'right', isSpeaking: true },
      ],
      speaker: 'Draco Malfoy',
      dialogue: 'The water is calm tonight.',
      narration: 'Draco walks beside you along the misty shoreline.',
      choices: [{ id: 'c1', text: 'Stay silent' }],
    };

    const capturedBodies: any[] = [];
    const mockFetch: typeof fetch = (async (_url: any, init: any) => {
      const parsed = JSON.parse(String(init?.body || '{}'));
      capturedBodies.push(parsed);
      return new Response(
        JSON.stringify({
          provider: parsed.provider,
          model: parsed.model,
          proposal: {
            action: 'start',
            interactionId: 'inter_draco_lake',
            activeParticipantIds: ['char_fiona', 'char_draco'],
            mentionedOnlyCharacterIds: [],
            sceneInterpretation: 'Fiona and Draco are walking together along the Black Lake shore.',
            confidence: 'high',
            reason: 'Matches Draco and Fiona at the Black Lake.',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as any;

    const geminiCfg: AiProviderConfig = {
      provider: 'gemini',
      deepseekApiKey: '',
      deepseekBaseUrl: 'https://api.deepseek.com',
      deepseekModel: 'deepseek-chat',
    };
    const deepseekCfg: AiProviderConfig = {
      provider: 'deepseek',
      deepseekApiKey: 'sk-test-key',
      deepseekBaseUrl: 'https://api.deepseek.com',
      deepseekModel: 'deepseek-chat',
    };

    const geminiRes = await AiOrchestrator.redetectInteractionForCurrentScene({
      aiConfig: geminiCfg,
      interactions: [dracoLakeAsset, blaiseTalkAsset],
      characters,
      activeBook: book,
      playerCharacterProfile: playerProfile,
      currentScene: blackLakeScene,
      currentTurn: sampleTurn,
      aiDirection: {
        temporary: {
          selectedPresetIds: [],
          customInstruction: 'Me and Draco at the Black Lake.',
        },
        persistent: {
          enabled: false,
          selectedPresetIds: [],
          customInstruction: '',
        },
      },
      fetchImpl: mockFetch,
    });

    const deepseekRes = await AiOrchestrator.redetectInteractionForCurrentScene({
      aiConfig: deepseekCfg,
      interactions: [dracoLakeAsset, blaiseTalkAsset],
      characters,
      activeBook: book,
      playerCharacterProfile: playerProfile,
      currentScene: blackLakeScene,
      currentTurn: sampleTurn,
      aiDirection: {
        temporary: {
          selectedPresetIds: [],
          customInstruction: 'Me and Draco at the Black Lake.',
        },
        persistent: {
          enabled: false,
          selectedPresetIds: [],
          customInstruction: '',
        },
      },
      fetchImpl: mockFetch,
    });

    assert.equal(geminiRes.provider, 'gemini');
    assert.equal(geminiRes.activeInteraction?.interactionId, 'inter_draco_lake');
    assert.equal(geminiRes.decision.source, 'ai_redetect');

    assert.equal(deepseekRes.provider, 'deepseek');
    assert.equal(deepseekRes.activeInteraction?.interactionId, 'inter_draco_lake');
    assert.equal(deepseekRes.decision.source, 'ai_redetect');

    assert.equal(capturedBodies.length, 2);
    assert.equal(capturedBodies[0].provider, 'gemini');
    assert.equal(capturedBodies[1].provider, 'deepseek');
    assert.equal(capturedBodies[1].deepseekBaseURL, 'https://api.deepseek.com');
    // Original turn object must remain completely unmutated
    assert.equal(sampleTurn.locationName, 'Black Lake');
    assert.equal(sampleTurn.dialogue, 'The water is calm tonight.');

    // Verify prompt builders include holistic understanding rules for both generation & redetect
    const serialized = serializeInteractionsForPrompt({
      interactions: [dracoLakeAsset, blaiseTalkAsset],
      characters,
      activeBook: book,
      playerCharacterProfile: playerProfile,
    });
    const genPrompt = buildInteractionPromptSection({
      registeredInteractions: serialized,
    });
    assert.ok(genPrompt.schemaField.includes('activeParticipantIds'));
    assert.ok(genPrompt.schemaField.includes('mentionedOnlyCharacterIds'));
    assert.ok(genPrompt.rulesSection.includes('mentioned'));

    const redetectPrompt = buildInteractionRedetectPrompt({
      registeredInteractions: serialized,
      characters: characters.map((c) => ({
        id: c.id,
        name: c.name,
        isProtagonist: c.id === 'char_fiona',
      })),
      currentLocationName: 'Black Lake',
      currentNarration: sampleTurn.narration,
      currentDialogue: sampleTurn.dialogue,
      currentSpeaker: sampleTurn.speaker,
      aiDirectionText: 'Me and Draco at the Black Lake.',
    });
    assert.ok(redetectPrompt.userPrompt.includes('Me and Draco at the Black Lake.'));
    assert.ok(redetectPrompt.systemInstruction.includes('mentionedOnlyCharacterIds'));
  });

  // =========================================================================
  // 13. Race-condition guard: delayed async AI response must NOT overwrite a
  //     newer manual selection
  // =========================================================================
  await runCase('Test 13: Delayed async AI response is rejected when a newer manual selection exists', () => {
    let revision = 1;
    const capturedBySlowAiCall = revision;
    // User clicks manual selection while async AI call is still in-flight
    revision += 1;
    assert.equal(
      isStaleAsyncInteractionUpdate(capturedBySlowAiCall, revision),
      true,
      'Stale async AI update must be rejected'
    );
    assert.equal(
      isStaleAsyncInteractionUpdate(revision, revision),
      false,
      'Current revision update should be accepted'
    );
  });

  // =========================================================================
  // 14. Type A (character_sprite) with 2, 3, and 4 participants + preserving
  //     unrelated staged characters (no arbitrary 2-character limit!)
  // =========================================================================
  await runCase('Test 14: Type A replaces 2, 3, and 4 participating sprites while preserving unrelated staged characters', () => {
    // 3 participants (Fiona, Draco, Pansy) + 1 unrelated staged character (Snape)
    const turn3: StoryTurn = {
      sceneId: 'scene_library',
      backgroundId: 'bg_library',
      locationName: 'Hogwarts Library',
      characters: [
        { characterId: 'char_fiona', expression: 'neutral', position: 'left', isSpeaking: false },
        { characterId: 'char_draco', expression: 'neutral', position: 'center', isSpeaking: true },
        { characterId: 'char_pansy', expression: 'neutral', position: 'right', isSpeaking: false },
        { characterId: 'char_snape', expression: 'neutral', position: 'right', isSpeaking: false },
      ],
      speaker: 'Draco Malfoy',
      dialogue: 'Look at this footnote.',
      narration: 'The three of you lean over the textbook while Professor Snape stands near the restricted shelf.',
      choices: [],
    };

    const trioActive: ActiveInteractionState = {
      interactionId: trioStudyAsset.id,
      interactionName: trioStudyAsset.name,
      interactionType: 'character_sprite',
      participantIds: trioStudyAsset.participantIds,
      lifecycleState: 'active',
    };

    const stage3 = directStoryPlayStage({
      turn: turn3,
      authoritativeScene: libraryScene,
      allCharacters: characters,
      activeBook: book,
      playerCharacterProfile: playerProfile,
      isConversationStage: true,
      hasSpokenDialogue: true,
      effectiveSpeaker: 'Draco Malfoy',
      effectiveDialogue: turn3.dialogue,
      effectiveNarration: turn3.narration || '',
      activeInteraction: trioActive,
      allInteractions: [trioStudyAsset, quartetTableAsset],
    });

    assert.equal(stage3.activeInteractionRender?.mode, 'character_sprite');
    assert.equal(stage3.activeInteractionRender?.interaction.id, 'inter_trio_study');
    assert.equal(stage3.activeInteractionRender?.interaction.participantIds.length, 3);
    // All 3 participants must be removed from renderedCharacters, while unrelated Snape is preserved!
    const renderedIds3 = stage3.renderedCharacters.map((c) => c.characterId);
    assert.ok(!renderedIds3.includes('char_fiona'));
    assert.ok(!renderedIds3.includes('char_draco'));
    assert.ok(!renderedIds3.includes('char_pansy'));
    assert.ok(renderedIds3.includes('char_snape'), 'Unrelated staged character Snape must remain visible');

    // 4 participants (Fiona, Draco, Pansy, Theo) + unrelated Snape
    const turn4: StoryTurn = {
      ...turn3,
      sceneId: 'scene_common_room',
      backgroundId: 'bg_common_room',
      locationName: 'Slytherin Common Room',
      characters: [
        { characterId: 'char_fiona', expression: 'happy', position: 'left', isSpeaking: false },
        { characterId: 'char_draco', expression: 'happy', position: 'left', isSpeaking: true },
        { characterId: 'char_pansy', expression: 'happy', position: 'right', isSpeaking: false },
        { characterId: 'char_theo', expression: 'happy', position: 'center', isSpeaking: false },
        { characterId: 'char_snape', expression: 'neutral', position: 'right', isSpeaking: false },
      ],
    };
    const quartetActive: ActiveInteractionState = {
      interactionId: quartetTableAsset.id,
      interactionName: quartetTableAsset.name,
      interactionType: 'character_sprite',
      participantIds: quartetTableAsset.participantIds,
      lifecycleState: 'active',
    };

    const stage4 = directStoryPlayStage({
      turn: turn4,
      authoritativeScene: commonRoomScene,
      allCharacters: characters,
      activeBook: book,
      playerCharacterProfile: playerProfile,
      isConversationStage: true,
      hasSpokenDialogue: true,
      effectiveSpeaker: 'Draco Malfoy',
      effectiveDialogue: 'To victory!',
      effectiveNarration: 'All four of you raise your goblets.',
      activeInteraction: quartetActive,
      allInteractions: [trioStudyAsset, quartetTableAsset],
    });

    assert.equal(stage4.activeInteractionRender?.mode, 'character_sprite');
    assert.equal(stage4.activeInteractionRender?.interaction.participantIds.length, 4);
    const renderedIds4 = stage4.renderedCharacters.map((c) => c.characterId);
    assert.deepEqual(renderedIds4, ['char_snape'], 'All 4 participants replaced; unrelated Snape preserved');
  });

  // =========================================================================
  // 15. Type B (full_scene) replaces entire scene composition cleanly and
  //     restores normal composition immediately when ended
  // =========================================================================
  await runCase('Test 15: Type B full-scene replaces stage completely and restores normal stage on end', () => {
    const lakeTurn: StoryTurn = {
      sceneId: 'scene_black_lake',
      backgroundId: 'bg_black_lake',
      locationName: 'Black Lake',
      characters: [
        { characterId: 'char_fiona', expression: 'neutral', position: 'left', isSpeaking: false },
        { characterId: 'char_draco', expression: 'soft', position: 'right', isSpeaking: true },
      ],
      speaker: 'Draco Malfoy',
      dialogue: 'Watch the reflection on the water.',
      narration: 'Draco stands beside you at the Black Lake.',
      choices: [],
    };

    const activeFullScene: ActiveInteractionState = {
      interactionId: dracoLakeAsset.id,
      interactionName: dracoLakeAsset.name,
      interactionType: 'full_scene',
      participantIds: dracoLakeAsset.participantIds,
      lifecycleState: 'active',
      previousSceneState: {
        sceneId: 'scene_black_lake',
        backgroundId: 'bg_black_lake',
        locationName: 'Black Lake',
        characters: lakeTurn.characters,
      },
    };

    const duringTypeB = directStoryPlayStage({
      turn: lakeTurn,
      authoritativeScene: blackLakeScene,
      allCharacters: characters,
      activeBook: book,
      playerCharacterProfile: playerProfile,
      isConversationStage: true,
      hasSpokenDialogue: true,
      effectiveSpeaker: 'Draco Malfoy',
      effectiveDialogue: lakeTurn.dialogue,
      effectiveNarration: lakeTurn.narration || '',
      activeInteraction: activeFullScene,
      allInteractions: [dracoLakeAsset],
    });

    assert.equal(duringTypeB.activeInteractionRender?.mode, 'full_scene');
    assert.equal(duringTypeB.activeInteractionRender?.interaction.id, 'inter_draco_lake');
    assert.equal(duringTypeB.renderedCharacters.length, 0, 'Type B hides individual sprites cleanly');

    // When interaction ends or manual override is released/suppressed -> normal scene restored
    const afterTypeBEnds = directStoryPlayStage({
      turn: lakeTurn,
      authoritativeScene: blackLakeScene,
      allCharacters: characters,
      activeBook: book,
      playerCharacterProfile: playerProfile,
      isConversationStage: true,
      hasSpokenDialogue: true,
      effectiveSpeaker: 'Draco Malfoy',
      effectiveDialogue: lakeTurn.dialogue,
      effectiveNarration: lakeTurn.narration || '',
      activeInteraction: null,
      allInteractions: [dracoLakeAsset],
    });

    assert.equal(afterTypeBEnds.activeInteractionRender, null);
    assert.ok(afterTypeBEnds.renderedCharacters.length >= 1, 'Normal sprites restored cleanly after Type B ends');
  });

  console.log(`\nALL ${passed} SCENE UNDERSTANDING & MANUAL OVERRIDE TESTS PASSED!`);
}

runTests().catch((err) => {
  console.error('TEST FAILURE:', err);
  process.exit(1);
});
