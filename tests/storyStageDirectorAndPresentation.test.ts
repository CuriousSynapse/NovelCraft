import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import {
  BookRecord,
  CharacterAsset,
  ImportedStoryRecord,
  PlayerCharacterProfile,
  SceneConfig,
  StoryTurn,
} from '../src/types/vn';
import {
  findAuthoritativeSceneForPlay,
  isStarterSceneEligibleForAutoPlay,
} from '../src/services/scenePersistenceService';
import {
  MAX_VISIBLE_STAGE_CHARACTERS,
  PROTAGONIST_LEFT_X,
  PARTNER_RIGHT_X,
  directStoryPlayStage,
  getAvailableCharacterExpressions,
  resolveProtagonistDynamicExpression,
  resolveValidExpressionForCharacter,
} from '../src/services/storyStageDirector';
import { DeepSeekParser } from '../src/services/deepseekParser';
import { restoreTurnStateFromStory } from '../src/services/storyProgressionController';
import { AiOrchestrator } from '../src/services/aiOrchestrator';

function makeChar(
  id: string,
  name: string,
  expressions: string[],
  extra?: Partial<CharacterAsset>
): CharacterAsset {
  const exprRecord: CharacterAsset['expressions'] = {};
  for (const slug of expressions) {
    exprRecord[slug] = {
      expression: slug,
      label: slug.charAt(0).toUpperCase() + slug.slice(1),
      blobId: `blob_${id}_${slug}`,
      mimeType: 'image/png',
      updatedAt: 1000,
    };
  }
  return {
    id,
    name,
    defaultExpression: expressions[0] || 'neutral',
    defaultScale: 1,
    defaultPosition: 'right',
    updatedAt: 1000,
    expressions: exprRecord,
    ...extra,
  };
}

function runTests() {
  console.log('Running StoryPlay Stage Director, Deduplication, Protagonist Expressions & Starter Leakage tests...');

  // =========================================================================
  // PART 0: Starter Scene Leakage Prevention (Hermione & Draco on Localhost)
  // =========================================================================
  {
    const starterScene: SceneConfig = {
      id: 'scene_confrontation_night',
      name: 'Midnight Confrontation',
      backgroundId: 'bedroom_night',
      lighting: 'night',
      characters: [
        { characterId: 'draco', expression: 'uncertain', position: 'right', x: 78, y: 0, scale: 1 },
        { characterId: 'hermione', expression: 'neutral', position: 'left', x: 22, y: 0, scale: 1 },
      ],
      createdAt: 1000,
      updatedAt: 2000,
    };

    const unrelatedUserBook: BookRecord = {
      id: 'book_custom_cyberpunk',
      title: 'Neon Rain',
      description: 'Custom book',
      genre: 'Sci-Fi',
      universe: 'Original',
      status: 'in_progress',
      activeStoryId: 'story_cyberpunk',
      characterIds: ['kael', 'lyra'],
      backgroundIds: ['neon_alley'],
      sceneIds: [],
      createdAt: 1000,
      updatedAt: 2000,
      lastPlayedAt: 2000,
    };

    assert.strictEqual(
      isStarterSceneEligibleForAutoPlay(starterScene, unrelatedUserBook),
      false,
      'Unowned starter scene must NOT auto-adopt for an unrelated user book'
    );

    const resolvedEmptyBg = findAuthoritativeSceneForPlay([starterScene], unrelatedUserBook, {
      backgroundId: '',
    });
    assert.strictEqual(
      resolvedEmptyBg,
      null,
      'Empty backgroundId in user book must NOT fall back to seeded scene_confrontation_night (Draco & Hermione)'
    );

    const resolvedDefaultBg = findAuthoritativeSceneForPlay([starterScene], unrelatedUserBook, {
      backgroundId: 'default_bg',
    });
    assert.strictEqual(
      resolvedDefaultBg,
      null,
      'Placeholder default_bg in user book must NOT adopt seeded starter scene'
    );

    const resolvedAccidentalBedroom = findAuthoritativeSceneForPlay([starterScene], unrelatedUserBook, {
      backgroundId: 'bedroom_night',
    });
    assert.strictEqual(
      resolvedAccidentalBedroom,
      null,
      'Unrelated user book with generic bedroom_night must NOT silently inherit Draco/Hermione starter scene'
    );

    // Explicitly linked starter scene or starter characters MUST STILL WORK (never globally hide Draco/Hermione)
    const explicitStarterBook: BookRecord = {
      id: 'book_hogwarts',
      title: 'Hogwarts Nights',
      description: 'Hogwarts story',
      genre: 'Fantasy',
      universe: 'Hogwarts',
      status: 'in_progress',
      activeStoryId: 'story_hogwarts',
      characterIds: ['draco', 'hermione'],
      backgroundIds: ['bedroom_night'],
      sceneIds: ['scene_confrontation_night'],
      createdAt: 1000,
      updatedAt: 2000,
      lastPlayedAt: 2000,
    };

    const resolvedExplicit = findAuthoritativeSceneForPlay([starterScene], explicitStarterBook, {
      explicitSceneId: 'scene_confrontation_night',
      backgroundId: 'bedroom_night',
    });
    assert.strictEqual(
      resolvedExplicit?.id,
      'scene_confrontation_night',
      'Books that explicitly own/link starter scenes continue to load Draco & Hermione normally'
    );
  }

  // =========================================================================
  // PART 1: Duplicate Narrative / Dialogue Prevention & Reload Preservation
  // =========================================================================
  {
    // 1A: Exact / punctuation / smart-quote normalized duplicate -> keep in narrative, suppress dialogue duplicate
    const dup1 = DeepSeekParser.deduplicateNarrativeAndDialogue(
      'The heavy oak door creaks open, spilling pale moonlight across the floor.',
      '“The heavy oak door creaks open, spilling pale moonlight across the floor.”'
    );
    assert.ok(dup1.narration && dup1.narration.includes('heavy oak door'));
    assert.strictEqual(dup1.dialogue, '', 'Duplicate dialogue echoing narration must be suppressed');

    // 1B: Dialogue prefixed with duplicated narration -> strip leading narration from dialogue
    const dup2 = DeepSeekParser.deduplicateNarrativeAndDialogue(
      'She hesitates at the threshold before stepping inside.',
      'She hesitates at the threshold before stepping inside. "I thought you were already asleep."'
    );
    assert.strictEqual(dup2.narration, 'She hesitates at the threshold before stepping inside.');
    assert.strictEqual(
      dup2.dialogue,
      'I thought you were already asleep.',
      'Duplicated leading narration should be stripped cleanly from spoken dialogue'
    );

    // 1C: Narration echoing spoken dialogue in quotes -> strip echoed quote from narration
    const dup3 = DeepSeekParser.deduplicateNarrativeAndDialogue(
      'Kael lowers his lantern. "We only have ten minutes before the patrol returns."',
      'We only have ten minutes before the patrol returns.'
    );
    assert.strictEqual(dup3.narration, 'Kael lowers his lantern.');
    assert.strictEqual(dup3.dialogue, 'We only have ten minutes before the patrol returns.');

    // 1D: DeepSeek live response with duplicated top-level narrative AND dialogue[0].narrative + consecutive narrative blocks
    const rawDuplicatedPayload = JSON.stringify({
      narrative: 'Rain drums relentlessly against the glass dome.',
      protagonistExpression: 'uncertain',
      dialogue: [
        {
          speaker: 'Narrator',
          narrative: 'Rain drums relentlessly against the glass dome.',
          text: '',
        },
        {
          speaker: 'Narrator',
          narrative: 'Down below, the harbour lamps flicker one by one.',
          text: '',
        },
        {
          speaker: 'Lyra',
          expression: 'serious',
          protagonistExpression: 'surprised',
          narrative: 'Lyra turns toward you with a folded letter.',
          text: 'Lyra turns toward you with a folded letter. "You need to read this right now."',
        },
      ],
      choices: [{ text: 'Take the letter' }],
    });

    const sanitized = DeepSeekParser.sanitizeLiveResponse({
      choices: [{ message: { content: rawDuplicatedPayload } }],
    });
    assert.ok(sanitized.segments && sanitized.segments.length === 3, 'Should keep 2 distinct narrative beats + 1 dialogue beat without duplicating beat 1');
    assert.strictEqual(sanitized.segments[0].narration, 'Rain drums relentlessly against the glass dome.');
    assert.strictEqual(sanitized.segments[0].text, '');
    assert.strictEqual(sanitized.segments[1].narration, 'Down below, the harbour lamps flicker one by one.');
    assert.strictEqual(sanitized.segments[1].text, '');
    assert.strictEqual(sanitized.segments[2].speaker, 'Lyra');
    assert.strictEqual(sanitized.segments[2].narration, 'Lyra turns toward you with a folded letter.');
    assert.strictEqual(sanitized.segments[2].text, 'You need to read this right now.');
    assert.strictEqual(sanitized.segments[2].protagonistExpression, 'surprised');

    // 1E: Reload restoration via restoreTurnStateFromStory cleans legacy duplicate narrative/dialogue without losing history
    const legacyStory: ImportedStoryRecord = {
      id: 'story_legacy_dup',
      title: 'Legacy Test',
      transcriptFileName: 'legacy.json',
      originalTranscriptJson: '{}',
      hasStoryBible: false,
      originalStoryBibleText: '',
      editedStoryBibleText: '',
      parsedMessages: [
        {
          id: 'm1',
          role: 'assistant',
          speaker: 'Lyra',
          content: 'The clock strikes midnight.',
          narrative: 'The clock strikes midnight.',
        },
      ],
      editableSummary: 'Summary',
      detectedCharacters: ['Lyra'],
      extractedCharacterProfiles: [],
      potentialConflicts: [],
      extractedContinuityRules: [],
      continuationPoint: {
        lastSpeaker: 'Lyra',
        lastDialogue: 'The clock strikes midnight.',
        narration: 'The clock strikes midnight.',
        locationName: 'Clocktower',
        backgroundId: 'clocktower',
        characters: [],
        choices: [],
        protagonistExpression: 'worried',
      },
      createdAt: 1000,
      updatedAt: 2000,
    };

    const restored = restoreTurnStateFromStory(legacyStory, []);
    assert.strictEqual(restored.turn.narration, 'The clock strikes midnight.');
    assert.strictEqual(restored.turn.dialogue, '', 'Reloaded turn must not duplicate identical narration in dialogue');
    assert.strictEqual(restored.turn.protagonistExpression, 'worried');
  }

  // =========================================================================
  // PART 2: Dynamic Protagonist Expressions (Strictly Existing Assets Only)
  // =========================================================================
  {
    const protagonist = makeChar(
      'mc_aria',
      'Aria Vance',
      ['neutral', 'happy', 'angry', 'sad', 'surprised', 'uncertain'],
      { role: 'protagonist' }
    );
    const available = getAvailableCharacterExpressions(protagonist);
    assert.deepStrictEqual(available, ['neutral', 'happy', 'angry', 'sad', 'surprised', 'uncertain']);

    // Semantic closeness: 'embarrassed' is NOT in Aria's asset library -> maps cleanly to existing 'uncertain'
    const mappedEmbarrassed = resolveValidExpressionForCharacter(protagonist, 'embarrassed');
    assert.ok(
      available.includes(mappedEmbarrassed),
      `Resolved expression (${mappedEmbarrassed}) must strictly exist in protagonist asset library`
    );
    assert.strictEqual(mappedEmbarrassed, 'uncertain');

    // Nonexistent random label falls back safely without inventing an ID
    const mappedUnknown = resolveValidExpressionForCharacter(protagonist, 'cosmic_transcendence', {
      fallbackExpression: 'happy',
    });
    assert.strictEqual(mappedUnknown, 'happy');

    // Structured protagonistExpression from AI takes top priority
    const turnWithMeta: StoryTurn = {
      backgroundId: 'library',
      characters: [{ characterId: 'mc_aria', expression: 'neutral', position: 'left' }],
      speaker: 'Lyra',
      dialogue: 'Did you really hide the cipher in plain sight?',
      narration: 'Lyra raises an eyebrow across the desk.',
      protagonistExpression: 'surprised',
      choices: [],
    };
    const expr1 = resolveProtagonistDynamicExpression({
      protagonist,
      turn: turnWithMeta,
      turnProtagonistPlacement: turnWithMeta.characters[0],
      previousExpression: 'neutral',
    });
    assert.strictEqual(expr1.resolved, 'surprised');

    // Contextual fallback inference when AI omits protagonistExpression
    const turnWithContextOnly: StoryTurn = {
      backgroundId: 'library',
      characters: [{ characterId: 'mc_aria', expression: 'neutral', position: 'left' }],
      speaker: 'Lyra',
      dialogue: 'You left your journal open on the table.',
      narration: 'Your cheeks turn red and you stammer for an excuse.',
      choices: [],
    };
    const expr2 = resolveProtagonistDynamicExpression({
      protagonist,
      turn: turnWithContextOnly,
      turnProtagonistPlacement: turnWithContextOnly.characters[0],
      previousExpression: 'neutral',
    });
    assert.strictEqual(expr2.requested, 'embarrassed');
    assert.strictEqual(expr2.resolved, 'uncertain', 'Contextual emotion maps to closest existing protagonist sprite');

    // No flicker on plain neutral beat
    const turnNeutral: StoryTurn = {
      backgroundId: 'library',
      characters: [{ characterId: 'mc_aria', expression: 'neutral', position: 'left' }],
      speaker: 'Lyra',
      dialogue: 'The ledger is on the third shelf.',
      narration: 'Dust drifts lazily through the window.',
      choices: [],
    };
    const expr3 = resolveProtagonistDynamicExpression({
      protagonist,
      turn: turnNeutral,
      turnProtagonistPlacement: turnNeutral.characters[0],
      previousExpression: 'happy',
    });
    assert.strictEqual(expr3.resolved, 'neutral');

    // AiOrchestrator.resolveAndSanitizeTurn populates protagonistExpression when AI returns it
    const sanitizedTurn = AiOrchestrator.resolveAndSanitizeTurn(
      {
        backgroundId: 'library',
        narration: 'Aria gasps at the shattered seal.',
        speaker: 'Lyra',
        dialogue: 'Someone broke in before we arrived.',
        protagonistExpression: 'shocked',
        characters: [
          { characterId: 'mc_aria', expression: 'neutral', position: 'left' },
          { characterId: 'lyra', expression: 'serious', position: 'right' },
        ],
        choices: [],
      },
      [],
      [protagonist, makeChar('lyra', 'Lyra', ['neutral', 'serious'])],
      undefined,
      {
        name: 'Aria Vance',
        attributes: { role: 'Investigator' },
        confirmedAt: 1000,
      }
    );
    assert.strictEqual(sanitizedTurn.protagonistExpression, 'surprised');
  }

  // =========================================================================
  // PART 3: 2-Character StoryPlay Staging Director (Rules A, B, C, D)
  // =========================================================================
  {
    const protagonist = makeChar(
      'mc_aria',
      'Aria Vance',
      ['neutral', 'happy', 'angry', 'surprised', 'uncertain'],
      {
        role: 'protagonist',
        defaultStaging: { x: 18, y: 4, scale: 1.12, flipped: false },
      }
    );
    const npcLyra = makeChar('lyra', 'Lyra Chen', ['neutral', 'happy', 'serious'], {
      defaultStaging: { x: 81, y: 2, scale: 1.05, flipped: true },
    });
    const npcKael = makeChar('kael', 'Kael Mercer', ['neutral', 'angry', 'smirk'], {
      defaultStaging: { x: 76, y: 0, scale: 1.0, flipped: false },
    });
    const npcSoren = makeChar('soren', 'Soren Vale', ['neutral', 'sad']);
    const npcMira = makeChar('mira', 'Mira Sato', ['neutral', 'happy']);
    const allChars = [protagonist, npcLyra, npcKael, npcSoren, npcMira];
    const playerProfile: PlayerCharacterProfile = {
      name: 'Aria Vance',
      attributes: { role: 'Protagonist' },
      confirmedAt: 1000,
    };

    // RULE A + RULE B: 5 characters physically present in scene, protagonist interacting with Lyra ->
    // Internal scene tracking preserves all 5 occupants, while visual presentation enforces MAX_VISIBLE_STAGE_CHARACTERS = 2:
    // Protagonist on LEFT (preserving saved left x=18, y=4, scale=1.12) and ONLY active speaking NPC Lyra on RIGHT (preserving saved right x=81, scale=1.05).
    const crowdedTurn: StoryTurn = {
      backgroundId: 'grand_hall',
      characters: [
        { characterId: 'mc_aria', expression: 'neutral', position: 'left' },
        { characterId: 'lyra', expression: 'happy', position: 'right', isSpeaking: true },
        { characterId: 'kael', expression: 'neutral', position: 'center' },
        { characterId: 'soren', expression: 'neutral', position: 'left' },
        { characterId: 'mira', expression: 'neutral', position: 'right' },
      ],
      speaker: 'Lyra Chen',
      dialogue: 'Aria, you made it just in time for the briefing!',
      narration: 'You smile warmly as you step into the hall. Lyra waves eagerly.',
      protagonistExpression: 'happy',
      choices: [],
    };

    const resultAB = directStoryPlayStage({
      turn: crowdedTurn,
      authoritativeScene: null,
      allCharacters: allChars,
      playerCharacterProfile: playerProfile,
      isConversationStage: true,
      hasSpokenDialogue: true,
      effectiveSpeaker: 'Lyra Chen',
      effectiveDialogue: crowdedTurn.dialogue,
      effectiveNarration: crowdedTurn.narration || '',
    });

    assert.strictEqual(MAX_VISIBLE_STAGE_CHARACTERS, 2);
    assert.strictEqual(
      resultAB.renderedCharacters.length,
      2,
      'Rule A: Multi-character beat visually renders ONLY Protagonist + 1 active speaking NPC (MAX_VISIBLE_STAGE_CHARACTERS = 2)'
    );
    assert.deepStrictEqual(resultAB.diagnostics.renderedCharacterIds, ['mc_aria', 'lyra']);
    assert.strictEqual(resultAB.diagnostics.bookCharacterIds.length, 5);
    assert.strictEqual(resultAB.diagnostics.scenePresentCharacterIds.length, 5);
    assert.strictEqual(resultAB.diagnostics.conversationMode, 'protagonist_and_partner');

    const leftSprite = resultAB.renderedCharacters[0];
    const rightSprite = resultAB.renderedCharacters[1];
    assert.strictEqual(leftSprite.characterId, 'mc_aria', 'Rule B: Protagonist renders on LEFT');
    assert.strictEqual(leftSprite.x, 18, 'Preserves saved custom left x coordinate');
    assert.strictEqual(leftSprite.y, 4, 'Preserves saved custom y offset');
    assert.strictEqual(leftSprite.scale, 1.12, 'Preserves saved custom scale');
    assert.strictEqual(leftSprite.expression, 'happy', 'Applies dynamic protagonist expression');

    assert.strictEqual(rightSprite.characterId, 'lyra', 'Rule B: Active NPC renders on RIGHT');
    assert.strictEqual(rightSprite.x, 81, 'Preserves saved custom right x coordinate');
    assert.strictEqual(rightSprite.scale, 1.05, 'Preserves saved custom NPC scale');
    assert.strictEqual(rightSprite.flipped, true, 'Preserves saved flip state');
    assert.strictEqual(rightSprite.isSpeaking, true);

    // RULE C: NPC-only conversation (Kael and Lyra arguing with each other; protagonist NOT involved)
    // -> Protagonist temporarily hidden; ONLY speaking NPC rendered on RIGHT (1 sprite), switching smoothly
    const npcOnlyTurn: StoryTurn = {
      backgroundId: 'grand_hall',
      characters: [
        { characterId: 'mc_aria', expression: 'neutral', position: 'left' },
        { characterId: 'kael', expression: 'angry', position: 'right' },
        { characterId: 'lyra', expression: 'serious', position: 'right' },
      ],
      segments: [
        {
          id: 'seg_0',
          speaker: 'Kael Mercer',
          characterId: 'kael',
          expression: 'angry',
          text: 'Lyra, the northern gate is already compromised!',
        },
        {
          id: 'seg_1',
          speaker: 'Lyra Chen',
          characterId: 'lyra',
          expression: 'serious',
          text: 'Then stop shouting, Kael, and seal the vault doors.',
        },
      ],
      speaker: 'Kael Mercer',
      dialogue: 'Lyra, the northern gate is already compromised!',
      narration: '',
      choices: [],
    };

    const npcOnlySeg0 = directStoryPlayStage({
      turn: npcOnlyTurn,
      activeSegment: npcOnlyTurn.segments![0],
      authoritativeScene: null,
      allCharacters: allChars,
      playerCharacterProfile: playerProfile,
      isConversationStage: true,
      hasSpokenDialogue: true,
      effectiveSpeaker: 'Kael Mercer',
      effectiveDialogue: npcOnlyTurn.segments![0].text,
      effectiveNarration: '',
    });

    assert.strictEqual(npcOnlySeg0.diagnostics.conversationMode, 'npc_only_speaker');
    assert.strictEqual(
      npcOnlySeg0.renderedCharacters.length,
      1,
      'Rule C: Only currently speaking NPC is visible when NPCs talk among themselves'
    );
    assert.strictEqual(npcOnlySeg0.renderedCharacters[0].characterId, 'kael');
    assert.ok((npcOnlySeg0.renderedCharacters[0].x ?? 0) > 55, 'Rule C: Speaking NPC appears on RIGHT side');
    assert.strictEqual(npcOnlySeg0.renderedCharacters[0].expression, 'angry');

    // Advance to segment 1 where Lyra responds to Kael -> smoothly switches to ONLY Lyra on RIGHT
    const npcOnlySeg1 = directStoryPlayStage({
      turn: npcOnlyTurn,
      activeSegment: npcOnlyTurn.segments![1],
      authoritativeScene: null,
      allCharacters: allChars,
      playerCharacterProfile: playerProfile,
      isConversationStage: true,
      hasSpokenDialogue: true,
      effectiveSpeaker: 'Lyra Chen',
      effectiveDialogue: npcOnlyTurn.segments![1].text,
      effectiveNarration: '',
    });

    assert.strictEqual(npcOnlySeg1.diagnostics.conversationMode, 'npc_only_speaker');
    assert.strictEqual(npcOnlySeg1.renderedCharacters.length, 1);
    assert.strictEqual(npcOnlySeg1.renderedCharacters[0].characterId, 'lyra');
    assert.ok((npcOnlySeg1.renderedCharacters[0].x ?? 0) > 55, 'Rule C: Switching speaker keeps active NPC on RIGHT');
    assert.strictEqual(npcOnlySeg1.renderedCharacters[0].expression, 'serious');

    // RULE D: Scene transition to a new scene recalculates cast strictly from new scene & preserves saved positions when reappearing
    const newSceneTurn: StoryTurn = {
      backgroundId: 'rooftop_rain',
      characters: [
        { characterId: 'mc_aria', expression: 'neutral', position: 'left' },
        { characterId: 'soren', expression: 'sad', position: 'right', isSpeaking: true },
      ],
      speaker: 'Soren Vale',
      dialogue: 'You came up here in the storm too?',
      narration: 'Cold wind sweeps across the empty rooftop.',
      choices: [],
    };

    const resultSceneD = directStoryPlayStage({
      turn: newSceneTurn,
      authoritativeScene: null,
      allCharacters: allChars,
      playerCharacterProfile: playerProfile,
      isConversationStage: true,
      hasSpokenDialogue: true,
      effectiveSpeaker: 'Soren Vale',
      effectiveDialogue: newSceneTurn.dialogue,
      effectiveNarration: newSceneTurn.narration || '',
    });

    assert.deepStrictEqual(
      resultSceneD.diagnostics.renderedCharacterIds,
      ['mc_aria', 'soren'],
      'Rule D: New scene renders only characters present in the new scene (no carry-over from previous scene)'
    );
    assert.strictEqual(
      resultSceneD.renderedCharacters[0].x,
      18,
      'Rule D: Protagonist preserves saved left position on scene transition'
    );
    assert.strictEqual(
      resultSceneD.renderedCharacters[1].x,
      PARTNER_RIGHT_X,
      'Rule D: New NPC without custom right override defaults cleanly to PARTNER_RIGHT_X (78%)'
    );
    assert.strictEqual(PROTAGONIST_LEFT_X, 22);
  }

  // =========================================================================
  // PART 4: Narrative Overlay Wider Frameless Mist & Dialogue Box Preservation
  // =========================================================================
  {
    const overlayPath = path.resolve(process.cwd(), 'src/components/Stage/StageNarrationOverlay.tsx');
    const overlaySource = fs.readFileSync(overlayPath, 'utf-8');
    const enginePath = path.resolve(process.cwd(), 'src/components/StoryEngine/StoryEngine.tsx');
    const engineSource = fs.readFileSync(enginePath, 'utf-8');

    // Wider responsive width (~75-85% desktop) and wider readable line measure
    assert.ok(
      overlaySource.includes('lg:w-[80%]') &&
        overlaySource.includes('max-w-6xl') &&
        overlaySource.includes('max-w-[78ch]'),
      'Narration overlay must be significantly wider (~80% desktop width, max-w-6xl, 78ch prose)'
    );

    // Completely frameless diffused atmospheric mist (no solid dark card / border / rounded box edge)
    assert.ok(
      overlaySource.includes('radial-gradient(ellipse') &&
        !overlaySource.includes('rounded-[48px]') &&
        !overlaySource.includes('bg-slate-950/68') &&
        !overlaySource.includes('border border-slate-700'),
      'Narration overlay must use frameless diffused radial mist without rectangular/pill card edges'
    );

    // StoryEngine integrates Stage Director and Stage & Cast Diagnostics inside Active Story Context Inspector
    assert.ok(
      engineSource.includes('directStoryPlayStage') &&
        engineSource.includes('Stage &amp; Cast Resolution Diagnostics') &&
        engineSource.includes('DeepSeekParser.deduplicateNarrativeAndDialogue'),
      'StoryEngine integrates directStoryPlayStage, render deduplication, and inspector diagnostics'
    );
  }

  console.log('✅ All StoryPlay Stage Director, Deduplication, Protagonist Expressions & Presentation tests passed.');
}

runTests();
