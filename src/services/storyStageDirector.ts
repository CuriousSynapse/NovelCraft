import {
  BookRecord,
  CharacterAsset,
  ImportedStoryRecord,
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
  ExpressionSelectionDiagnostic,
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
}

export interface DirectStoryPlayStageResult {
  renderedCharacters: SceneCharacterPlacement[];
  protagonistResolvedExpression: string | null;
  resolvedCharacterExpressions: Record<string, string>;
  diagnostics: StoryPlayStageDiagnostics;
}



/**
 * Identifies the protagonist's registered CharacterAsset (if one exists in the book/library)
 * without mutating any stored records.
 */
export function identifyProtagonistCharacter(
  allCharacters: CharacterAsset[],
  playerProfile?: PlayerCharacterProfile | null,
  activeBook?: BookRecord | null,
  activeStory?: ImportedStoryRecord | null
): CharacterAsset | null {
  if (!Array.isArray(allCharacters) || allCharacters.length === 0) {
    return null;
  }

  const effectiveProfile =
    playerProfile || activeStory?.playerCharacterProfile || activeBook?.playerCharacterProfile || null;

  if (effectiveProfile?.name && effectiveProfile.name.trim()) {
    const byProfile = resolveCharacterAsset(
      effectiveProfile.name,
      effectiveProfile.name,
      allCharacters
    );
    if (byProfile) return byProfile;
  }

  // Fallback: explicit role/tag/id marking a character as the protagonist or player
  for (const char of allCharacters) {
    const roleLower = (char.role || '').toLowerCase().trim();
    const tagsLower = (char.tags || []).map((t) => t.toLowerCase().trim());
    const idLower = char.id.toLowerCase().trim();
    if (
      roleLower === 'protagonist' ||
      roleLower === 'player' ||
      roleLower === 'mc' ||
      roleLower.includes('protagonist') ||
      roleLower.includes('player character') ||
      tagsLower.includes('protagonist') ||
      tagsLower.includes('player') ||
      idLower === 'protagonist' ||
      idLower === 'player'
    ) {
      return char;
    }
  }

  return null;
}

function matchesCharacter(
  nameOrId: string | undefined | null,
  char: CharacterAsset | null | undefined
): boolean {
  if (!nameOrId || !char) return false;
  const target = normalizeComparisonKey(nameOrId);
  if (!target) return false;
  if (normalizeComparisonKey(char.id) === target) return true;
  if (normalizeComparisonKey(char.name) === target) return true;
  const firstName = normalizeComparisonKey(char.name.split(/\s+/)[0] || '');
  if (firstName && firstName.length >= 3 && firstName === target) return true;
  if (char.aliases && char.aliases.some((a) => normalizeComparisonKey(a) === target)) return true;
  return false;
}

const CONTEXTUAL_EMOTION_PATTERNS: Array<{ emotion: string; pattern: RegExp; weight: number }> = [
  {
    emotion: 'embarrassed',
    pattern:
      /\b(blush(?:es|ed|ing)?|flushed|flustered|embarrassed|cheeks?\s+(?:burn|heat|turn\s+red|crimson)|stammer(?:s|ed|ing)?|shyly|sheepish(?:ly)?|awkwardly)\b/i,
    weight: 3,
  },
  {
    emotion: 'surprised',
    pattern:
      /\b(gasp(?:s|ed|ing)?|wide[- ]eyed|stunned|shocked|startled|astonished|blink(?:s|ed)?\s+in\s+(?:surprise|disbelief)|jaw\s+drop(?:s|ped)?|caught\s+off\s+guard|wait—what|what\?!)\b/i,
    weight: 3,
  },
  {
    emotion: 'angry',
    pattern:
      /\b(furious|glar(?:es|ed|ing)|scowl(?:s|ed|ing)|snarl(?:s|ed|ing)|clench(?:es|ed|ing)\s+(?:your|her|his|their)\s+(?:jaw|fists?)|snap(?:s|ped)?\s+back|anger\s+flares?|outraged|defiant(?:ly)?|how\s+dare|enough!|irritated|frustrated)\b/i,
    weight: 3,
  },
  {
    emotion: 'sad',
    pattern:
      /\b(tears?|sob(?:s|bed|bing)?|heart\s+(?:sinks?|aches?|breaks?)|grief|sorrow|mournful|downcast|eyes?\s+(?:sting|water|blur)|choke(?:s|d)?\s+back|disappointed|hurt\s+by|hollow\s+ache|melancholy)\b/i,
    weight: 3,
  },
  {
    emotion: 'affectionate',
    pattern:
      /\b(warmth\s+spreads?|fond(?:ly|ness)?|tender(?:ly)?|soft\s+smile|heart\s+(?:melts?|flutters?)|affection(?:ate)?|cherish|holds?\s+close|gently\s+touches?)\b/i,
    weight: 2,
  },
  {
    emotion: 'happy',
    pattern:
      /\b(laugh(?:s|ed|ing)?|chuckle(?:s|d)?|grin(?:s|ned|ning)?|smile(?:s|d|ing)?\s+(?:brightly|warmly|broadly|back)|beaming|delighted|relieved|relief\s+washes|cheerful|excited|joyful)\b/i,
    weight: 2,
  },
  {
    emotion: 'intrigued',
    pattern:
      /\b(intrigued|curious(?:ly)?|raises?\s+(?:an|a)\s+eyebrow|tilts?\s+(?:your|her|his|their)\s+head|studying\s+(?:him|her|them)|fascinated|puzzled|wondering|thoughtful(?:ly)?|smirk(?:s|ed)?)\b/i,
    weight: 2,
  },
  {
    emotion: 'uncertain',
    pattern:
      /\b(hesitat(?:es|ed|ing)|nervous(?:ly)?|anxious(?:ly)?|uneasy|worried|heart\s+pounding|tense|swallows?\s+hard|uncertain(?:ly)?|bites?\s+(?:your|her|his|their)\s+lip|cautious(?:ly)?)\b/i,
    weight: 2,
  },
];

/**
 * Infers a protagonist emotional reaction ONLY when structured AI metadata specifies it
 * OR clear emotional cues exist in the current beat / player action.
 * Avoids jitter/flicker by keeping `previousExpression` when no meaningful emotional cue is present.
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
      ? matchesCharacter(activeSegment.speaker, protagonist)
      : matchesCharacter(turn.speaker, protagonist)
  );

  const priorSegExpr = findPriorSegmentExpressionForCharacter(
    turn,
    activeSegment,
    protagonist,
    true
  );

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
      narrationText: [beatNarration, playerAction].filter(Boolean).join(' '),
      allCharacters,
      previousExpression,
      outfitId,
      activeBook,
      allBooks,
    });
    return {
      requested: explicitCandidate.trim(),
      resolved: selection.selectedExpression,
      diagnostic: selection.diagnostic,
    };
  }

  // Priority 2: Contextual emotional inference from current beat prose + player action
  // Focus on sentences referencing the protagonist ("you", "your", protagonist name) or spoken by protagonist
  const protagonistFirstName = protagonist.name.trim().split(/\s+/)[0] || '';
  const protagonistMentionRe = protagonistFirstName
    ? new RegExp(`\\b(you|your|yourself|i|my|${protagonistFirstName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})\\b`, 'i')
    : /\b(you|your|yourself|i|my)\b/i;

  const candidateTexts: string[] = [];
  if (playerAction && playerAction.trim()) {
    candidateTexts.push(playerAction.trim());
  }
  if (beatNarration) {
    const relevantSentences = beatNarration
      .split(/(?<=[.!?])\s+/)
      .filter((s) => protagonistMentionRe.test(s));
    if (relevantSentences.length > 0) {
      candidateTexts.push(relevantSentences.join(' '));
    }
  }
  if (beatDialogue && (isProtagonistSpeaking || protagonistMentionRe.test(beatDialogue))) {
    candidateTexts.push(beatDialogue);
  }

  const combinedText = candidateTexts.join(' ');
  if (combinedText) {
    let bestEmotion: string | null = null;
    let bestScore = 0;

    for (const rule of CONTEXTUAL_EMOTION_PATTERNS) {
      if (rule.pattern.test(combinedText)) {
        if (rule.weight > bestScore) {
          bestScore = rule.weight;
          bestEmotion = rule.emotion;
        }
      }
    }

    if (bestEmotion) {
      const resolved = resolveValidExpressionForCharacter(protagonist, bestEmotion, {
        outfitId,
        fallbackExpression: previousExpression,
        activeBook,
        allBooks,
      });
      return {
        requested: bestEmotion,
        resolved,
        diagnostic: {
          characterId: protagonist.id,
          characterName: protagonist.name,
          isProtagonist: true,
          isSpeaking: isProtagonistSpeaking,
          dialogueBeat: (isProtagonistSpeaking ? beatDialogue : combinedText).slice(0, 140),
          aiRequestedEmotion: explicitEmotion || null,
          aiRequestedExpression: null,
          selectedExpression: resolved,
          availableExpressions: getAvailableCharacterExpressions(protagonist, outfitId, activeBook, allBooks),
          usedFallback: resolved !== bestEmotion,
          reason: 'emotion_inferred_from_beat',
          explanation: `Inferred protagonist reaction "${bestEmotion}" -> "${resolved}".`,
        },
      };
    }
  }

  // Priority 3: Explicit neutral on turn placement, or preserve previous stable expression / default neutral
  const stableFallback =
    turnProtagonistPlacement?.expression ||
    previousExpression ||
    protagonist.defaultExpression ||
    'neutral';

  const resolved = resolveValidExpressionForCharacter(protagonist, stableFallback, {
    outfitId,
    fallbackExpression: protagonist.defaultExpression || 'neutral',
    activeBook,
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
      availableExpressions: getAvailableCharacterExpressions(protagonist, outfitId, activeBook, allBooks),
      usedFallback: resolved !== (turnProtagonistPlacement?.expression || ''),
      reason: previousExpression && !turnProtagonistPlacement?.expression
        ? 'preserved_previous_expression'
        : 'default_neutral_fallback',
      explanation: `Maintained stable protagonist expression "${resolved}".`,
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
  if (protagonist?.name) {
    namesToCheck.push(protagonist.name);
    const first = protagonist.name.trim().split(/\s+/)[0];
    if (first && first.length >= 3) namesToCheck.push(first);
  }
  if (playerProfile?.name) {
    namesToCheck.push(playerProfile.name);
    const first = playerProfile.name.trim().split(/\s+/)[0];
    if (first && first.length >= 3) namesToCheck.push(first);
  }
  for (const alias of protagonist?.aliases || []) {
    if (alias && alias.length >= 3) namesToCheck.push(alias);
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
  } = params;

  const protagonist = identifyProtagonistCharacter(
    allCharacters,
    playerCharacterProfile,
    activeBook,
    activeStory
  );
  const protagonistKey = protagonist
    ? getCanonicalStagingKey(protagonist.id, protagonist.name, allCharacters)
    : null;

  // Step 1: Resolve baseline physical scene placements using unified Global Default + Sparse Override pipeline
  const basePlacements = resolveStagePlacementsForPlay({
    turnCharacters: turn.characters || [],
    authoritativeScene,
    allCharacters,
    activeBook,
    storyUpdatedAt,
    activeSpeaker:
      isConversationStage && hasSpokenDialogue && effectiveSpeaker
        ? effectiveSpeaker
        : '__none__',
    explicitSceneMatch,
  });

  // Deduplicate scenePresentCharacters by canonical key
  const presentMap = new Map<string, SceneCharacterPlacement>();
  for (const pl of basePlacements) {
    const key = getCanonicalStagingKey(pl.characterId, pl.characterName, allCharacters);
    if (!key) continue;
    if (!presentMap.has(key)) {
      presentMap.set(key, pl);
    }
  }

  // Ensure active segment speaker (if a real character, not Narrator/System) is known in presentMap
  const cleanActiveSpeaker = (effectiveSpeaker || '').trim();
  const activeSpeakerAsset =
    cleanActiveSpeaker && cleanActiveSpeaker.toLowerCase() !== 'narrator'
      ? resolveCharacterAsset(cleanActiveSpeaker, cleanActiveSpeaker, allCharacters)
      : null;
  const activeSpeakerIsProtagonist = Boolean(
    protagonist &&
      (matchesCharacter(cleanActiveSpeaker, protagonist) ||
        (activeSegment?.characterId && matchesCharacter(activeSegment.characterId, protagonist)))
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
    !isNonSpriteSpeaker(cleanActiveSpeaker, playerCharacterProfile?.name)
  ) {
    activeSpeakerKey = getCanonicalStagingKey(
      activeSegment?.characterId || cleanActiveSpeaker,
      cleanActiveSpeaker,
      allCharacters
    );
  }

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

    let finalX: number;
    if (slot === 'LEFT') {
      finalX = savedX < 45 ? savedX : PROTAGONIST_LEFT_X;
    } else {
      finalX = savedX > 55 ? savedX : PARTNER_RIGHT_X;
    }

    const validExpr = charAsset
      ? resolveValidExpressionForCharacter(charAsset, expressionOverride, {
          outfitId: existingPlacement?.outfitId ?? resolved.config.outfitId,
          fallbackExpression: charAsset.defaultExpression,
          activeBook,
          allBooks,
        })
      : expressionOverride || 'neutral';

    return {
      characterId: charAsset?.id || existingPlacement?.characterId || charId,
      characterName: charAsset?.name || charName || existingPlacement?.characterName,
      expression: validExpr,
      outfitId: existingPlacement?.outfitId ?? resolved.config.outfitId,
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
    if (protagonist && matchesCharacter(spk, protagonist)) {
      protagonistSpeaksInTurn = true;
      if (protagonistKey) turnSpeakerKeys.add(protagonistKey);
    } else if (!isNonSpriteSpeaker(spk, playerCharacterProfile?.name)) {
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

  // Rule C trigger: ONLY NPCs are talking and protagonist is not involved in this exchange
  const isNpcOnlyExchange = Boolean(
    activeNpcSpeaking &&
      (!protagonist ||
        (!activeLineMentionsProtagonist &&
          (addressedOtherNpcKey !== null ||
            (isMultiNpcDialogueWithoutProtagonist &&
              (!activeLineAddressesSecondPerson || addressedOtherNpcKey !== null)) ||
            (!protagonistInScene && !activeLineAddressesSecondPerson))))
  );

  // Resolve protagonist dynamic expression (strictly valid asset expression)
  const protagonistExprOutcome = protagonist
    ? resolveProtagonistDynamicExpression({
        protagonist,
        activeSegment,
        turn,
        turnProtagonistPlacement: protagonistInScene?.placement || null,
        playerAction: lastPlayerAction || activeStory?.lastPlayerAction,
        previousExpression:
          previousCharacterExpressions?.[protagonist.id] || previousProtagonistExpression,
        outfitId: protagonistInScene?.placement.outfitId,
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

    const npcCanonicalKey = getCanonicalStagingKey(npcAsset.id, npcAsset.name, allCharacters);
    const prevNpcExpr =
      (npcCanonicalKey && previousCharacterExpressions?.[npcCanonicalKey]) ||
      previousCharacterExpressions?.[npcAsset.id] ||
      null;

    const priorSegMeta = findPriorSegmentExpressionForCharacter(
      turn,
      activeSegment,
      npcAsset,
      false
    );

    const turnCharEntry = (turn.characters || []).find(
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
      turnCharEntry?.emotion ||
      undefined;

    const hasExplicitSegOverride = Boolean(isBeatSpeaker && activeSegment?.expression);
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
      outfitId: npcPlacement?.outfitId,
      activeBook,
      allBooks,
      preferPersistenceOnNeutralBeat: !hasExplicitSegOverride && Boolean(priorSegMeta || prevNpcExpr),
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
    // RULE C: Protagonist temporarily hidden; display ONLY the currently speaking NPC on the RIGHT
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
    // RULE B: Protagonist participating -> Protagonist on LEFT + most relevant active NPC on RIGHT (max 2)
    const shouldShowProtagonist =
      Boolean(protagonistInScene) ||
      activeSpeakerIsProtagonist ||
      activeLineMentionsProtagonist ||
      activeLineAddressesSecondPerson ||
      Boolean(lastPlayerAction && lastPlayerAction.trim());

    if (shouldShowProtagonist) {
      const protagonistLeftPlacement = buildPlacementForSlot(
        protagonist.id,
        protagonist.name,
        protagonistInScene?.placement,
        'LEFT',
        protagonistExprOutcome.resolved,
        isConversationStage && hasSpokenDialogue && activeSpeakerIsProtagonist
      );
      renderedCharacters.push(protagonistLeftPlacement);
      conversationParticipantIds.push(protagonistLeftPlacement.characterId);
      resolvedCharacterExpressions[protagonist.id] = protagonistLeftPlacement.expression;
      resolvedCharacterExpressions[protagonistKey] = protagonistLeftPlacement.expression;
      if (protagonistExprOutcome.diagnostic) {
        expressionDiagnostics.push({
          ...protagonistExprOutcome.diagnostic,
          selectedExpression: protagonistLeftPlacement.expression,
        });
      }
    }

    // Choose the single most relevant NPC partner for the RIGHT slot
    let chosenNpc: { key: string; placement: SceneCharacterPlacement } | null = null;
    if (activeNpcSpeaking && activeSpeakerKey && presentMap.has(activeSpeakerKey)) {
      chosenNpc = { key: activeSpeakerKey, placement: presentMap.get(activeSpeakerKey)! };
    } else if (presentNpcs.length > 0) {
      // Prefer an NPC who speaks in this turn, then flagged isSpeaking, then first present NPC
      const turnSpeakingNpc = presentNpcs.find((n) => turnNpcSpeakerKeys.has(n.key));
      const flaggedSpeakingNpc = presentNpcs.find((n) => n.placement.isSpeaking);
      chosenNpc = turnSpeakingNpc || flaggedSpeakingNpc || presentNpcs[0];
    }

    if (chosenNpc) {
      const npcAsset = resolveCharacterAsset(
        chosenNpc.placement.characterId,
        chosenNpc.placement.characterName,
        allCharacters
      );
      const isChosenNpcSpeaking = Boolean(
        isConversationStage && hasSpokenDialogue && activeSpeakerKey === chosenNpc.key
      );
      const dynamicNpcExpr = resolveNpcExpression(
        npcAsset,
        chosenNpc.placement,
        isChosenNpcSpeaking
      );

      const npcRightPlacement = buildPlacementForSlot(
        npcAsset?.id || chosenNpc.placement.characterId,
        npcAsset?.name || chosenNpc.placement.characterName,
        chosenNpc.placement,
        'RIGHT',
        dynamicNpcExpr,
        isChosenNpcSpeaking
      );

      renderedCharacters.push(npcRightPlacement);
      conversationParticipantIds.push(npcRightPlacement.characterId);
      conversationMode = shouldShowProtagonist ? 'protagonist_and_partner' : 'npc_only_speaker';
    } else if (shouldShowProtagonist) {
      conversationMode = 'protagonist_solo';
    }
  } else {
    // No registered protagonist sprite asset in this book:
    // Cap strictly at MAX 2 sprites; if an NPC is speaking, prioritize them on the RIGHT
    conversationMode = activeNpcSpeaking ? 'npc_only_speaker' : 'narration_cast';

    if (activeNpcSpeaking && activeSpeakerKey && presentMap.has(activeSpeakerKey)) {
      const speakingEntry = presentMap.get(activeSpeakerKey)!;
      const speakingAsset = resolveCharacterAsset(
        speakingEntry.characterId,
        speakingEntry.characterName,
        allCharacters
      );
      const isSpeakingNow = isConversationStage && hasSpokenDialogue;
      const dynamicNpcExpr = resolveNpcExpression(speakingAsset, speakingEntry, isSpeakingNow);
      const rightPlacement = buildPlacementForSlot(
        speakingAsset?.id || speakingEntry.characterId,
        speakingAsset?.name || speakingEntry.characterName,
        speakingEntry,
        'RIGHT',
        dynamicNpcExpr,
        isSpeakingNow
      );
      renderedCharacters.push(rightPlacement);
      conversationParticipantIds.push(rightPlacement.characterId);
    } else {
      // Narration / silent cast without protagonist sprite: render at most 2 present scene characters
      const capped = scenePresentList.slice(0, MAX_VISIBLE_STAGE_CHARACTERS);
      if (capped.length === 1) {
        const only = capped[0];
        const onlyAsset = resolveCharacterAsset(
          only.placement.characterId,
          only.placement.characterName,
          allCharacters
        );
        const expr = resolveNpcExpression(onlyAsset, only.placement, false);
        const placement = buildPlacementForSlot(
          only.placement.characterId,
          only.placement.characterName,
          only.placement,
          'RIGHT',
          expr,
          false
        );
        renderedCharacters.push(placement);
        conversationParticipantIds.push(placement.characterId);
      } else if (capped.length === 2) {
        const leftItem = capped[0];
        const rightItem = capped[1];
        const leftAsset = resolveCharacterAsset(
          leftItem.placement.characterId,
          leftItem.placement.characterName,
          allCharacters
        );
        const rightAsset = resolveCharacterAsset(
          rightItem.placement.characterId,
          rightItem.placement.characterName,
          allCharacters
        );
        const leftExpr = resolveNpcExpression(leftAsset, leftItem.placement, false);
        const rightExpr = resolveNpcExpression(rightAsset, rightItem.placement, false);
        const leftPlacement = buildPlacementForSlot(
          leftItem.placement.characterId,
          leftItem.placement.characterName,
          leftItem.placement,
          'LEFT',
          leftExpr,
          false
        );
        const rightPlacement = buildPlacementForSlot(
          rightItem.placement.characterId,
          rightItem.placement.characterName,
          rightItem.placement,
          'RIGHT',
          rightExpr,
          false
        );
        renderedCharacters.push(leftPlacement, rightPlacement);
        conversationParticipantIds.push(leftPlacement.characterId, rightPlacement.characterId);
      }
    }
  }

  // Final hard safety invariant: NEVER exceed MAX_VISIBLE_STAGE_CHARACTERS (2)
  const finalRendered = renderedCharacters.slice(0, MAX_VISIBLE_STAGE_CHARACTERS);

  const activeSceneSource: StoryPlayStageDiagnostics['activeSceneSource'] = !authoritativeScene
    ? 'none'
    : !authoritativeScene.bookId && STARTER_SCENE_IDS.has(authoritativeScene.id)
    ? 'starter_template'
    : 'book_owned';

  const diagnostics: StoryPlayStageDiagnostics = {
    activeSceneId: authoritativeScene?.id || null,
    activeSceneSource,
    effectiveBackgroundId: authoritativeScene?.backgroundId || turn.backgroundId || '',
    bookCharacterIds: allCharacters.map((c) => c.id),
    sceneAssignedCharacterIds: (authoritativeScene?.characters || []).map((c) => c.characterId),
    scenePresentCharacterIds: scenePresentList.map((c) => c.placement.characterId),
    conversationParticipantIds,
    renderedCharacterIds: finalRendered.map((c) => c.characterId),
    renderedSlots: finalRendered.map((c) => ({
      characterId: c.characterId,
      characterName: c.characterName || c.characterId,
      slot: (c.x ?? PARTNER_RIGHT_X) < 50 ? 'LEFT' : 'RIGHT',
      x: c.x ?? PARTNER_RIGHT_X,
      expression: c.expression,
      isProtagonist: Boolean(
        protagonistKey &&
          getCanonicalStagingKey(c.characterId, c.characterName, allCharacters) === protagonistKey
      ),
      isSpeaking: Boolean(c.isSpeaking),
    })),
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
          protagonistInScene?.placement.outfitId,
          activeBook,
          allBooks
        )
      : [],
  };

  return {
    renderedCharacters: finalRendered,
    protagonistResolvedExpression: protagonistExprOutcome?.resolved || null,
    resolvedCharacterExpressions,
    diagnostics,
  };
}
