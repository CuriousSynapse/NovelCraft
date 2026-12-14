import {
  ActiveInteractionState,
  BookRecord,
  CharacterAsset,
  ImportedStoryRecord,
  InteractionAsset,
  InteractionAssetType,
  PlayerCharacterProfile,
  SceneCharacterPlacement,
  SceneConfig,
  StoryBeatSegment,
  StoryTurn,
} from '../types/vn';
import {
  isNonSpriteSpeaker,
  normalizeComparisonKey,
  resolveCharacterAsset,
} from './assetMatcher';
import {
  analyzeCharacterBeatEmotion,
  ExpressionSelectionDiagnostic,
  extractCharacterAttributableNarration,
  extractProtagonistAttributablePlayerAction,
  findPriorSegmentExpressionForCharacter,
  getAvailableCharacterExpressions,
  resolveValidExpressionForCharacter,
  selectCharacterExpressionForBeat,
} from './expressionSelectionService';
import {
  getCanonicalStagingKey,
  resolveCharacterStaging,
  resolveStagePlacementsForPlay,
} from './characterStagingService';
import {
  DEFAULT_CHARACTER_SCALE,
  DEFAULT_CHARACTER_X,
  DEFAULT_CHARACTER_Y,
  getPositionPresetX,
} from './stagePositioning';
import { STARTER_SCENE_IDS } from './scenePersistenceService';
import { DEFAULT_OUTFIT_SENTINEL, resolveCharacterSpriteForStage } from './characterAgeService';
import {
  detectSceneOutfitContext,
  shouldIgnoreLegacyStaleOutfit,
} from './characterOutfitService';
import {
  classifyLocationIndoorOutdoor,
  resolveBookSeason,
  resolveSeasonalOutfitAndOuterwear,
} from './seasonalOutfitService';
import {
  filterInteractionsForBook,
  isProtagonistParticipantRef,
} from './interactionAssetService';
import {
  isGenericPlayerRoleLabel,
  isPlayerReference,
  isPlayerSpriteVisibleForBook,
  resolveCharacterAssetWithPlayer,
  resolvePlayerCharacterIdentity,
  resolvePlayerSpeakerName,
} from './playerCharacterProfileService';

export { getAvailableCharacterExpressions, resolveValidExpressionForCharacter };
export type { ExpressionSelectionDiagnostic };

export const MAX_VISIBLE_STAGE_CHARACTERS = 2;
export const PROTAGONIST_LEFT_X = getPositionPresetX('left'); // 22%
export const PARTNER_RIGHT_X = DEFAULT_CHARACTER_X; // 78%

export type StoryStageConversationMode =
  | 'protagonist_and_partner'
  | 'protagonist_solo'
  | 'npc_only_speaker'
  | 'narration_cast';

export interface StoryPlayStageDiagnostics {
  activeSceneId: string | null;
  activeSceneSource: 'book_owned' | 'starter_template' | 'none';
  effectiveBackgroundId: string;
  bookCharacterIds: string[];
  sceneAssignedCharacterIds: string[];
  scenePresentCharacterIds: string[];
  conversationParticipantIds: string[];
  renderedCharacterIds: string[];
  renderedSlots: Array<{
    characterId: string;
    characterName: string;
    slot: 'LEFT' | 'RIGHT';
    x: number;
    expression: string;
    isProtagonist: boolean;
    isSpeaking: boolean;
  }>;
  expressionDiagnostics: ExpressionSelectionDiagnostic[];
  conversationMode: StoryStageConversationMode;
  activeSpeaker: string;
  protagonistId: string | null;
  protagonistName: string | null;
  protagonistRequestedExpression: string | null;
  protagonistResolvedExpression: string | null;
  protagonistAvailableExpressions: string[];
  playerSpriteHidden?: boolean;
}

export interface ActiveInteractionRenderState {
  interaction: InteractionAsset;
  mode: InteractionAssetType;
  isSpeaking: boolean;
  speakerParticipantNames: string[];
}

export interface DirectStoryPlayStageResult {
  renderedCharacters: SceneCharacterPlacement[];
  protagonistResolvedExpression: string | null;
  resolvedCharacterExpressions: Record<string, string>;
  activeInteractionRender?: ActiveInteractionRenderState | null;
  diagnostics: StoryPlayStageDiagnostics;
}



/**
 * Identifies the protagonist's registered CharacterAsset (if one exists in the book/library)
 * using the unified player identity resolver without mutating any stored records.
 */
export function identifyProtagonistCharacter(
  allCharacters: CharacterAsset[],
  playerProfile?: PlayerCharacterProfile | null,
  activeBook?: BookRecord | null,
  activeStory?: ImportedStoryRecord | null
): CharacterAsset | null {
  return resolvePlayerCharacterIdentity({
    characters: allCharacters,
    playerCharacterProfile: playerProfile,
    activeBook,
    activeStory,
  }).character;
}

function matchesCharacter(
  nameOrId: string | undefined | null,
  char: CharacterAsset | null | undefined,
  treatGenericPlayerRolesAsMatch = false
): boolean {
  if (!nameOrId || !char) return false;
  if (treatGenericPlayerRolesAsMatch && isGenericPlayerRoleLabel(nameOrId)) return true;
  const target = normalizeComparisonKey(nameOrId);
  if (!target) return false;
  if (normalizeComparisonKey(char.id) === target) return true;
  if (normalizeComparisonKey(char.name) === target) return true;
  const firstName = normalizeComparisonKey(char.name.split(/\s+/)[0] || '');
  if (firstName && firstName.length >= 3 && firstName === target) return true;
  if (char.aliases && char.aliases.some((a) => normalizeComparisonKey(a) === target)) return true;
  return false;
}

/**
 * Infers a protagonist emotional reaction ONLY when structured AI metadata (validated against
 * protagonist's own attributable prose/action) specifies it OR clear self-attributed cues exist
 * in the protagonist's own actions, spoken dialogue, or explicit player action.
 * Never infers protagonist emotion from NPC laughter, humorous room mood, or NPC lines addressing "you".
 */
export function resolveProtagonistDynamicExpression(params: {
  protagonist: CharacterAsset;
  activeSegment?: StoryBeatSegment | null;
  turn: StoryTurn;
  turnProtagonistPlacement?: SceneCharacterPlacement | null;
  playerAction?: string;
  previousExpression?: string | null;
  outfitId?: string;
  activeBook?: BookRecord | null;
  allBooks?: BookRecord[];
  allCharacters?: CharacterAsset[];
}): { requested: string | null; resolved: string; diagnostic?: ExpressionSelectionDiagnostic } {
  const {
    protagonist,
    activeSegment,
    turn,
    turnProtagonistPlacement,
    playerAction,
    previousExpression,
    outfitId,
    activeBook,
    allBooks,
    allCharacters = [protagonist],
  } = params;

  const isProtagonistSpeaking = Boolean(
    activeSegment?.speaker
      ? matchesCharacter(activeSegment.speaker, protagonist, true)
      : matchesCharacter(turn.speaker, protagonist, true)
  );

  const activeSegIdx =
    activeSegment && turn.segments
      ? turn.segments.findIndex((s) => s.id === activeSegment.id)
      : 0;
  const isConsecutiveIntraTurnBeat = activeSegIdx > 0;

  const priorSegExpr = isConsecutiveIntraTurnBeat
    ? findPriorSegmentExpressionForCharacter(turn, activeSegment, protagonist, true)
    : null;

  // Priority 1: Explicit structured per-segment protagonist expression (or speaker expression when protagonist speaks)
  const explicitCandidate =
    activeSegment?.protagonistExpression ||
    (isProtagonistSpeaking ? activeSegment?.expression : undefined) ||
    priorSegExpr?.expression ||
    turn.protagonistExpression ||
    (turnProtagonistPlacement?.expression &&
    turnProtagonistPlacement.expression.toLowerCase() !== 'neutral'
      ? turnProtagonistPlacement.expression
      : undefined);

  const explicitEmotion =
    activeSegment?.protagonistEmotion ||
    (isProtagonistSpeaking ? activeSegment?.emotion : undefined) ||
    priorSegExpr?.emotion ||
    turn.protagonistEmotion ||
    undefined;

  const beatNarration = (activeSegment ? activeSegment.narration : turn.narration) || '';
  const beatDialogue = (activeSegment ? activeSegment.text : turn.dialogue) || '';

  if (explicitCandidate && explicitCandidate.trim()) {
    const selection = selectCharacterExpressionForBeat({
      character: protagonist,
      isProtagonist: true,
      isSpeaking: isProtagonistSpeaking,
      requestedExpression: explicitCandidate.trim(),
      requestedEmotion: explicitEmotion,
      dialogueText: isProtagonistSpeaking ? beatDialogue : '',
      narrationText: beatNarration,
      playerAction,
      allCharacters,
      previousExpression: isConsecutiveIntraTurnBeat ? previousExpression : null,
      outfitId,
      activeBook,
      allBooks,
      preferPersistenceOnNeutralBeat: Boolean(
        isConsecutiveIntraTurnBeat && (priorSegExpr || previousExpression)
      ),
    });
    return {
      requested: explicitCandidate.trim(),
      resolved: selection.selectedExpression,
      diagnostic: selection.diagnostic,
    };
  }

  // Priority 2: Subject-attributed emotional inference strictly from protagonist's own clauses + dialogue + playerAction
  const protNarration = extractCharacterAttributableNarration(
    beatNarration,
    protagonist,
    true,
    allCharacters
  );
  const protAction = extractProtagonistAttributablePlayerAction(
    playerAction,
    protagonist,
    allCharacters
  );
  const combinedProtAction = [protNarration, protAction].filter(Boolean).join(' ');
  const analysis = analyzeCharacterBeatEmotion({
    dialogueText: isProtagonistSpeaking ? beatDialogue : '',
    characterActionText: combinedProtAction,
  });

  if (analysis.detectedEmotion && analysis.detectedEmotion !== 'neutral') {
    const neutralDefault = resolveValidExpressionForCharacter(
      protagonist,
      protagonist.defaultExpression || 'neutral',
      { outfitId, activeBook, allBooks }
    );
    const resolved = resolveValidExpressionForCharacter(protagonist, analysis.detectedEmotion, {
      outfitId,
      fallbackExpression: neutralDefault,
      activeBook,
      allBooks,
    });
    const spriteInfo = resolveCharacterSpriteForStage(protagonist, resolved, outfitId, {
      book: activeBook,
      allBooks,
    });
    return {
      requested: analysis.detectedEmotion,
      resolved,
      diagnostic: {
        characterId: protagonist.id,
        characterName: protagonist.name,
        isProtagonist: true,
        isSpeaking: isProtagonistSpeaking,
        dialogueBeat: (isProtagonistSpeaking ? beatDialogue : combinedProtAction).slice(0, 140),
        aiRequestedEmotion: explicitEmotion || null,
        aiRequestedExpression: null,
        selectedExpression: resolved,
        resolvedAssetId: spriteInfo.imageBlobId || null,
        availableExpressions: getAvailableCharacterExpressions(protagonist, outfitId, activeBook, allBooks),
        usedFallback: resolved !== analysis.detectedEmotion,
        reason: 'emotion_inferred_from_beat',
        explanation: `Inferred protagonist reaction "${analysis.detectedEmotion}" -> "${resolved}".`,
      },
    };
  }

  // Priority 3: Neutral/default expression (preserve previous only within same turn when prior segment explicitly shifted)
  const stableFallback =
    (isConsecutiveIntraTurnBeat && previousExpression ? previousExpression : null) ||
    protagonist.defaultExpression ||
    'neutral';

  const resolved = resolveValidExpressionForCharacter(protagonist, stableFallback, {
    outfitId,
    fallbackExpression: protagonist.defaultExpression || 'neutral',
    activeBook,
    allBooks,
  });
  const spriteInfo = resolveCharacterSpriteForStage(protagonist, resolved, outfitId, {
    book: activeBook,
    allBooks,
  });

  return {
    requested: null,
    resolved,
    diagnostic: {
      characterId: protagonist.id,
      characterName: protagonist.name,
      isProtagonist: true,
      isSpeaking: isProtagonistSpeaking,
      dialogueBeat: (isProtagonistSpeaking ? beatDialogue : beatNarration).slice(0, 140),
      aiRequestedEmotion: explicitEmotion || null,
      aiRequestedExpression: turnProtagonistPlacement?.expression || null,
      selectedExpression: resolved,
      resolvedAssetId: spriteInfo.imageBlobId || null,
      availableExpressions: getAvailableCharacterExpressions(protagonist, outfitId, activeBook, allBooks),
      usedFallback: resolved !== (turnProtagonistPlacement?.expression || ''),
      reason:
        isConsecutiveIntraTurnBeat && previousExpression
          ? 'preserved_previous_expression'
          : 'default_neutral_fallback',
      explanation: `Protagonist expression set to "${resolved}".`,
    },
  };
}

/**
 * Checks whether spoken dialogue or narration explicitly addresses or involves the protagonist.
 */
function textInvolvesProtagonist(
  text: string,
  protagonist: CharacterAsset | null,
  playerProfile?: PlayerCharacterProfile | null
): boolean {
  if (!text || !text.trim()) return false;
  const namesToCheck: string[] = [];
  const addRealName = (raw?: string | null) => {
    if (!raw || !raw.trim() || isGenericPlayerRoleLabel(raw)) return;
    namesToCheck.push(raw.trim());
    const first = raw.trim().split(/\s+/)[0];
    if (first && first.length >= 3 && !isGenericPlayerRoleLabel(first)) {
      namesToCheck.push(first);
    }
  };
  addRealName(protagonist?.name);
  addRealName(playerProfile?.name);
  for (const alias of protagonist?.aliases || []) {
    if (alias && alias.length >= 3 && !isGenericPlayerRoleLabel(alias)) {
      namesToCheck.push(alias);
    }
  }
  for (const name of namesToCheck) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`\\b${escaped}\\b`, 'i').test(text)) {
      return true;
    }
  }
  return false;
}

/**
 * Checks whether a spoken line directly addresses another NPC by name/alias (vocative cue).
 */
function textAddressesAnotherNpc(
  spokenText: string,
  speakerKey: string,
  otherNpcs: Array<{ key: string; names: string[] }>
): string | null {
  if (!spokenText || !spokenText.trim()) return null;
  for (const npc of otherNpcs) {
    if (npc.key === speakerKey) continue;
    for (const name of npc.names) {
      if (!name || name.length < 3) continue;
      const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      // Direct address patterns: "Draco, ...", "..., Granger.", "Listen, Ron!", "Potter!"
      const vocativeRe = new RegExp(
        `(^|\\s|,|—|-|\\.|!|\\?)${escaped}(,|!|\\?|\\.|\\s|$)`,
        'i'
      );
      if (vocativeRe.test(spokenText)) {
        return npc.key;
      }
    }
  }
  return null;
}

export interface DirectStoryPlayStageParams {
  turn: StoryTurn;
  activeSegment?: StoryBeatSegment | null;
  authoritativeScene: SceneConfig | null;
  allCharacters: CharacterAsset[];
  activeBook?: BookRecord | null;
  allBooks?: BookRecord[];
  activeStory?: ImportedStoryRecord | null;
  playerCharacterProfile?: PlayerCharacterProfile | null;
  storyUpdatedAt?: number;
  isConversationStage: boolean;
  hasSpokenDialogue: boolean;
  effectiveSpeaker: string;
  effectiveDialogue: string;
  effectiveNarration: string;
  explicitSceneMatch?: boolean;
  previousProtagonistExpression?: string | null;
  previousCharacterExpressions?: Record<string, string> | null;
  lastPlayerAction?: string;
  activeInteraction?: ActiveInteractionState | null;
  allInteractions?: InteractionAsset[];
}

/**
 * StoryPlay Stage Director — enforces clean 2-character visual-novel staging while
 * strictly separating:
 *   1. Book-registered characters (unlimited library)
 *   2. Physically present characters in the current scene (recalculated on scene transitions)
 *   3. Actively participating characters in the current conversation exchange
 *   4. Actually rendered characters on screen (ALWAYS <= 2)
 *
 * Rules enforced:
 * - Rule A: Maximum TWO visible character sprites at once (protagonist counts as one).
 * - Rule B: Protagonist participating -> Protagonist on LEFT, relevant active NPC on RIGHT.
 * - Rule C: Only NPCs talking (protagonist not involved) -> Protagonist temporarily hidden;
 *           ONLY currently speaking NPC on RIGHT (updates automatically as speakers switch).
 * - Rule D: Scene transitions -> Uses only characters present in the new scene; never carries
 *           over unrelated characters from previous scenes or unlinked starter templates;
 *           preserves saved positions/scales when a character reappears.
 */
export function directStoryPlayStage(
  params: DirectStoryPlayStageParams
): DirectStoryPlayStageResult {
  const {
    turn,
    activeSegment,
    authoritativeScene,
    allCharacters,
    activeBook,
    allBooks,
    activeStory,
    playerCharacterProfile,
    storyUpdatedAt,
    isConversationStage,
    hasSpokenDialogue,
    effectiveSpeaker,
    effectiveDialogue,
    effectiveNarration,
    explicitSceneMatch = false,
    previousProtagonistExpression = null,
    previousCharacterExpressions = null,
    lastPlayerAction,
    activeInteraction,
    allInteractions = [],
  } = params;

  const playerIdentity = resolvePlayerCharacterIdentity({
    characters: allCharacters,
    playerCharacterProfile,
    activeBook,
    activeStory,
  });
  const protagonist = playerIdentity.character;
  const showPlayerSprite = isPlayerSpriteVisibleForBook(activeBook);
  const protagonistKey = protagonist
    ? getCanonicalStagingKey(protagonist.id, protagonist.name, allCharacters)
    : null;

  const effectiveBeatSceneState =
    activeSegment?.beatSceneState || (!activeSegment ? turn.beatSceneState : undefined);
  const beatTurnCharacters: SceneCharacterPlacement[] =
    activeSegment?.beatSceneState
      ? activeSegment.beatSceneState.presentCharacters
      : activeSegment?.characters && activeSegment.characters.length > 0
      ? activeSegment.characters
      : turn.characters || [];
  const hasBeatAuthoritativeRoster = Boolean(
    activeSegment?.beatSceneState ||
      (activeSegment?.characters && activeSegment.characters.length > 0) ||
      (!activeSegment && turn.beatSceneState)
  );

  const normalizedActiveSpeakerForStaging = resolvePlayerSpeakerName(
    effectiveSpeaker,
    playerIdentity
  );

  // Step 1: Resolve baseline physical scene placements using unified Global Default + Sparse Override pipeline
  const basePlacements = resolveStagePlacementsForPlay({
    turnCharacters: beatTurnCharacters.map((pl) => {
      if (
        protagonist &&
        (isPlayerReference(pl.characterId, playerIdentity) ||
          isPlayerReference(pl.characterName, playerIdentity))
      ) {
        return {
          ...pl,
          characterId: protagonist.id,
          characterName: protagonist.name,
        };
      }
      return pl;
    }),
    authoritativeScene,
    allCharacters,
    activeBook,
    storyUpdatedAt,
    activeSpeaker:
      isConversationStage && hasSpokenDialogue && normalizedActiveSpeakerForStaging
        ? normalizedActiveSpeakerForStaging
        : '__none__',
    explicitSceneMatch,
    allowSceneRosterFallback: !hasBeatAuthoritativeRoster,
  });

  // Deduplicate scenePresentCharacters by canonical key
  const presentMap = new Map<string, SceneCharacterPlacement>();
  for (const pl of basePlacements) {
    const resolvedPl = resolveCharacterAssetWithPlayer(
      pl.characterId,
      pl.characterName,
      allCharacters,
      playerIdentity
    );
    if (
      !resolvedPl &&
      isNonSpriteSpeaker(pl.characterId || pl.characterName, playerIdentity.displayName) &&
      (!pl.characterName || isNonSpriteSpeaker(pl.characterName, playerIdentity.displayName))
    ) {
      continue;
    }
    const effectivePl = resolvedPl
      ? { ...pl, characterId: resolvedPl.id, characterName: resolvedPl.name }
      : pl;
    const key = getCanonicalStagingKey(
      effectivePl.characterId,
      effectivePl.characterName,
      allCharacters
    );
    if (!key) continue;
    if (!presentMap.has(key)) {
      presentMap.set(key, effectivePl);
    }
  }

  // Ensure active segment speaker (if a real character, not Narrator/System) is known in presentMap
  const cleanActiveSpeaker = resolvePlayerSpeakerName(effectiveSpeaker, playerIdentity);
  const activeSpeakerAsset =
    cleanActiveSpeaker && cleanActiveSpeaker.toLowerCase() !== 'narrator'
      ? resolveCharacterAssetWithPlayer(
          activeSegment?.characterId || cleanActiveSpeaker,
          cleanActiveSpeaker,
          allCharacters,
          playerIdentity
        )
      : null;
  const activeSpeakerIsProtagonist = Boolean(
    isPlayerReference(effectiveSpeaker, playerIdentity) ||
      isPlayerReference(cleanActiveSpeaker, playerIdentity) ||
      (activeSegment?.characterId && isPlayerReference(activeSegment.characterId, playerIdentity)) ||
      (protagonist && activeSpeakerAsset && activeSpeakerAsset.id === protagonist.id)
  );

  let activeSpeakerKey: string | null = null;
  if (activeSpeakerIsProtagonist && protagonistKey) {
    activeSpeakerKey = protagonistKey;
  } else if (activeSpeakerAsset) {
    activeSpeakerKey = getCanonicalStagingKey(
      activeSpeakerAsset.id,
      activeSpeakerAsset.name,
      allCharacters
    );
  } else if (
    cleanActiveSpeaker &&
    !isNonSpriteSpeaker(cleanActiveSpeaker, playerIdentity.displayName)
  ) {
    activeSpeakerKey = getCanonicalStagingKey(
      activeSegment?.characterId || cleanActiveSpeaker,
      cleanActiveSpeaker,
      allCharacters
    );
  }

  const turnSceneOutfitSignals = detectSceneOutfitContext({
    backgroundId:
      effectiveBeatSceneState?.locationId ||
      activeSegment?.backgroundId ||
      turn.backgroundId,
    locationName:
      effectiveBeatSceneState?.locationName ||
      activeSegment?.locationName ||
      turn.locationName,
    locationDescription:
      effectiveBeatSceneState?.locationDescription ||
      activeSegment?.locationDescription ||
      turn.locationDescription,
    narration: effectiveNarration,
    dialogue: effectiveDialogue,
    playerAction: lastPlayerAction || activeStory?.lastPlayerAction,
    timeOfDay: activeBook?.timeEngine?.timeOfDay || activeBook?.storyTimeline?.currentTimeOfDay,
    weekday: activeBook?.timeEngine?.currentWeekday,
  });

  const liveBookSeason = resolveBookSeason({
    book: activeBook,
    story: activeStory,
  }).season;
  const liveStageBgId =
    effectiveBeatSceneState?.locationId ||
    activeSegment?.backgroundId ||
    turn.backgroundId;
  const liveLocationEnv = classifyLocationIndoorOutdoor({
    sceneEnvironment: authoritativeScene?.environment,
    locationName:
      effectiveBeatSceneState?.locationName ||
      activeSegment?.locationName ||
      turn.locationName,
    locationDescription:
      effectiveBeatSceneState?.locationDescription ||
      activeSegment?.locationDescription ||
      turn.locationDescription,
    backgroundId: liveStageBgId,
  }).environment;

  const resolveEffectiveOutfitForChar = (
    charAsset: CharacterAsset | null | undefined,
    placementOutfitId: string | undefined,
    fallbackResolvedOutfitId: string | undefined
  ): { placementOutfitId: string | undefined; evalOutfitId: string | undefined } => {
    if (charAsset && Array.isArray(turn.outfitDecisions) && turn.outfitDecisions.length > 0) {
      const charCanonKey = getCanonicalStagingKey(charAsset.id, charAsset.name, allCharacters);
      const decision = turn.outfitDecisions.find(
        (d) =>
          d.characterId === charAsset.id ||
          getCanonicalStagingKey(d.characterId, d.characterName, allCharacters) === charCanonKey
      );
      if (decision) {
        // If the turn decision was seasonal or default and the book's fictional date/season
        // has since changed, re-resolve dynamically for the new season!
        if (
          (decision.source === 'seasonal' || decision.source === 'default') &&
          liveBookSeason !== (decision.season ?? null)
        ) {
          const liveSeasonal = resolveSeasonalOutfitAndOuterwear({
            character: charAsset,
            activeBook,
            allBooks,
            season: liveBookSeason,
            locationEnvironment: liveLocationEnv,
          });
          return {
            placementOutfitId: liveSeasonal.effectiveOutfitId,
            evalOutfitId: liveSeasonal.effectiveOutfitId ?? DEFAULT_OUTFIT_SENTINEL,
          };
        }
        return {
          placementOutfitId: decision.resolvedOutfitId,
          evalOutfitId: decision.resolvedOutfitId ?? DEFAULT_OUTFIT_SENTINEL,
        };
      }
    }
    const chosen = placementOutfitId ?? fallbackResolvedOutfitId;
    if (
      charAsset &&
      !chosen &&
      shouldIgnoreLegacyStaleOutfit(charAsset, activeBook, turnSceneOutfitSignals, allBooks)
    ) {
      const liveSeasonal = resolveSeasonalOutfitAndOuterwear({
        character: charAsset,
        activeBook,
        allBooks,
        season: liveBookSeason,
        locationEnvironment: liveLocationEnv,
      });
      return {
        placementOutfitId: liveSeasonal.effectiveOutfitId,
        evalOutfitId: liveSeasonal.effectiveOutfitId ?? DEFAULT_OUTFIT_SENTINEL,
      };
    }
    if (
      charAsset &&
      chosen &&
      !activeBook?.characterAgeStates?.[charAsset.id]?.outfitState &&
      activeBook?.characterAgeStates?.[charAsset.id]?.activeOutfitId === chosen &&
      shouldIgnoreLegacyStaleOutfit(charAsset, activeBook, turnSceneOutfitSignals, allBooks)
    ) {
      const liveSeasonal = resolveSeasonalOutfitAndOuterwear({
        character: charAsset,
        activeBook,
        allBooks,
        season: liveBookSeason,
        locationEnvironment: liveLocationEnv,
      });
      return {
        placementOutfitId: liveSeasonal.effectiveOutfitId,
        evalOutfitId: liveSeasonal.effectiveOutfitId ?? DEFAULT_OUTFIT_SENTINEL,
      };
    }
    return {
      placementOutfitId: chosen,
      evalOutfitId: chosen,
    };
  };

  // Build placement for a character ID preserving saved scale/y/flip/outfit from Global Default + Scene Override
  const buildPlacementForSlot = (
    charId: string,
    charName: string | undefined,
    existingPlacement: SceneCharacterPlacement | undefined,
    slot: 'LEFT' | 'RIGHT',
    expressionOverride: string,
    isSpeaking: boolean
  ): SceneCharacterPlacement => {
    const charAsset = resolveCharacterAsset(charId, charName, allCharacters);
    const resolved = resolveCharacterStaging({
      characterId: charAsset?.id || charId,
      characterName: charName || charAsset?.name,
      authoritativeScene,
      allCharacters,
      activeBook,
    });

    // Respect user's custom side-aligned horizontal fine-tuning while enforcing LEFT vs RIGHT side placement
    const savedX = typeof existingPlacement?.x === 'number' ? existingPlacement.x : resolved.config.x;
    const savedY = typeof existingPlacement?.y === 'number' ? existingPlacement.y : resolved.config.y;
    const savedScale =
      typeof existingPlacement?.scale === 'number'
        ? existingPlacement.scale
        : resolved.config.scale ?? DEFAULT_CHARACTER_SCALE;
    const savedFlipped =
      typeof existingPlacement?.flipped === 'boolean'
        ? existingPlacement.flipped
        : resolved.config.flipped;

    const finalX =
      slot === 'LEFT'
        ? savedX < 45
          ? savedX
          : PROTAGONIST_LEFT_X
        : savedX > 55
        ? savedX
        : PARTNER_RIGHT_X;

    const outfitResolution = resolveEffectiveOutfitForChar(
      charAsset,
      existingPlacement?.outfitId,
      resolved.config.outfitId
    );

    const validExpr = charAsset
      ? resolveValidExpressionForCharacter(charAsset, expressionOverride, {
          outfitId: outfitResolution.evalOutfitId,
          fallbackExpression: charAsset.defaultExpression,
          activeBook,
          allBooks,
        })
      : expressionOverride || 'neutral';

    return {
      characterId: charAsset?.id || existingPlacement?.characterId || charId,
      characterName: charAsset?.name || charName || existingPlacement?.characterName,
      expression: validExpr,
      ...(outfitResolution.placementOutfitId
        ? { outfitId: outfitResolution.placementOutfitId }
        : {}),
      position: 'custom',
      x: finalX,
      y: typeof savedY === 'number' ? savedY : DEFAULT_CHARACTER_Y,
      coordinateVersion: 2,
      scale: savedScale,
      flipped: savedFlipped,
      isSpeaking,
    };
  };

  if (
    activeSpeakerKey &&
    !presentMap.has(activeSpeakerKey) &&
    cleanActiveSpeaker &&
    cleanActiveSpeaker.toLowerCase() !== 'narrator'
  ) {
    presentMap.set(
      activeSpeakerKey,
      buildPlacementForSlot(
        activeSpeakerAsset?.id || activeSegment?.characterId || activeSpeakerKey,
        activeSpeakerAsset?.name || cleanActiveSpeaker,
        undefined,
        activeSpeakerIsProtagonist ? 'LEFT' : 'RIGHT',
        activeSegment?.expression || activeSpeakerAsset?.defaultExpression || 'neutral',
        isConversationStage && hasSpokenDialogue
      )
    );
  }

  const scenePresentList = Array.from(presentMap.entries()).map(([key, placement]) => ({
    key,
    placement,
    isProtagonist: Boolean(protagonistKey && key === protagonistKey),
  }));

  const presentNpcs = scenePresentList.filter((item) => !item.isProtagonist);
  const protagonistInScene = scenePresentList.find((item) => item.isProtagonist) || null;

  // Analyze speakers across all segments of this turn to distinguish Protagonist+NPC vs NPC-only conversation
  const allTurnSegments: StoryBeatSegment[] =
    turn.segments && turn.segments.length > 0
      ? turn.segments
      : [
          {
            id: 'seg_0',
            speaker: turn.speaker,
            text: turn.dialogue,
            narration: turn.narration,
            protagonistExpression: turn.protagonistExpression,
          },
        ];

  const turnSpeakerKeys = new Set<string>();
  const turnNpcSpeakerKeys = new Set<string>();
  let protagonistSpeaksInTurn = false;

  for (const seg of allTurnSegments) {
    if (!seg.text || !seg.text.trim()) continue;
    const spk = (seg.speaker || '').trim();
    if (!spk || spk.toLowerCase() === 'narrator') continue;
    if (isPlayerReference(spk, playerIdentity) || (seg.characterId && isPlayerReference(seg.characterId, playerIdentity))) {
      protagonistSpeaksInTurn = true;
      if (protagonistKey) turnSpeakerKeys.add(protagonistKey);
    } else if (!isNonSpriteSpeaker(spk, playerIdentity.displayName)) {
      const matched = resolveCharacterAsset(seg.characterId || spk, spk, allCharacters);
      const k = getCanonicalStagingKey(matched?.id || seg.characterId || spk, matched?.name || spk, allCharacters);
      if (k) {
        turnSpeakerKeys.add(k);
        turnNpcSpeakerKeys.add(k);
      }
    }
  }

  // Build NPC lookup names for vocative addressee detection
  const npcNameLookup = presentNpcs.map((npc) => {
    const asset = resolveCharacterAsset(npc.placement.characterId, npc.placement.characterName, allCharacters);
    const names = new Set<string>();
    if (asset?.name) {
      names.add(asset.name);
      const parts = asset.name.trim().split(/\s+/);
      parts.forEach((p) => {
        if (p.length >= 3) names.add(p);
      });
    }
    if (npc.placement.characterName) {
      names.add(npc.placement.characterName);
      npc.placement.characterName
        .trim()
        .split(/\s+/)
        .forEach((p) => {
          if (p.length >= 3) names.add(p);
        });
    }
    for (const a of asset?.aliases || []) {
      if (a.length >= 3) names.add(a);
    }
    return { key: npc.key, names: Array.from(names) };
  });

  // Determine whether the current exchange is NPC-only (protagonist NOT participating)
  const activeNpcSpeaking = Boolean(
    hasSpokenDialogue && activeSpeakerKey && !activeSpeakerIsProtagonist
  );
  const activeLineMentionsProtagonist =
    textInvolvesProtagonist(effectiveDialogue, protagonist, playerCharacterProfile) ||
    textInvolvesProtagonist(effectiveNarration, protagonist, playerCharacterProfile);
  const activeLineAddressesSecondPerson = /\b(you|your|yours|yourself)\b/i.test(effectiveDialogue);
  const addressedOtherNpcKey =
    activeNpcSpeaking && activeSpeakerKey
      ? textAddressesAnotherNpc(effectiveDialogue, activeSpeakerKey, npcNameLookup)
      : null;

  const isMultiNpcDialogueWithoutProtagonist =
    turnNpcSpeakerKeys.size >= 2 && !protagonistSpeaksInTurn;

  // Rule C trigger: ONLY NPCs are explicitly conversing with each other and protagonist is NOT involved
  const isNpcOnlyExchange = Boolean(
    activeNpcSpeaking &&
      (!protagonist
        ? !activeLineMentionsProtagonist &&
          !activeLineAddressesSecondPerson &&
          (addressedOtherNpcKey !== null || presentNpcs.length <= 1)
        : !activeLineMentionsProtagonist &&
          !activeLineAddressesSecondPerson &&
          (addressedOtherNpcKey !== null ||
            (isMultiNpcDialogueWithoutProtagonist && !protagonistInScene)))
  );

  // Resolve protagonist dynamic expression (strictly valid asset expression)
  const protagonistOutfitResolution = protagonist
    ? resolveEffectiveOutfitForChar(protagonist, protagonistInScene?.placement.outfitId, undefined)
    : null;
  const protagonistExprOutcome = protagonist
    ? resolveProtagonistDynamicExpression({
        protagonist,
        activeSegment,
        turn,
        turnProtagonistPlacement: protagonistInScene?.placement || null,
        playerAction: lastPlayerAction || activeStory?.lastPlayerAction,
        previousExpression:
          previousCharacterExpressions?.[protagonist.id] || previousProtagonistExpression,
        outfitId: protagonistOutfitResolution?.evalOutfitId,
        activeBook,
        allBooks,
        allCharacters,
      })
    : null;

  const expressionDiagnostics: ExpressionSelectionDiagnostic[] = [];
  const resolvedCharacterExpressions: Record<string, string> = {};

  // Shared context-aware NPC expression resolver (checks character's own dialogue + action,
  // rejects contradictory requested labels, persists across segments/turns when appropriate,
  // and enforces active age/variant/outfit asset constraints).
  const resolveNpcExpression = (
    npcAsset: CharacterAsset | null,
    npcPlacement: SceneCharacterPlacement | undefined,
    isSpeakingNow: boolean
  ): string => {
    if (!npcAsset) {
      return (
        (isSpeakingNow ? activeSegment?.expression : undefined) ||
        npcPlacement?.expression ||
        'neutral'
      );
    }

    const activeSegIdx =
      activeSegment && turn.segments
        ? turn.segments.findIndex((s) => s.id === activeSegment.id)
        : 0;
    const isConsecutiveIntraTurnBeat = activeSegIdx > 0;

    const npcCanonicalKey = getCanonicalStagingKey(npcAsset.id, npcAsset.name, allCharacters);
    const prevNpcExpr = isConsecutiveIntraTurnBeat
      ? (npcCanonicalKey && previousCharacterExpressions?.[npcCanonicalKey]) ||
        previousCharacterExpressions?.[npcAsset.id] ||
        null
      : null;

    const priorSegMeta = isConsecutiveIntraTurnBeat
      ? findPriorSegmentExpressionForCharacter(turn, activeSegment, npcAsset, false)
      : null;

    const turnCharEntry =
      beatTurnCharacters.find(
        (c) =>
          getCanonicalStagingKey(c.characterId, c.characterName, allCharacters) === npcCanonicalKey
      ) ||
      (turn.characters || []).find(
        (c) =>
          getCanonicalStagingKey(c.characterId, c.characterName, allCharacters) === npcCanonicalKey
      );

    const isBeatSpeaker =
      isSpeakingNow ||
      Boolean(hasSpokenDialogue && activeSpeakerKey && npcCanonicalKey === activeSpeakerKey);
    const requestedExpr =
      (isBeatSpeaker ? activeSegment?.expression : undefined) ||
      priorSegMeta?.expression ||
      npcPlacement?.expression ||
      turnCharEntry?.expression ||
      undefined;

    const requestedEmotion =
      (isBeatSpeaker ? activeSegment?.emotion : undefined) ||
      priorSegMeta?.emotion ||
      (turnCharEntry && 'emotion' in turnCharEntry ? turnCharEntry.emotion : undefined) ||
      undefined;

    const hasExplicitSegOverride = Boolean(isBeatSpeaker && activeSegment?.expression);
    const npcOutfitResolution = resolveEffectiveOutfitForChar(
      npcAsset,
      npcPlacement?.outfitId,
      undefined
    );
    const result = selectCharacterExpressionForBeat({
      character: npcAsset,
      isProtagonist: false,
      isSpeaking: isSpeakingNow,
      requestedExpression: requestedExpr,
      requestedEmotion,
      dialogueText: isBeatSpeaker ? effectiveDialogue : '',
      narrationText: effectiveNarration,
      allCharacters,
      previousExpression: prevNpcExpr,
      outfitId: npcOutfitResolution.evalOutfitId,
      activeBook,
      allBooks,
      preferPersistenceOnNeutralBeat:
        isConsecutiveIntraTurnBeat && !hasExplicitSegOverride && Boolean(priorSegMeta || prevNpcExpr),
    });

    expressionDiagnostics.push(result.diagnostic);
    if (npcCanonicalKey) {
      resolvedCharacterExpressions[npcCanonicalKey] = result.selectedExpression;
    }
    resolvedCharacterExpressions[npcAsset.id] = result.selectedExpression;
    return result.selectedExpression;
  };

  const renderedCharacters: SceneCharacterPlacement[] = [];
  const conversationParticipantIds: string[] = [];
  let conversationMode: StoryStageConversationMode = 'narration_cast';

  if (isNpcOnlyExchange && activeSpeakerKey) {
    // RULE C: Protagonist temporarily hidden when NPCs converse directly with each other;
    // display ONLY the currently speaking NPC on the RIGHT
    conversationMode = 'npc_only_speaker';
    const speakingEntry = presentMap.get(activeSpeakerKey);
    const speakingAsset = resolveCharacterAsset(
      speakingEntry?.characterId || activeSpeakerKey,
      speakingEntry?.characterName || cleanActiveSpeaker,
      allCharacters
    );
    const isSpeakingNow = isConversationStage && hasSpokenDialogue;
    const dynamicNpcExpr = resolveNpcExpression(speakingAsset, speakingEntry, isSpeakingNow);

    const npcRightPlacement = buildPlacementForSlot(
      speakingAsset?.id || speakingEntry?.characterId || activeSpeakerKey,
      speakingAsset?.name || speakingEntry?.characterName || cleanActiveSpeaker,
      speakingEntry,
      'RIGHT',
      dynamicNpcExpr,
      isSpeakingNow
    );

    renderedCharacters.push(npcRightPlacement);
    conversationParticipantIds.push(npcRightPlacement.characterId);
  } else if (protagonist && protagonistKey && protagonistExprOutcome) {
    // RULE B: Player character is ALWAYS displayed on LEFT + at most ONE active speaking NPC on RIGHT.
    // Silent, mentioned, or non-speaking physically present NPCs do NOT appear automatically.
    const protagonistLeftPlacement = buildPlacementForSlot(
      protagonist.id,
      protagonist.name,
      protagonistInScene?.placement,
      'LEFT',
      protagonistExprOutcome.resolved,
      isConversationStage && hasSpokenDialogue && activeSpeakerIsProtagonist
    );
    if (showPlayerSprite) {
      renderedCharacters.push(protagonistLeftPlacement);
    }
    conversationParticipantIds.push(protagonistLeftPlacement.characterId);
    resolvedCharacterExpressions[protagonist.id] = protagonistLeftPlacement.expression;
    resolvedCharacterExpressions[protagonistKey] = protagonistLeftPlacement.expression;
    if (protagonistExprOutcome.diagnostic) {
      expressionDiagnostics.push({
        ...protagonistExprOutcome.diagnostic,
        selectedExpression: protagonistLeftPlacement.expression,
      });
    }

    let partnerNpc: { key: string; placement: SceneCharacterPlacement } | null = null;
    if (activeNpcSpeaking && activeSpeakerKey && presentMap.has(activeSpeakerKey)) {
      partnerNpc = { key: activeSpeakerKey, placement: presentMap.get(activeSpeakerKey)! };
    } else if (hasSpokenDialogue && !activeSpeakerIsProtagonist) {
      partnerNpc = presentNpcs.find((n) => n.placement.isSpeaking) || null;
    }

    if (partnerNpc) {
      const npcAsset = resolveCharacterAsset(
        partnerNpc.placement.characterId,
        partnerNpc.placement.characterName,
        allCharacters
      );
      const isThisNpcSpeaking = Boolean(
        isConversationStage &&
          hasSpokenDialogue &&
          (activeSpeakerKey ? activeSpeakerKey === partnerNpc.key : partnerNpc.placement.isSpeaking)
      );
      const dynamicNpcExpr = resolveNpcExpression(npcAsset, partnerNpc.placement, isThisNpcSpeaking);
      const npcRightPlacement = buildPlacementForSlot(
        npcAsset?.id || partnerNpc.placement.characterId,
        npcAsset?.name || partnerNpc.placement.characterName,
        partnerNpc.placement,
        'RIGHT',
        dynamicNpcExpr,
        isThisNpcSpeaking
      );
      renderedCharacters.push(npcRightPlacement);
      conversationParticipantIds.push(npcRightPlacement.characterId);
      conversationMode = 'protagonist_and_partner';
    } else {
      conversationMode = 'protagonist_solo';
    }
  } else {
    // No registered protagonist sprite asset in this book:
    // Show ONLY the currently active speaking character on RIGHT (never multiple simultaneous NPCs or silent prose NPCs).
    conversationMode = activeNpcSpeaking ? 'npc_only_speaker' : 'narration_cast';

    let soloNpc: { key: string; placement: SceneCharacterPlacement } | null = null;
    if (activeNpcSpeaking && activeSpeakerKey && presentMap.has(activeSpeakerKey)) {
      soloNpc = { key: activeSpeakerKey, placement: presentMap.get(activeSpeakerKey)! };
    } else if (hasSpokenDialogue) {
      soloNpc = scenePresentList.find((item) => item.placement.isSpeaking) || null;
    }

    if (soloNpc) {
      const itemAsset = resolveCharacterAsset(
        soloNpc.placement.characterId,
        soloNpc.placement.characterName,
        allCharacters
      );
      const isItemSpeaking = Boolean(isConversationStage && hasSpokenDialogue);
      const expr = resolveNpcExpression(itemAsset, soloNpc.placement, isItemSpeaking);
      const placement = buildPlacementForSlot(
        soloNpc.placement.characterId,
        soloNpc.placement.characterName,
        soloNpc.placement,
        'RIGHT',
        expr,
        isItemSpeaking
      );
      renderedCharacters.push(placement);
      conversationParticipantIds.push(placement.characterId);
    }
  }

  // Final hard safety invariant: NEVER exceed MAX_VISIBLE_STAGE_CHARACTERS (2)
  let finalRendered = renderedCharacters.slice(0, MAX_VISIBLE_STAGE_CHARACTERS);

  // Interaction Asset stage override:
  // - Type B ('full_scene'): suppress all individual sprites so complete composition renders cleanly
  // - Type A ('character_sprite'): temporarily hide participating characters; never inject unrelated silent prose characters
  let activeInteractionRender: ActiveInteractionRenderState | null = null;
  const effectiveActiveInteraction =
    activeInteraction !== undefined
      ? activeInteraction
      : activeSegment && activeSegment.activeInteraction !== undefined
      ? activeSegment.activeInteraction
      : turn.activeInteraction ?? null;
  if (effectiveActiveInteraction?.interactionId) {
    const enabledBookInteractions = filterInteractionsForBook(allInteractions, activeBook, {
      enabledOnly: true,
    });
    const matchedInteraction = enabledBookInteractions.find(
      (item) => item.id === effectiveActiveInteraction.interactionId
    );

    if (matchedInteraction) {
      const participantKeys = new Set<string>();
      const speakerParticipantNames: string[] = [];
      let includesProtagonist = false;

      for (const pid of matchedInteraction.participantIds || []) {
        if (isProtagonistParticipantRef(pid, protagonist, playerCharacterProfile)) {
          includesProtagonist = true;
          if (protagonistKey) participantKeys.add(protagonistKey);
          if (protagonist?.id) participantKeys.add(protagonist.id);
          const pName = protagonist?.name || playerCharacterProfile?.name || 'Protagonist';
          speakerParticipantNames.push(pName);
        } else {
          const matchedChar = resolveCharacterAsset(pid, pid, allCharacters);
          const cKey = getCanonicalStagingKey(
            matchedChar?.id || pid,
            matchedChar?.name || pid,
            allCharacters
          );
          if (cKey) participantKeys.add(cKey);
          if (matchedChar?.id) participantKeys.add(matchedChar.id);
          speakerParticipantNames.push(matchedChar?.name || pid);
        }
      }

      const normActiveSpeaker = normalizeComparisonKey(cleanActiveSpeaker);
      const isParticipantSpeaking = Boolean(
        isConversationStage &&
          hasSpokenDialogue &&
          ((includesProtagonist && activeSpeakerIsProtagonist) ||
            (activeSpeakerKey && participantKeys.has(activeSpeakerKey)) ||
            (normActiveSpeaker &&
              speakerParticipantNames.some(
                (name) => normalizeComparisonKey(name) === normActiveSpeaker
              )))
      );

      activeInteractionRender = {
        interaction: matchedInteraction,
        mode: matchedInteraction.type,
        isSpeaking: isParticipantSpeaking,
        speakerParticipantNames,
      };

      if (matchedInteraction.type === 'full_scene') {
        finalRendered = [];
      } else {
        const isParticipatingPlacement = (pl: SceneCharacterPlacement): boolean => {
          const key = getCanonicalStagingKey(pl.characterId, pl.characterName, allCharacters);
          if (key && participantKeys.has(key)) return true;
          if (participantKeys.has(pl.characterId)) return true;
          if (
            includesProtagonist &&
            isProtagonistParticipantRef(
              pl.characterName || pl.characterId,
              protagonist,
              playerCharacterProfile
            )
          ) {
            return true;
          }
          return false;
        };

        finalRendered = finalRendered.filter((pl) => !isParticipatingPlacement(pl));

        // Preserve all explicitly staged non-participating characters (excluding silent prose extractions)
        // without imposing an arbitrary 2-character limitation when Type A replaces 2, 3, 4+ participants.
        const alreadyRenderedKeys = new Set(
          finalRendered.map((pl) =>
            getCanonicalStagingKey(pl.characterId, pl.characterName, allCharacters) || pl.characterId
          )
        );
        const explicitTurnNonParticipants = presentNpcs.filter((n) => {
          if (participantKeys.has(n.key) || isParticipatingPlacement(n.placement)) return false;
          if (alreadyRenderedKeys.has(n.key) || alreadyRenderedKeys.has(n.placement.characterId)) {
            return false;
          }
          const beatCharMatch = effectiveBeatSceneState?.presentCharacters?.find(
            (bc) =>
              getCanonicalStagingKey(bc.characterId, bc.characterName, allCharacters) === n.key ||
              bc.characterId === n.placement.characterId
          );
          const src =
            beatCharMatch?.presenceSource ??
            ('presenceSource' in n.placement
              ? (n.placement as { presenceSource?: string }).presenceSource
              : undefined);
          return src !== 'narrative_action' && src !== 'carried_same_location';
        });

        for (let bIdx = 0; bIdx < explicitTurnNonParticipants.length; bIdx++) {
          const bystander = explicitTurnNonParticipants[bIdx];
          const npcAsset = resolveCharacterAsset(
            bystander.placement.characterId,
            bystander.placement.characterName,
            allCharacters
          );
          const isSpeakingNow = Boolean(
            isConversationStage && hasSpokenDialogue && activeSpeakerKey === bystander.key
          );
          const dynExpr = resolveNpcExpression(npcAsset, bystander.placement, isSpeakingNow);
          const slot: 'LEFT' | 'RIGHT' =
            finalRendered.length === 0 ? 'RIGHT' : bIdx % 2 === 0 ? 'RIGHT' : 'LEFT';
          const placement = buildPlacementForSlot(
            npcAsset?.id || bystander.placement.characterId,
            npcAsset?.name || bystander.placement.characterName,
            bystander.placement,
            slot,
            dynExpr,
            isSpeakingNow
          );
          if (finalRendered.length >= 1) {
            // Offset additional unrelated bystanders cleanly so they don't overlap identically
            const offset = Math.min(12, finalRendered.length * 7);
            placement.x = slot === 'RIGHT' ? Math.min(88, (placement.x ?? 72) + offset) : Math.max(12, (placement.x ?? 28) - offset);
          }
          finalRendered.push(placement);
        }
      }
    }
  }

  // Purely visual player sprite visibility invariant: when `displayPlayerSprite` is disabled
  // for this book, never render the player's individual sprite (or any empty slot/placeholder)
  // in Normal Play, Focus Mode, during Type A/B interactions, or after restoring from interactions,
  // while keeping all protagonist identity, speaker, voice, memory, and interaction behavior intact.
  if (!showPlayerSprite && (protagonistKey || protagonist || playerIdentity.displayName)) {
    finalRendered = finalRendered.filter((pl) => {
      const plKey = getCanonicalStagingKey(pl.characterId, pl.characterName, allCharacters);
      if (protagonistKey && plKey === protagonistKey) return false;
      if (protagonist && pl.characterId === protagonist.id) return false;
      if (
        isPlayerReference(pl.characterId, playerIdentity) ||
        isPlayerReference(pl.characterName, playerIdentity)
      ) {
        return false;
      }
      return true;
    });
  }

  const activeSceneSource: StoryPlayStageDiagnostics['activeSceneSource'] = !authoritativeScene
    ? 'none'
    : !authoritativeScene.bookId && STARTER_SCENE_IDS.has(authoritativeScene.id)
    ? 'starter_template'
    : 'book_owned';

  const diagnostics: StoryPlayStageDiagnostics = {
    activeSceneId: authoritativeScene?.id || null,
    activeSceneSource,
    effectiveBackgroundId:
      effectiveBeatSceneState?.locationId ||
      activeSegment?.backgroundId ||
      authoritativeScene?.backgroundId ||
      turn.backgroundId ||
      '',
    bookCharacterIds: allCharacters.map((c) => c.id),
    sceneAssignedCharacterIds: (authoritativeScene?.characters || []).map((c) => c.characterId),
    scenePresentCharacterIds: scenePresentList.map((c) => c.placement.characterId),
    conversationParticipantIds,
    renderedCharacterIds: finalRendered.map((c) => c.characterId),
    renderedSlots: finalRendered.map((c) => {
      const xVal = c.x ?? PARTNER_RIGHT_X;
      return {
        characterId: c.characterId,
        characterName: c.characterName || c.characterId,
        slot: xVal < 50 ? 'LEFT' : 'RIGHT',
        x: xVal,
        expression: c.expression,
        isProtagonist: Boolean(
          protagonistKey &&
            getCanonicalStagingKey(c.characterId, c.characterName, allCharacters) === protagonistKey
        ),
        isSpeaking: Boolean(c.isSpeaking),
      };
    }),
    expressionDiagnostics,
    conversationMode,
    activeSpeaker: cleanActiveSpeaker || '(none)',
    protagonistId: protagonist?.id || null,
    protagonistName: protagonist?.name || playerCharacterProfile?.name || null,
    protagonistRequestedExpression: protagonistExprOutcome?.requested || null,
    protagonistResolvedExpression: protagonistExprOutcome?.resolved || null,
    protagonistAvailableExpressions: protagonist
      ? getAvailableCharacterExpressions(
          protagonist,
          protagonistOutfitResolution?.evalOutfitId,
          activeBook,
          allBooks
        )
      : [],
    playerSpriteHidden: Boolean(!showPlayerSprite && (protagonist || playerIdentity.displayName)),
  };

  return {
    renderedCharacters: finalRendered,
    protagonistResolvedExpression: protagonistExprOutcome?.resolved || null,
    resolvedCharacterExpressions,
    activeInteractionRender,
    diagnostics,
  };
}
