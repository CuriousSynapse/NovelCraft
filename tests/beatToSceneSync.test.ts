import assert from 'assert';
import fs from 'fs';
import path from 'path';
import {
  BackgroundAsset,
  BookRecord,
  CharacterAsset,
  InteractionAsset,
  PlayerCharacterProfile,
  SceneConfig,
  StoryTurn,
} from '../src/types/vn';
import { AiOrchestrator } from '../src/services/aiOrchestrator';
import { DeepSeekParser } from '../src/services/deepseekParser';
import { resolveActiveSegmentSceneState } from '../src/services/sceneTransitionService';
import { directStoryPlayStage } from '../src/services/storyStageDirector';
import { buildSceneSyncDiagnostics } from '../src/services/beatSceneSyncService';
import {
  computeNarrativeDismissAction,
  resolveStoryPresentationStage,
  shouldNarrativeClickDismiss,
} from '../src/services/storyPresentationState';

function makeChar(
  id: string,
  name: string,
  opts: Partial<CharacterAsset> = {}
): CharacterAsset {
  const mkExpr = (expr: string) => ({
    expression: expr,
    blobId: `blob_${id}_${expr}`,
    label: expr,
    mimeType: 'image/png',
    updatedAt: 1000,
  });
  return {
    id,
    name,
    aliases: [name.split(' ')[0]],
    role: opts.role || 'Supporting',
    defaultExpression: 'neutral',
    defaultPosition: opts.defaultPosition || 'right',
    defaultScale: opts.defaultScale ?? 1,
    updatedAt: 1000,
    expressions: {
      neutral: mkExpr('neutral'),
      happy: mkExpr('happy'),
      smiling: mkExpr('smiling'),
      focused: mkExpr('focused'),
      thoughtful: mkExpr('thoughtful'),
      serious: mkExpr('serious'),
      sad: mkExpr('sad'),
      ...(opts.expressions || {}),
    },
    ...(opts.defaultStaging ? { defaultStaging: opts.defaultStaging } : {}),
  };
}

function makeBg(id: string, name: string, aliases: string[] = []): BackgroundAsset {
  return {
    id,
    name,
    aliases,
    description: `${name} environment`,
    blobId: `bg_blob_${id}`,
    tags: [],
    scaleMode: 'cover',
    focalPoint: { x: 50, y: 50 },
    zoom: 1,
    mimeType: 'image/png',
    fileSize: 1024,
    updatedAt: 1000,
  };
}

async function runTests() {
  const backgrounds: BackgroundAsset[] = [
    makeBg('great_hall', 'Great Hall', ['dining hall', 'the great hall']),
    makeBg('lake_shore', 'Black Lake', ['lake', 'lakeside', 'by the lake', 'stone bench beside the lake']),
    makeBg('hogsmeade', 'Hogsmeade', ['hogsmeade village']),
    makeBg('library', 'Library', ['hogwarts library']),
  ];

  const playerChar = makeChar('player_elena', 'Elena Vance', {
    role: 'Protagonist',
    defaultPosition: 'left',
    defaultStaging: { x: 20, y: 58, scale: 1.04, flipped: false },
  });
  const hermione = makeChar('hermione', 'Hermione Granger', {
    defaultStaging: { x: 76, y: 58, scale: 1.0, flipped: false },
  });
  const ron = makeChar('ron', 'Ron Weasley');
  const harry = makeChar('harry', 'Harry Potter');
  const draco = makeChar('draco', 'Draco Malfoy');
  const pansy = makeChar('pansy', 'Pansy Parkinson');
  const neville = makeChar('neville', 'Neville Longbottom');

  const allCharacters = [playerChar, hermione, ron, harry, draco, pansy, neville];

  const playerProfile: PlayerCharacterProfile = {
    name: 'Elena Vance',
    attributes: { gender: 'female', pronouns: 'she/her' },
    confirmedAt: 1000,
  };

  const activeBook: BookRecord = {
    id: 'book_hogwarts',
    title: 'Hogwarts Chronicles',
    genre: 'Fantasy',
    universe: 'Wizarding World',
    status: 'in_progress',
    description: 'Beat-to-scene sync verification book',
    activeStoryId: 'story_1',
    createdAt: 1000,
    updatedAt: 2000,
    lastPlayedAt: 2000,
    characterIds: allCharacters.map((c) => c.id),
    backgroundIds: backgrounds.map((b) => b.id),
    sceneIds: ['scene_great_hall'],
    playerCharacterProfile: playerProfile,
  };

  // Old Great Hall scene edited AFTER story timestamp (to prove sceneIsNewerThanStory must NOT clobber beat rosters!)
  const greatHallScene: SceneConfig = {
    id: 'scene_great_hall',
    bookId: activeBook.id,
    name: 'Great Hall',
    backgroundId: 'great_hall',
    lighting: 'day',
    characters: [
      { characterId: 'player_elena', characterName: 'Elena Vance', expression: 'neutral', position: 'left' },
      { characterId: 'draco', characterName: 'Draco Malfoy', expression: 'serious', position: 'right' },
      { characterId: 'pansy', characterName: 'Pansy Parkinson', expression: 'neutral', position: 'right' },
    ],
    createdAt: 1000,
    updatedAt: 999999,
  };

  const savedScenes = [greatHallScene];

  // =========================================================================
  // SCENARIO 1 & 2: Great Hall -> Lakeside transition + Hermione, Ron, Harry
  // introduced in the SAME beat (tested across BOTH Gemini & DeepSeek parity)
  // =========================================================================
  {
    const previousTurnGreatHall: StoryTurn = {
      backgroundId: 'great_hall',
      locationName: 'Great Hall',
      sceneId: 'scene_great_hall',
      characters: [
        { characterId: 'player_elena', characterName: 'Elena Vance', expression: 'neutral', position: 'left' },
        { characterId: 'hermione', characterName: 'Hermione Granger', expression: 'neutral', position: 'right' },
        { characterId: 'draco', characterName: 'Draco Malfoy', expression: 'serious', position: 'right' },
      ],
      speaker: 'Hermione Granger',
      dialogue: 'Come on, let us get some fresh air outside.',
      narration: 'She glances away from Draco across the Great Hall table.',
      choices: [],
    };

    const lakesideNarration =
      'Hermione leads you out of the Great Hall to a stone bench beside the lake. She opens a thick book between you. Across the grass, Ron is sitting by the bank skipping stones across the surface. Harry sits quietly at the end of the bench, looking out at the water.';

    // 1A: DeepSeek raw response where AI ONLY listed Hermione in turn.characters AND forgot Ron/Harry & forgot backgroundId
    const deepSeekRawPayload = {
      choices: [
        {
          message: {
            content: JSON.stringify({
              sceneUpdate: { transition: true, locationId: 'lake_shore', location: 'Black Lake', reason: 'natural_story' },
              characters: [
                { characterId: 'hermione', expression: 'smiling', position: 'right', isSpeaking: true },
              ],
              segments: [
                {
                  speaker: 'Hermione Granger',
                  text: 'Look at this paragraph—the charm only activates near running or open water.',
                  narration: lakesideNarration,
                  expression: 'focused',
                  emotion: 'focused',
                },
              ],
              choices: [],
            }),
          },
        },
      ],
    };
    const deepSeekSanitizedInput = DeepSeekParser.sanitizeLiveResponse(
      deepSeekRawPayload,
      allCharacters,
      playerProfile.name
    );
    const deepSeekTurn = AiOrchestrator.resolveAndSanitizeTurn(
      deepSeekSanitizedInput,
      backgrounds,
      allCharacters,
      greatHallScene,
      playerProfile,
      activeBook,
      {
        savedScenes,
        previousTurn: previousTurnGreatHall,
        playerAction: 'Follow Hermione outside',
        turnId: 'turn_ds_1',
      }
    );

    // 1B: Gemini structured response with segments omitting Ron/Harry and starting in Great Hall -> Lakeside in seg_1
    const geminiRawPayload = {
      sceneId: 'scene_great_hall',
      backgroundId: 'great_hall',
      locationName: 'Great Hall',
      sceneUpdate: { transition: true, location: 'Black Lake', reason: 'natural_story' },
      characters: [
        { characterId: 'player_elena', expression: 'neutral', position: 'left' },
        { characterId: 'hermione', expression: 'neutral', position: 'right' },
      ],
      segments: [
        {
          id: 'seg_0',
          narration: 'You gather your satchel beside the doors of the Great Hall while Hermione waits impatiently.',
          speaker: 'Hermione Granger',
          text: 'Ready to head out?',
          expression: 'neutral',
          backgroundId: 'great_hall',
          locationName: 'Great Hall',
        },
        {
          id: 'seg_1',
          narration: lakesideNarration,
          speaker: 'Hermione Granger',
          text: 'Look at this paragraph right here.',
          expression: 'focused',
          backgroundId: 'lake_shore',
          locationName: 'Black Lake',
          sceneUpdate: { transition: true, location: 'Black Lake', reason: 'natural_story' },
        },
      ],
      choices: [],
    };
    const geminiTurn = AiOrchestrator.resolveAndSanitizeTurn(
      geminiRawPayload,
      backgrounds,
      allCharacters,
      greatHallScene,
      playerProfile,
      activeBook,
      {
        savedScenes,
        previousTurn: previousTurnGreatHall,
        playerAction: 'Follow Hermione outside',
        turnId: 'turn_gem_1',
      }
    );

    // Verify DeepSeek transition & restored 2-character visual presentation (with internal 4-character occupancy tracking)
    assert.strictEqual(deepSeekTurn.backgroundId, 'lake_shore', 'DeepSeek turn updates background to lake_shore');
    const dsStage = directStoryPlayStage({
      turn: deepSeekTurn,
      activeSegment: deepSeekTurn.segments?.[0] || null,
      authoritativeScene: greatHallScene, // even if stale scene passed, beat state must win!
      allCharacters,
      activeBook,
      playerCharacterProfile: playerProfile,
      storyUpdatedAt: 1000,
      isConversationStage: true,
      hasSpokenDialogue: true,
      effectiveSpeaker: deepSeekTurn.speaker,
      effectiveDialogue: deepSeekTurn.dialogue,
      effectiveNarration: deepSeekTurn.narration || '',
    });

    // Internal scene occupancy tracks Player, Hermione, Ron, Harry (and drops Draco / never creates "she")
    const dsInternalIds = new Set(dsStage.diagnostics.scenePresentCharacterIds);
    assert.ok(dsInternalIds.has('player_elena'), 'Player tracked internally at lakeside');
    assert.ok(dsInternalIds.has('hermione'), 'Hermione tracked internally at lakeside');
    assert.ok(dsInternalIds.has('ron'), 'Ron tracked internally at lakeside');
    assert.ok(dsInternalIds.has('harry'), 'Harry tracked internally at lakeside');
    assert.ok(!dsInternalIds.has('draco'), 'Draco left behind in Great Hall is NOT present at lakeside');
    assert.ok(!dsInternalIds.has('she'), 'Pronoun "she" never fabricated as a character');

    // Visual presentation renders ONLY Player (LEFT) + active speaking NPC Hermione (RIGHT)
    assert.deepStrictEqual(
      dsStage.renderedCharacters.map((c) => c.characterId),
      ['player_elena', 'hermione'],
      'Visual stage displays ONLY Player + currently active speaking NPC (Hermione), suppressing silent Ron & Harry'
    );

    // Verify Gemini multi-beat transition timing: seg_0 is STILL Great Hall; seg_1 switches to lake_shore!
    assert.ok(geminiTurn.segments && geminiTurn.segments.length === 2);
    const gemSeg0Scene = resolveActiveSegmentSceneState({
      turn: geminiTurn,
      activeSegment: geminiTurn.segments[0],
      segmentIndex: 0,
      backgrounds,
      savedScenes,
      activeBook,
    });
    assert.strictEqual(gemSeg0Scene.backgroundId, 'great_hall', 'Beat 0 stays at Great Hall before departure completes');

    const gemSeg1Scene = resolveActiveSegmentSceneState({
      turn: geminiTurn,
      activeSegment: geminiTurn.segments[1],
      segmentIndex: 1,
      backgrounds,
      savedScenes,
      activeBook,
    });
    assert.strictEqual(gemSeg1Scene.backgroundId, 'lake_shore', 'Beat 1 switches immediately to lake_shore');

    // When silent narration is displayed (no spoken dialogue), silent NPCs in narration MUST NOT automatically appear
    const gemSeg1SilentStage = directStoryPlayStage({
      turn: geminiTurn,
      activeSegment: geminiTurn.segments[1],
      authoritativeScene: null,
      allCharacters,
      activeBook,
      playerCharacterProfile: playerProfile,
      isConversationStage: false,
      hasSpokenDialogue: false,
      effectiveSpeaker: '',
      effectiveDialogue: '',
      effectiveNarration: geminiTurn.segments[1].narration || '',
    });
    assert.deepStrictEqual(
      Array.from(new Set(gemSeg1SilentStage.diagnostics.scenePresentCharacterIds)).sort(),
      ['harry', 'hermione', 'player_elena', 'ron'],
      'Internal scene state tracks Elena, Hermione, Ron, and Harry at lakeside'
    );
    assert.deepStrictEqual(
      gemSeg1SilentStage.renderedCharacters.map((c) => c.characterId),
      ['player_elena'],
      'Silent characters in narration do NOT automatically appear on stage when nobody is speaking'
    );

    // When Hermione speaks in Beat 1, BOTH Player and active speaker Hermione appear with saved coordinates
    const gemSeg1SpokenStage = directStoryPlayStage({
      turn: geminiTurn,
      activeSegment: geminiTurn.segments[1],
      authoritativeScene: null,
      allCharacters,
      activeBook,
      playerCharacterProfile: playerProfile,
      isConversationStage: true,
      hasSpokenDialogue: true,
      effectiveSpeaker: 'Hermione Granger',
      effectiveDialogue: geminiTurn.segments[1].text,
      effectiveNarration: geminiTurn.segments[1].narration || '',
    });
    assert.deepStrictEqual(
      gemSeg1SpokenStage.renderedCharacters.map((c) => c.characterId),
      ['player_elena', 'hermione'],
      'Active speaker Hermione renders alongside Player (2 sprites max), omitting silent Ron & Harry'
    );
    assert.strictEqual(
      gemSeg1SpokenStage.renderedCharacters.find((c) => c.characterId === 'player_elena')?.x,
      20,
      'Saved custom X coordinate for protagonist preserved'
    );
    assert.strictEqual(
      gemSeg1SpokenStage.renderedCharacters.find((c) => c.characterId === 'hermione')?.x,
      76,
      'Saved custom X coordinate for Hermione preserved'
    );
  }

  // =========================================================================
  // SCENARIO 3 & 4: Entering & Leaving across consecutive beats + speaker
  // replacement (Ron -> Hermione -> Pansy) + dialogue-only mentions
  // =========================================================================
  {
    const lakesidePrevTurn: StoryTurn = {
      backgroundId: 'lake_shore',
      locationName: 'Black Lake',
      characters: [
        { characterId: 'player_elena', expression: 'neutral', position: 'left' },
        { characterId: 'hermione', expression: 'focused', position: 'right' },
        { characterId: 'ron', expression: 'happy', position: 'right' },
        { characterId: 'harry', expression: 'thoughtful', position: 'right' },
      ],
      speaker: 'Hermione Granger',
      dialogue: 'See that rune?',
      narration: 'You, Hermione, Ron, and Harry remain by the lake.',
      choices: [],
    };

    const consecutiveBeatsTurn = AiOrchestrator.resolveAndSanitizeTurn(
      {
        backgroundId: 'lake_shore',
        locationName: 'Black Lake',
        segments: [
          {
            id: 'seg_0',
            backgroundId: 'lake_shore',
            locationName: 'Black Lake',
            narration: 'Ron wipes mud from his hands and walks away toward the castle gates while Harry watches him go.',
            speaker: 'Ron Weasley',
            text: 'I promised Seamus I would help him before dinner—see you later!',
            expression: 'happy',
          },
          {
            id: 'seg_1',
            backgroundId: 'lake_shore',
            locationName: 'Black Lake',
            narration: 'A cool breeze ripples across the lake as the pages flutter gently.',
            speaker: 'Hermione Granger',
            text: 'Did you hear Neville lost Trevor again? Wait until Professor McGonagall finds out.',
            expression: 'serious',
          },
          {
            id: 'seg_2',
            backgroundId: 'lake_shore',
            locationName: 'Black Lake',
            narration: 'Pansy strolls down the path and steps onto the grass beside the bench.',
            speaker: 'Pansy Parkinson',
            text: 'So this is where you and the Gryffindors hide between classes.',
            expression: 'smirk',
          },
        ],
        choices: [],
      },
      backgrounds,
      allCharacters,
      null,
      playerProfile,
      activeBook,
      { savedScenes, previousTurn: lakesidePrevTurn }
    );

    const seg0State = consecutiveBeatsTurn.segments![0].beatSceneState!;
    const seg1State = consecutiveBeatsTurn.segments![1].beatSceneState!;
    const seg2State = consecutiveBeatsTurn.segments![2].beatSceneState!;

    assert.ok(
      seg0State.leavingCharacterIds.includes('ron'),
      'Beat 0 detects Ron leaving when he walks away toward the castle'
    );
    assert.ok(
      !seg0State.presentCharacters.some((c) => c.characterId === 'ron'),
      'Ron is removed from scene on his departure beat'
    );
    assert.ok(
      seg1State.presentCharacters.some((c) => c.characterId === 'hermione') &&
        seg1State.presentCharacters.some((c) => c.characterId === 'harry'),
      'Hermione and Harry stay in the same location internally across Beat 1 even without being re-named'
    );
    assert.ok(
      !seg1State.presentCharacters.some((c) => c.characterId === 'neville') &&
        seg1State.mentionedOnlyCharacterIds.includes('neville'),
      'Neville mentioned only inside Hermione dialogue is NOT tracked as present'
    );
    assert.ok(
      seg2State.presentCharacters.some((c) => c.characterId === 'pansy') &&
        seg2State.enteringCharacterIds.includes('pansy'),
      'Pansy entering in Beat 2 is tracked internally alongside staying occupants'
    );

    // Speaker transitions across Beat 0 (Ron) -> Beat 1 (Hermione) -> Beat 2 (Pansy):
    // Previous NPC sprite disappears and ONLY the new active speaker appears on RIGHT alongside Player on LEFT.
    const beat0Stage = directStoryPlayStage({
      turn: consecutiveBeatsTurn,
      activeSegment: consecutiveBeatsTurn.segments![0],
      authoritativeScene: null,
      allCharacters,
      activeBook,
      playerCharacterProfile: playerProfile,
      isConversationStage: true,
      hasSpokenDialogue: true,
      effectiveSpeaker: 'Ron Weasley',
      effectiveDialogue: consecutiveBeatsTurn.segments![0].text,
      effectiveNarration: consecutiveBeatsTurn.segments![0].narration || '',
    });
    const beat1Stage = directStoryPlayStage({
      turn: consecutiveBeatsTurn,
      activeSegment: consecutiveBeatsTurn.segments![1],
      authoritativeScene: null,
      allCharacters,
      activeBook,
      playerCharacterProfile: playerProfile,
      isConversationStage: true,
      hasSpokenDialogue: true,
      effectiveSpeaker: 'Hermione Granger',
      effectiveDialogue: consecutiveBeatsTurn.segments![1].text,
      effectiveNarration: consecutiveBeatsTurn.segments![1].narration || '',
    });
    const beat2Stage = directStoryPlayStage({
      turn: consecutiveBeatsTurn,
      activeSegment: consecutiveBeatsTurn.segments![2],
      authoritativeScene: null,
      allCharacters,
      activeBook,
      playerCharacterProfile: playerProfile,
      isConversationStage: true,
      hasSpokenDialogue: true,
      effectiveSpeaker: 'Pansy Parkinson',
      effectiveDialogue: consecutiveBeatsTurn.segments![2].text,
      effectiveNarration: consecutiveBeatsTurn.segments![2].narration || '',
    });

    assert.deepStrictEqual(
      beat0Stage.renderedCharacters.map((c) => c.characterId),
      ['player_elena', 'ron'],
      'Beat 0 displays Player + active speaker Ron'
    );
    assert.deepStrictEqual(
      beat1Stage.renderedCharacters.map((c) => c.characterId),
      ['player_elena', 'hermione'],
      'Beat 1 replaces Ron with active speaker Hermione (Harry remains hidden)'
    );
    assert.deepStrictEqual(
      beat2Stage.renderedCharacters.map((c) => c.characterId),
      ['player_elena', 'pansy'],
      'Beat 2 replaces Hermione with active speaker Pansy (never shows multiple NPC sprites)'
    );
  }

  // =========================================================================
  // SCENARIO 5: Location mentioned in dialogue/memory WITHOUT transition
  // =========================================================================
  {
    const atLakeTurn: StoryTurn = {
      backgroundId: 'lake_shore',
      locationName: 'Black Lake',
      characters: [
        { characterId: 'player_elena', expression: 'neutral', position: 'left' },
        { characterId: 'harry', expression: 'thoughtful', position: 'right' },
      ],
      speaker: 'Harry Potter',
      dialogue: 'Do you remember sitting in the Great Hall on our first night?',
      narration: 'Harry smiles faintly, recalling how loud the Great Hall felt back then, or maybe heading to Hogsmeade next weekend.',
      choices: [],
    };

    const nonTransitionTurn = AiOrchestrator.resolveAndSanitizeTurn(
      {
        ...atLakeTurn,
        backgroundId: 'great_hall', // even if model mistakenly slipped great_hall without transition=true!
        sceneUpdate: { transition: false, location: 'Black Lake', reason: 'same_location' },
      },
      backgrounds,
      allCharacters,
      null,
      playerProfile,
      activeBook,
      {
        savedScenes,
        previousTurn: {
          backgroundId: 'lake_shore',
          locationName: 'Black Lake',
          characters: atLakeTurn.characters,
          speaker: '',
          dialogue: '',
          choices: [],
        },
      }
    );

    assert.strictEqual(
      nonTransitionTurn.backgroundId,
      'lake_shore',
      'Conversational / memory mention of Great Hall & hypothetical Hogsmeade MUST NOT change location from lake_shore'
    );
  }

  // =========================================================================
  // SCENARIO 6 & 7: Rapid beat advancement, Play <-> Focus mode parity,
  // Type A & Type B interaction rendering without extra sprites, & SceneSyncDiagnostics
  // =========================================================================
  {
    const sharedTurn = AiOrchestrator.resolveAndSanitizeTurn(
      {
        backgroundId: 'lake_shore',
        locationName: 'Black Lake',
        segments: [
          {
            id: 'seg_0',
            backgroundId: 'lake_shore',
            locationName: 'Black Lake',
            narration: 'Hermione leans over the book with you while Ron and Harry watch the water.',
            speaker: 'Hermione Granger',
            text: 'Look closely at the third line.',
            expression: 'focused',
          },
          {
            id: 'seg_1',
            backgroundId: 'library',
            locationName: 'Library',
            sceneUpdate: { transition: true, location: 'Library', reason: 'natural_story' },
            narration: 'Together you and Hermione hurry up into the Library while Ron and Harry stay outside.',
            speaker: 'Hermione Granger',
            text: 'We need the restricted index right away.',
            expression: 'serious',
          },
        ],
        choices: [],
      },
      backgrounds,
      allCharacters,
      null,
      playerProfile,
      activeBook,
      { savedScenes }
    );

    // Rapid advance guard check (presentation stage)
    assert.strictEqual(
      shouldNarrativeClickDismiss({
        isFadingOut: true,
        msSinceLastScroll: 1000,
        selectedTextLength: 0,
        pointerDeltaX: 0,
        pointerDeltaY: 0,
        clickedOnScrollbarTrack: false,
      }),
      false,
      'Click during active fade-out is blocked so rapid clicks cannot skip multiple beats'
    );
    assert.strictEqual(
      resolveStoryPresentationStage({
        isGenerating: false,
        hasNarrative: true,
        isNarrativeDismissed: false,
        hasChoices: false,
      }),
      'NARRATIVE'
    );
    assert.deepStrictEqual(
      computeNarrativeDismissAction({
        hasSpokenDialogue: true,
        hasMoreSegments: true,
        currentSegmentIndex: 0,
      }),
      { type: 'reveal_conversation', nextIsNarrativeDismissed: true }
    );

    // Normal Mode & Focus Mode share the exact same directStoryPlayStage + SceneSyncDiagnostics pipeline:
    const seg0StageNormal = directStoryPlayStage({
      turn: sharedTurn,
      activeSegment: sharedTurn.segments![0],
      authoritativeScene: null,
      allCharacters,
      activeBook,
      playerCharacterProfile: playerProfile,
      isConversationStage: true,
      hasSpokenDialogue: true,
      effectiveSpeaker: 'Hermione Granger',
      effectiveDialogue: sharedTurn.segments![0].text,
      effectiveNarration: sharedTurn.segments![0].narration || '',
    });
    const seg1StageFocus = directStoryPlayStage({
      turn: sharedTurn,
      activeSegment: sharedTurn.segments![1],
      authoritativeScene: null,
      allCharacters,
      activeBook,
      playerCharacterProfile: playerProfile,
      isConversationStage: true,
      hasSpokenDialogue: true,
      effectiveSpeaker: 'Hermione Granger',
      effectiveDialogue: sharedTurn.segments![1].text,
      effectiveNarration: sharedTurn.segments![1].narration || '',
    });

    assert.strictEqual(seg0StageNormal.diagnostics.effectiveBackgroundId, 'lake_shore');
    assert.strictEqual(seg1StageFocus.diagnostics.effectiveBackgroundId, 'library');
    assert.deepStrictEqual(
      seg1StageFocus.renderedCharacters.map((c) => c.characterId),
      ['player_elena', 'hermione'],
      'Beat 1 Library transition renders Player + active speaker Hermione'
    );
    assert.ok(
      !seg1StageFocus.diagnostics.scenePresentCharacterIds.includes('ron') &&
        !seg1StageFocus.diagnostics.scenePresentCharacterIds.includes('harry'),
      'Beat 1 Library transition drops Ron and Harry from internal scene state when they stay outside by the lake'
    );

    // Type A character interaction sprite hides participating sprites and NEVER introduces silent prose bystanders (Ron & Harry)
    const twoPersonInteraction: InteractionAsset = {
      id: 'inter_book_study',
      name: 'Studying with Hermione',
      type: 'character_sprite',
      description: 'Elena and Hermione studying a book together',
      triggerTags: ['book', 'study'],
      participantIds: ['player_elena', 'hermione'],
      blobId: 'inter_blob_1',
      bookId: activeBook.id,
      enabled: true,
      createdAt: 1000,
      updatedAt: 1000,
    };
    const stageWithTypeA = directStoryPlayStage({
      turn: sharedTurn,
      activeSegment: sharedTurn.segments![0],
      authoritativeScene: null,
      allCharacters,
      activeBook,
      playerCharacterProfile: playerProfile,
      isConversationStage: true,
      hasSpokenDialogue: true,
      effectiveSpeaker: 'Hermione Granger',
      effectiveDialogue: sharedTurn.segments![0].text,
      effectiveNarration: sharedTurn.segments![0].narration || '',
      activeInteraction: {
        interactionId: twoPersonInteraction.id,
        interactionName: twoPersonInteraction.name,
        interactionType: 'character_sprite',
        participantIds: ['player_elena', 'hermione'],
        lifecycleState: 'active',
      },
      allInteractions: [twoPersonInteraction],
    });
    assert.strictEqual(stageWithTypeA.activeInteractionRender?.mode, 'character_sprite');
    assert.deepStrictEqual(
      stageWithTypeA.renderedCharacters.map((c) => c.characterId),
      [],
      'Type A hides participating pair sprites cleanly and does NOT introduce silent Ron or Harry sprites'
    );

    // Type B full-scene interaction renders full-scene composition without any ordinary character sprites
    const fullSceneInteraction: InteractionAsset = {
      id: 'inter_lakeside_full',
      name: 'Studying at the Stone Bench',
      type: 'full_scene',
      description: 'Full scene composition of Elena and Hermione studying by the lake',
      triggerTags: ['bench', 'book'],
      participantIds: ['player_elena', 'hermione'],
      blobId: 'inter_blob_2',
      bookId: activeBook.id,
      enabled: true,
      createdAt: 1000,
      updatedAt: 1000,
    };
    const stageWithTypeB = directStoryPlayStage({
      turn: sharedTurn,
      activeSegment: sharedTurn.segments![0],
      authoritativeScene: null,
      allCharacters,
      activeBook,
      playerCharacterProfile: playerProfile,
      isConversationStage: true,
      hasSpokenDialogue: true,
      effectiveSpeaker: 'Hermione Granger',
      effectiveDialogue: sharedTurn.segments![0].text,
      effectiveNarration: sharedTurn.segments![0].narration || '',
      activeInteraction: {
        interactionId: fullSceneInteraction.id,
        interactionName: fullSceneInteraction.name,
        interactionType: 'full_scene',
        participantIds: ['player_elena', 'hermione'],
        lifecycleState: 'active',
      },
      allInteractions: [fullSceneInteraction],
    });
    assert.strictEqual(stageWithTypeB.activeInteractionRender?.mode, 'full_scene');
    assert.strictEqual(
      stageWithTypeB.renderedCharacters.length,
      0,
      'Type B full-scene interaction suppresses all ordinary character sprites cleanly'
    );

    // Verify SceneSyncDiagnostics verifies background + 2-character presentation cast match cleanly
    const syncDiagMatched = buildSceneSyncDiagnostics({
      beatId: 'seg_0',
      segmentIndex: 0,
      totalSegments: 2,
      expectedBackgroundId: 'lake_shore',
      expectedBackgroundName: 'Black Lake',
      currentBackground: backgrounds[1],
      beatSceneState: sharedTurn.segments![0].beatSceneState,
      stageDiagnostics: seg0StageNormal.diagnostics,
      stagedCharacters: seg0StageNormal.renderedCharacters,
      allCharacters,
    });
    assert.strictEqual(syncDiagMatched.backgroundMatch, true);
    assert.strictEqual(syncDiagMatched.charactersMatch, true);
    assert.strictEqual(syncDiagMatched.skippedOrFailedUpdates.length, 0);

    // Verify StoryEngine mounts a SINGLE shared StageRenderer + exposes SceneSyncDiagnostics for BOTH Normal & Focus Mode
    const engineSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/StoryEngine/StoryEngine.tsx'),
      'utf-8'
    );
    assert.ok(
      engineSrc.includes('__NOVELCRAFT_SCENE_SYNC_DIAGNOSTICS__') &&
        engineSrc.includes('beat-scene-sync-diagnostics') &&
        engineSrc.includes('onRenderSnapshotChange={setStageRenderSnapshot}'),
      'StoryEngine connects StageRenderer snapshots and exposes SceneSyncDiagnostics in Inspector & window global'
    );
  }

  console.log('✅ All 7 Beat-to-Scene Synchronization tests (Gemini/DeepSeek parity, multi-occupants, transitions, rapid advance, Play/Focus modes & diagnostics) passed.');
}

runTests();
